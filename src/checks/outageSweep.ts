import "../sim/cache/cacheRuntime";
import { emptyInputs, freePlayScale } from "../live/playbackInputs";
import { DEFAULT_SEED } from "../live/storm";
import { boundaryAncestors, boundaryParents, faultTopology } from "../model/faultRuntime";
import type { DiagramFile, Simulation, TrafficShape } from "../model/types";
import { sourceTraffic } from "../sim/capacityInputs";
import { WorkBudgetError } from "../sim/engine";
import { estimateTotalMs, trafficRateAt, trafficWindow } from "../sim/simulation";
import { STEP } from "../sim/timing";
import { takesAll, type CompiledEdge } from "../sim/topology";
import type { SimulationRun } from "../sim/types";
import { familyOf } from "../stencils/profileFamilies";
import { arrivalsOf, type Arrivals } from "./arrivals";
import { isMonitoring } from "../model/outageEligibility";
import { buildContext, isBroker, type CheckContext } from "./context";
import { startWork } from "./evidence";
import { EVIDENCE_LIMITS } from "./evidenceLimits";
import { damage, lostForGood, placesOf, SAMPLE_MS, SOME, watch, type Account } from "./outageDamage";
import { noticedBy, queuesOf, slowestAnswers } from "./outageMoments";
import { trafficSent } from "./outageTraffic";
import { troubleOf } from "./outageTrouble";
import {
  AFTER_MS,
  MOST,
  OUTAGE_MS,
  outageSimulation,
  SWEEP_LIMITS,
  targetKey,
  toTenth,
  targetsOf,
  type BoundaryMembers,
  type Down,
  wholeShare,
  type OutageMeasure,
  type OutageMoments,
  type OutageOutcome,
  type OutagePlan,
  type OutageTarget,
} from "./outagePlan";

// What breaks first (docs/design-review/2026-12-24-what-breaks-first.md): plays the diagram once with nothing down,
// then once per component with that component down for 10 s, on the same seed and traffic, and reports what each outage
// did on top of the first run. Whole boundaries and single connections come after the components (docs/design-review/
// 2026-12-25-what-breaks-second-round.md). Both runs give each message the same luck, so it's compared with itself
// (outageDamage.ts); what counts as arrived is in arrivals.ts. Pure and deterministic: the numbers never depend on the
// machine, on how many workers share the components, or on when the clock runs out; only which components were tried
// does.

const SETTLE_MS = 5_000;
/** What waits is piling up when it grows by more than this part of the traffic there, and by more than a few messages. */
const GROWS = 0.1;
const FEW = 3;
/** The latest an outage starts, so its recovery still fits in the minute. */
const LATEST_START = SWEEP_LIMITS.simulatedMs - OUTAGE_MS - AFTER_MS;

export interface SweepOptions {
  /** A saved simulation's id; without one, the diagram's own rates. */
  simulation?: string;
  now?: () => number;
  wallMs?: number;
  /** Only this one: a component, a boundary or a connection. */
  only?: OutageTarget;
  /** Those another sweep has tried (targetKey): not again. */
  done?: readonly string[];
  /** Components alone, without boundaries and connections. */
  componentsOnly?: boolean;
  /** With `only`: when things happened in its outage, too. */
  moments?: boolean;
  /** This sweep's share of the components, when several workers split them: every `of`-th from `part`. */
  part?: number;
  of?: number;
}

/** Some of a run was played: a moment to stop at. */
type Slice = { kind: "slice" };
export type SweepStep =
  { kind: "plan"; plan: OutagePlan } | { kind: "outcome"; outcome: OutageOutcome; moments?: OutageMoments } | Slice;

/** How a sweep ended: every component tried, out of time, nothing to play, or too much for the engine (early or late). */
export type SweepEnd = "complete" | "time" | "traffic" | "tooBig";

/** Real messages a shape sends from `from` to `to`, near enough to compare windows with. */
function sent(shape: TrafficShape, from: number, to: number): number {
  const w = trafficWindow(shape);
  if (shape.kind === "burst") {
    if (w.endMs === w.startMs) return w.startMs >= from && w.startMs < to ? shape.count : 0;
    return (shape.count * Math.max(0, Math.min(to, w.endMs) - Math.max(from, w.startMs))) / (w.endMs - w.startMs);
  }
  let total = 0;
  for (let at = from + 50; at < to; at += 100) total += trafficRateAt(shape, at) / 10;
  return total;
}

/**
 * When the outage starts: 5 s after the traffic does (a quarter of the way in, when there's less than 20 s of it: with
 * a burst, as it's sent), or at the start of the busiest 10 s after that. Undefined: nothing is sent before the latest
 * outage a minute has room for is over.
 */
export function outageStart(sim: Simulation): number | undefined {
  const shapes = [
    ...sim.traffic.map((p) => p.shape),
    ...(sim.timeline ?? []).flatMap((s): TrafficShape[] =>
      s.action.do === "inject"
        ? [{ kind: "burst", count: s.action.count, atMs: s.atMs, spreadMs: s.action.spreadMs }]
        : [],
    ),
  ].filter((shape) => sent(shape, 0, LATEST_START + OUTAGE_MS) > 0);
  if (!shapes.length) return undefined;
  const windows = shapes.map(trafficWindow);
  const first = Math.min(...windows.map((w) => w.startMs));
  const last = Math.max(...windows.map((w) => w.endMs));
  // Never after the first message of a burst that is over at once.
  const settled = Math.floor((first + Math.min(SETTLE_MS, (last - first) / 4)) / SAMPLE_MS) * SAMPLE_MS;
  const earliest = Math.min(LATEST_START, settled);
  let best = { at: earliest, count: 0 };
  for (let at = earliest; at <= Math.max(earliest, Math.min(LATEST_START, last)); at += 1000) {
    const count = shapes.reduce((sum, shape) => sum + sent(shape, at, at + OUTAGE_MS), 0);
    // Only a clearly busier moment moves it: steady traffic keeps the earliest.
    if (count > best.count * 1.01) best = { at, count };
  }
  return best.at;
}

type Traffic = Omit<OutagePlan, "sent" | "candidates" | "idle" | "rare" | "boundaries" | "connections" | "beyond">;

/** The traffic to play, with nothing down. A saved simulation's own outages, notes and traces are left out. */
export function baseline(diagram: DiagramFile, id: string | undefined): Traffic | undefined {
  const saved = id === undefined ? undefined : diagram.simulations?.find((s) => s.id === id);
  const { status: _status, ...setup } = saved?.setup ?? {};
  const base: Simulation = saved
    ? {
        ...saved,
        setup,
        timeline: saved.timeline?.filter((s) => s.action.do === "props" || s.action.do === "inject"),
      }
    : {
        id: "own-rates",
        title: "",
        seed: DEFAULT_SEED,
        scale: freePlayScale(diagram, emptyInputs()),
        traffic: sourceTraffic(diagram),
      };
  const startMs = outageStart(base);
  if (startMs === undefined) return undefined;
  // Without what was left out: a late note doesn't make the traffic longer.
  const ownMs = saved ? estimateTotalMs(base) : 0;
  const durationMs = Math.max(
    startMs + OUTAGE_MS + AFTER_MS,
    Math.ceil(Math.min(ownMs, SWEEP_LIMITS.simulatedMs) / SAMPLE_MS) * SAMPLE_MS,
  );
  const cut = ownMs > durationMs;
  return {
    simulation: {
      ...base,
      durationMs,
      ...(saved?.expectations
        ? { expectations: saved.expectations.filter((e) => !cut || (e.when ?? "end") !== "end") }
        : {}),
    },
    startMs,
    cut,
    baselineLoses: false,
    baselinePilesUp: false,
  };
}

/** Components this traffic's messages can get to: along every connection but dead-letter ones, by type. */
function reachedBy(ctx: CheckContext, { traffic, timeline = [] }: Simulation): ReadonlySet<string> {
  const reached = new Set([
    ...traffic.flatMap((p) => (sent(p.shape, 0, SWEEP_LIMITS.simulatedMs) > 0 ? [p.node] : [])),
    ...timeline.flatMap((s) => (s.action.do === "inject" ? [s.action.node] : [])),
  ]);
  for (const id of reached)
    for (const e of ctx.routes(id)) if (!e.deny && e.share !== 0 && ctx.typesAt(e.to).size) reached.add(e.to);
  return reached;
}

/** Plays a run to its end, step by step. False: the clock ran out first. */
function* playThrough(
  { run, read }: ReturnType<typeof watch>,
  endMs: number,
  outOfTime: () => boolean,
  look?: (at: number) => void,
): Generator<Slice, boolean, void> {
  for (let at = 0; at < endMs;) {
    if (outOfTime()) return false;
    for (const until = at + SAMPLE_MS; at < until;) {
      run.step(STEP);
      read((at += STEP));
      look?.(at);
    }
    yield { kind: "slice" };
  }
  return true;
}

/**
 * Whether what waits at a component still grows when the run ends. Goes by the time after an outage, in three equal
 * parts: on average more waits in each than in the one before, and from the first to the last it grew by over a tenth
 * of what a queue took in, or a worker handled, meanwhile, and by more than a few. A queue that works off a burst shrinks, a busy one
 * goes up and down, and one just over its limit grows by less, which hardly touches the shares.
 */
function growing(run: SimulationRun, endMs: number) {
  const part = AFTER_MS / 3;
  const waited = new Map<string, number[]>();
  const tookIn = new Map<string, number>();
  const count = (node: string, field: "backlog" | "processed") => run.engine.measure({ node, field }) ?? 0;
  return {
    look(at: number, nodes: Iterable<string>) {
      if (at % SAMPLE_MS) return;
      const i = 2 - Math.floor((endMs - at) / part);
      if (i < 0) return;
      for (const node of nodes) {
        let parts = waited.get(node);
        if (!parts) waited.set(node, (parts = [0, 0, 0]));
        parts[i] += (count(node, "backlog") * SAMPLE_MS) / part;
        if (at === endMs - 2 * part) tookIn.set(node, count(node, "processed"));
      }
    },
    at(node: string): boolean {
      const [first, second, third] = waited.get(node) ?? [0, 0, 0];
      const took = count(node, "processed") - (tookIn.get(node) ?? 0);
      return second > first && third > second && third - first > Math.max(FEW, GROWS * took);
    },
  };
}

/** The run with nothing down: its account, the expectations that hold, and how much each connection carried. */
export interface Normal {
  account: Account;
  passed: ReadonlySet<string>;
  used: ReadonlyMap<string, number>;
  pilesUp: boolean;
}

/** Plays the run with nothing down. What it gives back holds nothing of the run itself, which a worker needn't keep. */
export function* playNormal(
  ctx: CheckContext,
  ends: Arrivals,
  { simulation, startMs }: Pick<OutagePlan, "simulation" | "startMs">,
  connections: readonly CompiledEdge[],
  outOfTime: () => boolean,
): Generator<Slice, Normal | undefined, void> {
  const watched = watch(ctx, ends, simulation, startMs, connections);
  const { run } = watched;
  const endMs = simulation.durationMs!;
  const queues = growing(run, endMs);
  if (!(yield* playThrough(watched, endMs, outOfTime, (at) => queues.look(at, ctx.nodes.keys())))) return undefined;
  const account = watched.account();
  return {
    account,
    // Where nothing waits for them, messages may pile up: beside the way, or in a queue nobody reads.
    pilesUp: [...ctx.nodes.keys()].some(
      (id) =>
        queues.at(id) && ends.onTheWay(id, account.answering.has(id)) && !(isBroker(ctx, id) && !ctx.routes(id).length),
    ),
    passed: new Set(run.state().expectations.flatMap((e) => (e.status === "pass" ? [e.id] : []))),
    used: new Map(
      Object.values(run.engine.snapshot().edges).flatMap((e) => (e.delivered > 0 ? [[e.id, e.delivered]] : [])),
    ),
  };
}

/** Components that aren't taken down: sources and clients are where traffic comes from, and the rest isn't simulated. */
const sends = (ctx: CheckContext, id: string) => ["source", "none"].includes(ctx.role(id));
/** Somebody else's service: it doesn't stop because a zone of yours does. */
const isElsewhere = (stencil: string) => ["external-api", "model-api"].includes(familyOf(stencil) ?? "");

/** What goes down with each boundary, and what keeps going. */
function boundaryMembers(ctx: CheckContext): Map<string, BoundaryMembers> {
  const { members, ranges } = faultTopology(ctx.diagram);
  return new Map(
    [...ranges].map(([id, { start, end }]) => {
      const inside = members.slice(start, end).filter((node) => ctx.role(node) !== "none");
      const own = inside.filter((node) => !sends(ctx, node) && !isMonitoring(ctx.nodes.get(node)!.stencil));
      const mine = own.filter((node) => !isElsewhere(ctx.nodes.get(node)!.stencil));
      // One that holds only somebody else's services asks what happens when those stop.
      const down = new Set(mine.length ? mine : own);
      return [id, { down: [...down], keeps: inside.filter((node) => !down.has(node)) }];
    }),
  );
}

/**
 * The boundaries worth taking down: not one with fewer than two of the components messages reach (that component's own
 * outage says it), nor with the same ones as a boundary inside it, nor with all there are of your own.
 */
function worthwhile(
  ctx: CheckContext,
  all: ReadonlyMap<string, BoundaryMembers>,
  candidates: readonly string[],
): string[] {
  const parents = boundaryParents(ctx.diagram);
  const tried = new Set(candidates);
  const yours = candidates.filter((id) => !isElsewhere(ctx.nodes.get(id)!.stencil));
  const innermost = new Map<string, { id: string; depth: number }>();
  for (const [id, { down }] of all) {
    const hit = down.filter((node) => tried.has(node));
    const inIt = new Set(hit);
    if (hit.length < 2 || yours.every((node) => inIt.has(node))) continue;
    const key = hit.sort().join("\n");
    const depth = boundaryAncestors(parents, id).length;
    const other = innermost.get(key);
    if (!other || depth > other.depth) innermost.set(key, { id, depth });
  }
  return [...innermost.values()].map(({ id }) => id);
}

/** Connections whose cut may tell something: not those to dead-letter queues, nor those that feed monitoring. */
const cuttable = (ctx: CheckContext) =>
  ctx.topology.edges.filter((e) => !e.dlq && !e.deny && !isMonitoring(ctx.nodes.get(e.to)!.stencil));

/** The busiest, at most as many as a sweep tries. */
function busiest(ids: readonly string[], busy: (id: string) => number, rank: (id: string) => number) {
  const sorted = [...ids].sort((a, b) => busy(b) - busy(a) || rank(a) - rank(b));
  return { ids: sorted.slice(0, MOST), beyond: Math.max(0, sorted.length - MOST) };
}

/** Where this traffic starts. */
const trafficFrom = ({ traffic, timeline = [] }: Simulation): ReadonlySet<string> =>
  new Set([
    ...traffic.map((p) => p.node),
    ...timeline.flatMap((s) => (s.action.do === "inject" ? [s.action.node] : [])),
  ]);

/**
 * Which place each component counts for: itself, or where consumers of one queue take each other's messages, all that only
 * some of them lead to, as one: what one of them misses, another got. Only where each of them takes every message and does
 * the same with it, in one place, and nothing gets there but through that queue; otherwise one could hide what another
 * loses.
 */
function placesAs(ctx: CheckContext, ends: Arrivals, fed: ReadonlySet<string>): (id: string) => string {
  const as = new Map<string, string>();
  const ids = [...ctx.nodes.keys()];
  for (const { members, edges } of [...ctx.topology.groups.values()].flat()) {
    if (members.length < 2) continue;
    if (!edges.every((e) => takesAll(ctx.edges.get(e.id)!.props ?? {}) && e.share !== 0 && !e.deny)) continue;
    const some = new Set(
      ids.filter((id) => {
        const by = members.filter((member) => member === id || ends.leads(member, id)).length;
        return by > 0 && by < members.length;
      }),
    );
    const ways = new Set(edges.map((e) => e.id));
    const alone = (id: string) =>
      !fed.has(id) && !as.has(id) && ctx.incoming(id).every((e) => e.deny || ways.has(e.id) || some.has(e.from));
    /** What a consumer does with a message: where it passes it on, and so on along the one way that only some have. */
    const does = (id: string) => {
      const steps: unknown[] = [];
      let waits = false;
      for (let at: string | undefined = id; at;) {
        const on = ctx.topology.edges.filter((e) => e.from === at && !e.deny);
        const own = on.filter((e) => some.has(e.to));
        // What a call passes on is there besides the job that made it: two places, and one can be lost without the other.
        if (own.length > 1 || (waits && on.length) || steps.length > some.size) return undefined;
        steps.push(on.map((e) => JSON.stringify([e.sync, e.share, e.filter, own.includes(e) ? "" : e.to])).sort());
        waits = !!own[0]?.sync;
        at = own[0]?.to;
      }
      return JSON.stringify(steps);
    };
    const first = does(members[0]);
    if (first && members.every((id) => does(id) === first) && [...some].every(alone))
      for (const id of some) as.set(id, members[0]);
  }
  return (id) => as.get(id) ?? id;
}

/** See OutageMeasure.places. */
function placesIn(
  ctx: CheckContext,
  ends: Arrivals,
  normal: Account,
  now: Account,
  waits: (id: string) => boolean,
  fed: ReadonlySet<string>,
): Pick<OutageMeasure, "places" | "copies" | "twice"> {
  const as = placesAs(ctx, ends, fed);
  const {
    normally: usually,
    now: today,
    copies,
    twice,
  } = placesOf(
    normal,
    now,
    (id) => (waits(id) ? id : as(id)),
    (id) => !waits(id),
  );
  const count = (of: Account, arrived: ReadonlyMap<string, number>, id: string) =>
    waits(id) ? of.totals.get(id)!.processed : (arrived.get(id) ?? 0);
  const places = Object.fromEntries(
    [...now.totals.keys()].flatMap((id) =>
      waits(id) || usually.has(id) || today.has(id) ? [[id, count(now, today, id) - count(normal, usually, id)]] : [],
    ),
  );
  return { places, copies, twice };
}

/** Plays one outage and measures it against the run with nothing down. Only What would help? asks for its `measure`. */
export function* playOutage(
  ctx: CheckContext,
  ends: Arrivals,
  plan: Pick<OutagePlan, "simulation" | "startMs">,
  normal: Normal,
  outage: Down,
  outOfTime: () => boolean,
): Generator<
  Slice,
  { outcome: OutageOutcome; measure: () => OutageMeasure; moments: Omit<OutageMoments, "answers"> } | undefined,
  void
> {
  const endMs = plan.simulation.durationMs!;
  const { node, boundary, connection } = outage;
  const watched = watch(ctx, ends, outageSimulation(plan, outage));
  const { run } = watched;
  if (!(yield* playThrough(watched, endMs, outOfTime))) return undefined;
  const account = watched.account();
  const usually = normal.account;
  const down = boundary?.down ?? (connection ? [] : [node]);
  const waits = (id: string) => ctx.role(id) === "source" && ctx.requests(id).some((e) => !e.deny);
  const { missing, waiting } = damage(
    usually,
    account,
    plan,
    connection ? { id: node, ...connection } : down,
    ends.leads,
    waits,
  );
  /** What a component counts over its own normal run. */
  type Field = Parameters<typeof more>[1];
  const more = (
    id: string,
    field: "lost" | "deadLettered" | "rejected" | "dropped" | "timedOut" | "shortCircuited" | "degraded" | "fallback",
  ) => account.totals.get(id)![field] - usually.totals.get(id)![field];
  const isDown = new Set(down);
  // What monitoring in a boundary misses is a copy, as when nothing reads it.
  const counted = ctx.diagram.nodes.filter(({ id, stencil }) => !(isDown.has(id) && isMonitoring(stencil)));
  /** What all of them count over the normal run: what only moved from one to another is no more than before. */
  const extra = (field: Field) => counted.reduce((sum, { id }) => sum + more(id, field), 0);
  const scale = run.state().scale ?? 1;
  const real = (dots: number) => (dots > SOME ? Math.max(1, Math.round(dots * scale)) : 0);
  const callers = new Set(
    connection
      ? [connection.from]
      : down.flatMap((id) =>
          ctx.incoming(id).flatMap((e) => (!e.dlq && normal.used.has(e.id) && !isDown.has(e.from) ? [e.from] : [])),
        ),
  );
  const trouble = troubleOf(ctx, plan.startMs, usually, account, outage, ends.leads);
  const recoveredMs = typeof trouble.recoveredMs === "number" ? toTenth(trouble.recoveredMs) : trouble.recoveredMs;
  // Whether anything that goes by here still has a place to arrive: for a call, also in the caller that waits for it.
  const by = connection
    ? [ctx.edges.get(node)!.kind === "sync" && usually.answering.has(connection.to) ? connection.from : connection.to]
    : down;
  const onTheWay = by.some((id) => ends.onTheWay(id, usually.answering.has(id)));
  const share = !missing && !onTheWay ? null : missing;
  const { expectations } = run.state();
  // Attempts that failed are lost messages only where that many never got there, nor to a dead-letter queue. With nothing
  // missing, whatever failed on the way there was made up for.
  const countedIds = new Set(counted.map(({ id }) => id));
  const counts = (id: string) => {
    if (!countedIds.has(id)) return undefined;
    return ends.onTheWay(id, usually.answering.has(id)) ? share !== 0 || undefined : false;
  };
  const gone = lostForGood(account, usually, counts) - lostForGood(usually, account, counts);
  const tries = extra("lost") > Math.max(0, gone - Math.max(0, extra("deadLettered"))) + SOME;
  const outcome: OutageOutcome = {
    ...outage,
    missing: share && wholeShare(share),
    lost: real(extra("lost")),
    ...(tries && { tries }),
    deadLettered: real(extra("deadLettered")),
    refused: real(extra("rejected")),
    waiting: real(waiting),
    callers: [...callers].filter((id) => trouble.since.has(id)),
    recoveredMs,
    fallback: ctx.diagram.nodes.flatMap(({ id }) =>
      more(id, "fallback") > SOME ? [{ node: id, requests: real(more(id, "degraded")) }] : [],
    ),
    failed: expectations.filter((e) => e.status === "fail" && normal.passed.has(e.id)).map((e) => e.label),
  };
  const measure = (): OutageMeasure => ({
    share,
    recoveredMs,
    standIns: Object.fromEntries(
      [...account.totals].flatMap(([id, { fallback }]) => (fallback > SOME ? [[id, real(fallback)]] : [])),
    ),
    ...placesIn(ctx, ends, usually, account, waits, trafficFrom(plan.simulation)),
    expectations: expectations.flatMap(({ id, label, status }) =>
      status === "pass" || status === "fail" ? [{ id, label, met: status === "pass" }] : [],
    ),
  });
  const usual = (field: Field) => real(counted.reduce((sum, { id }) => sum + usually.totals.get(id)![field], 0));
  const open = ({ messages, done }: Account) => messages.filter((_, i) => done[i] === undefined).length;
  const moments = {
    ...noticedBy(trouble, plan.startMs, outcome.callers),
    usual: {
      lost: usual("lost"),
      ...(usual("lost") > real(lostForGood(usually)) && { tries: true as const }),
      deadLettered: usual("deadLettered"),
      refused: usual("rejected"),
    },
    queues: queuesOf(ctx, plan.startMs, usually, account, real),
    open: { more: real(open(account) - open(usually)), usual: real(open(usually)) },
    scale,
  };
  return { outcome, measure, moments };
}

/**
 * Takes each component down in turn, then whole boundaries, then cuts connections. Yields the plan (after the run with nothing down), then each component's outcome
 * as it finishes, busiest first, and slices between them; a caller that stops pulling has stopped it.
 */
export function* sweepOutages(diagram: DiagramFile, opts: SweepOptions = {}): Generator<SweepStep, SweepEnd, void> {
  const now = opts.now ?? (() => performance.now());
  const deadline = now() + (opts.wallMs ?? SWEEP_LIMITS.wallMs);
  const outOfTime = () => now() > deadline;
  const traffic = baseline(diagram, opts.simulation);
  if (!traffic) return "traffic";
  const ctx = buildContext(diagram);
  if (startWork(traffic.simulation, ctx) > EVIDENCE_LIMITS.startWork) return "tooBig";
  try {
    const ends = arrivalsOf(ctx, traffic.simulation);
    const connections = opts.componentsOnly ? [] : cuttable(ctx);
    const normal = yield* playNormal(ctx, ends, traffic, connections, outOfTime);
    if (!normal) return "time";
    const { totals, answering } = normal.account;
    // Monitoring only watches the traffic: like what sends it, it says nothing about what breaks.
    const components = diagram.nodes.filter((n) => !sends(ctx, n.id) && !isMonitoring(n.stencil));
    const busy = (id: string) => totals.get(id)!.processed;
    const candidates = components
      .map((n) => n.id)
      .filter((id) => busy(id) > 0)
      .sort((a, b) => busy(b) - busy(a) || ctx.rank(a) - ctx.rank(b));
    // The automatic ranking orders completed work. A specific question can include work still in flight.
    if (!candidates.length && !opts.only) return "traffic";
    const active = new Set(candidates);
    if (opts.only) for (const { id } of components) if (normal.account.visits.has(id)) active.add(id);
    // Sampled, a trickle may not show at all: too few to try isn't the same as none.
    const quiet = components.map((n) => n.id).filter((id) => !active.has(id));
    const reached = reachedBy(ctx, traffic.simulation);
    const members = opts.componentsOnly ? new Map<string, BoundaryMembers>() : boundaryMembers(ctx);
    const place = new Map([...members.keys()].map((id, i) => [id, i]));
    const boundaries = busiest(
      worthwhile(ctx, members, candidates),
      (id) => members.get(id)!.down.reduce((sum, node) => sum + busy(node), 0),
      (id) => place.get(id)!,
    );
    const ways = new Map<string, number>();
    const used = connections.filter((e) => normal.used.has(e.id));
    for (const { to } of used) ways.set(to, (ways.get(to) ?? 0) + 1);
    // Cutting the only way in is that component's outage, unless a caller waits for an answer that now never comes.
    const cuts = busiest(
      used.flatMap((e) => (ways.get(e.to)! > 1 || (e.sync && answering.has(e.to)) ? [e.id] : [])),
      (id) => normal.used.get(id)!,
      ctx.rank,
    );
    const plan: OutagePlan = {
      ...traffic,
      sent: trafficSent(
        normal.account.messages.map(({ kind }) => kind),
        traffic.simulation,
      ),
      candidates,
      idle: quiet.filter((id) => !reached.has(id)),
      rare: quiet.filter((id) => reached.has(id)),
      boundaries: boundaries.ids,
      connections: cuts.ids,
      beyond: { boundaries: boundaries.beyond, connections: cuts.beyond },
      baselineLoses: lostForGood(normal.account) > SOME,
      baselinePilesUp: normal.pilesUp,
    };
    yield { kind: "plan", plan };
    const { only, part = 0, of = 1 } = opts;
    const done = new Set(opts.done);
    /** What to play for a target; nothing when no message reaches it. */
    const outageOf = ({ kind, id }: OutageTarget): Down[] => {
      if (kind === "component") return active.has(id) ? [{ node: id }] : [];
      if (kind === "connection") {
        const e = used.find((e) => e.id === id);
        return e ? [{ node: id, connection: { from: e.from, to: e.to } }] : [];
      }
      const boundary = members.get(id);
      return boundary?.down.some((node) => active.has(node)) ? [{ node: id, boundary }] : [];
    };
    const targets = only ? [only] : targetsOf(plan).filter((target) => !done.has(targetKey(target)));
    for (const [i, outage] of targets.flatMap(outageOf).entries()) {
      if (i % of !== part) continue;
      const played = yield* playOutage(ctx, ends, plan, normal, outage, outOfTime);
      if (!played) return "time";
      const { outcome, moments } = played;
      if (!only || !opts.moments) {
        yield { kind: "outcome", outcome };
        continue;
      }
      const answers = yield* slowestAnswers(ctx, plan, outage, outOfTime);
      if (outOfTime()) return "time";
      yield { kind: "outcome", outcome, moments: { ...moments, ...(answers && { answers }) } };
    }
    return "complete";
  } catch (error) {
    if (error instanceof WorkBudgetError) return "tooBig";
    throw error;
  }
}
