import "../sim/cache/cacheRuntime";
import { emptyInputs, freePlayScale } from "../live/playbackInputs";
import { DEFAULT_SEED } from "../live/storm";
import type { DiagramFile, Simulation, TrafficShape } from "../model/types";
import { sourceTraffic } from "../sim/capacityInputs";
import { createDrillRecorder } from "../sim/drillReport";
import { WorkBudgetError } from "../sim/engine";
import { SIM_TICK_MS } from "../sim/scheduler";
import { createSimulationRun, estimateTotalMs, trafficRateAt, trafficWindow } from "../sim/simulation";
import type { SimulationRun } from "../sim/types";
import { resolveNodeProps } from "../sim/defaults";
import { arrivalsOf, isMonitoring, type Arrivals } from "./arrivals";
import { buildContext, isBroker, type CheckContext } from "./context";
import { startWork } from "./evidence";
import { EVIDENCE_LIMITS } from "./evidenceLimits";
import {
  AFTER_MS,
  OUTAGE_MS,
  outageSimulation,
  SMALL_SHARE,
  SWEEP_LIMITS,
  type OutageOutcome,
  type OutagePlan,
} from "./outagePlan";

// What breaks first (docs/design-review/2026-12-24-what-breaks-first.md): plays the diagram once with nothing down,
// then once per component with that component down for 10 s, on the same seed and traffic, and reports what each outage
// did on top of the first run. Every count is compared component by component, each with its own normal run, and only
// then added up: what one place gains never hides what another lost. What counts as arrived is in arrivals.ts. Pure
// and deterministic: the numbers never depend on the machine, on how many workers share the components, or on when the
// clock runs out; only which components were tried does.

/** The engine is read this often, simulated: the drill report's own interval. */
const SAMPLE_MS = 500;
const SETTLE_MS = 5_000;
/** The latest an outage starts, so its recovery still fits in the minute. */
const LATEST_START = SWEEP_LIMITS.simulatedMs - OUTAGE_MS - AFTER_MS;

export interface SweepOptions {
  /** A saved simulation's id; without one, the diagram's own rates. */
  simulation?: string;
  now?: () => number;
  wallMs?: number;
  /** This sweep's share of the components, when several workers split them: every `of`-th from `part`. */
  part?: number;
  of?: number;
}

export type SweepStep =
  { kind: "plan"; plan: OutagePlan } | { kind: "outcome"; outcome: OutageOutcome } | { kind: "slice" };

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

/** The traffic to play, with nothing down. A saved simulation's own outages, notes and traces are left out. */
function baseline(diagram: DiagramFile, id: string | undefined): Omit<OutagePlan, "candidates" | "idle"> | undefined {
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
  };
}

/**
 * How far two runs' counts differ by luck alone, when `usual` sampled messages of the first came down to chance: four
 * standard deviations of the difference, as a sweep compares many counts. For what hardly ever happens, as many as
 * come together less than once in 10,000 times. 0 where nothing is left to chance.
 */
const chance = (usual: number) =>
  usual > 0 ? Math.max(4 * Math.sqrt(2 * usual), Math.log(1e-4) / Math.log(Math.min(usual, 0.1))) : 0;

type Counts = Map<string, number>;
const at = (counts: Counts, id: string) => counts.get(id) ?? 0;
const add = (counts: Counts, id: string, n: number) => counts.set(id, at(counts, id) + n);
const total = (counts: Counts) => [...counts.values()].reduce((sum, n) => sum + n, 0);

/** One moment of a run, in sampled messages by component, since the start. */
interface Reading {
  arrived: Counts;
  lost: Counts;
  /** Queued there at this moment. */
  queued: Counts;
}
const NOTHING: Reading = { arrived: new Map(), lost: new Map(), queued: new Map() };

/** Plays a simulation and keeps the counts, where the engine reports each message once. */
function watch(ctx: CheckContext, ends: Arrivals, simulation: Simulation) {
  const arrived: Counts = new Map();
  const lost: Counts = new Map();
  /** Of `lost`: because the component was down. Never luck. */
  const down: Counts = new Map();
  /** Whose callers wait for its answers. */
  const answering = new Set<string>();
  const run = createSimulationRun(ctx.diagram, simulation, {
    onHandled(h) {
      if (h.answers) answering.add(h.node);
      if (ends.arrived(h)) add(arrived, h.node, h.dots);
    },
    onLoss(l) {
      add(lost, l.node, l.dots);
      if (l.intentional === "down") add(down, l.node, l.dots);
    },
  });
  const measure = (node: string, field: "processed" | "backlog" | "deadLettered" | "rejected") =>
    run.engine.measure({ node, field }) ?? 0;
  const all = (field: Parameters<typeof measure>[1]): Counts =>
    new Map(ctx.diagram.nodes.map((n) => [n.id, measure(n.id, field)]));
  // Nobody takes messages out of these: what's in them arrived (or was set aside), and isn't held up.
  const queues = ctx.diagram.nodes
    .filter((n) => !isBroker(ctx, n.id) || ctx.routes(n.id).some((e) => !e.dlq))
    .map((n) => ({ id: n.id, groups: ctx.topology.groups.get(n.id) ?? [] }));
  const queued = (q: (typeof queues)[number]) =>
    q.groups.length > 1
      ? q.groups.reduce((sum, g) => sum + (run.engine.measure({ node: q.id, field: "lag", group: g.name }) ?? 0), 0)
      : measure(q.id, "backlog");
  return {
    run,
    down,
    answering,
    all,
    read(): Reading {
      const now = new Map(arrived);
      for (const id of ends.shelves) now.set(id, measure(id, "processed"));
      return { arrived: now, lost: new Map(lost), queued: new Map(queues.map((q) => [q.id, queued(q)])) };
    },
  };
}

type Trouble = "dropped" | "timedOut" | "shortCircuited";
const TROUBLES: readonly Trouble[] = ["dropped", "timedOut", "shortCircuited"];

/** The run with nothing down: a reading per moment, each component's troubles then, and its totals at the end. */
interface Baseline {
  at: Map<number, Reading & { trouble: Map<string, Record<Trouble, number>> }>;
  deadLettered: Counts;
  rejected: Counts;
  processed: Counts;
  passed: Set<string>;
  answering: Set<string>;
  /** Connections that carried a message. */
  used: Set<string>;
  caches: Set<string>;
  /** Of what each component handles, the share that fails by chance as it's configured. */
  fails: Counts;
  /** The most that was ever queued at each component. */
  longest: Counts;
}

/** The moments a run is read: every 500 ms, and just before the component goes down and comes back. */
function moments(plan: Pick<OutagePlan, "startMs" | "simulation">): number[] {
  const all = [plan.startMs - SIM_TICK_MS, plan.startMs + OUTAGE_MS - SIM_TICK_MS];
  for (let t = SAMPLE_MS; t <= plan.simulation.durationMs!; t += SAMPLE_MS) all.push(t);
  return all.filter((t) => t > 0).sort((a, b) => a - b);
}

/** Plays `run` moment by moment. False: the clock ran out first. */
function* playThrough(
  run: SimulationRun,
  times: readonly number[],
  outOfTime: () => boolean,
  visit: (at: number) => void,
): Generator<SweepStep, boolean, void> {
  run.setTraceActions(false);
  let at = 0;
  for (const next of times) {
    if (outOfTime()) return false;
    run.step(next - at);
    at = next;
    visit(at);
    yield { kind: "slice" };
  }
  return true;
}

/** Each component's failure rate in this traffic, at its highest. */
function failureRates(diagram: DiagramFile, simulation: Simulation): Counts {
  return new Map(
    diagram.nodes.map((n) => {
      const setup = simulation.setup?.props?.[n.id];
      const steps = (simulation.timeline ?? []).flatMap((s) =>
        s.action.do === "props" && s.action.node === n.id ? [s.action.props] : [],
      );
      return [
        n.id,
        Math.max(...[setup, ...steps].map((props) => resolveNodeProps(diagram, n, { ...setup, ...props }).failureRate)),
      ];
    }),
  );
}

function* playBaseline(
  ctx: CheckContext,
  ends: Arrivals,
  plan: Pick<OutagePlan, "simulation" | "startMs">,
  outOfTime: () => boolean,
): Generator<SweepStep, Baseline | undefined, void> {
  const { run, read, all, answering } = watch(ctx, ends, plan.simulation);
  const trouble = () =>
    new Map(
      ctx.diagram.nodes.map((n) => {
        const of = (field: Trouble) => run.engine.measure({ node: n.id, field }) ?? 0;
        return [n.id, { dropped: of("dropped"), timedOut: of("timedOut"), shortCircuited: of("shortCircuited") }];
      }),
    );
  const times: Baseline["at"] = new Map([[0, { ...NOTHING, trouble: trouble() }]]);
  const longest: Counts = new Map();
  const finished = yield* playThrough(run, moments(plan), outOfTime, (time) => {
    const reading = read();
    times.set(time, { ...reading, trouble: trouble() });
    for (const [id, n] of reading.queued) if (n > at(longest, id)) longest.set(id, n);
  });
  if (!finished) return undefined;
  const last = run.engine.snapshot();
  return {
    at: times,
    deadLettered: all("deadLettered"),
    rejected: all("rejected"),
    processed: all("processed"),
    passed: new Set(run.state().expectations.flatMap((e) => (e.status === "pass" ? [e.id] : []))),
    answering,
    used: new Set(Object.values(last.edges).flatMap((e) => (e.delivered > 0 ? [e.id] : []))),
    caches: new Set(Object.values(last.nodes).flatMap((n) => (n.cache ? [n.id] : []))),
    fails: failureRates(ctx.diagram, plan.simulation),
    longest,
  };
}

/** Plays one component's outage and measures it against the run with nothing down. */
function* playOutage(
  ctx: CheckContext,
  ends: Arrivals,
  plan: OutagePlan,
  base: Baseline,
  node: string,
  outOfTime: () => boolean,
): Generator<SweepStep, OutageOutcome | undefined, void> {
  const { run, down, all, read } = watch(ctx, ends, outageSimulation(plan, node));
  const scale = run.state().scale ?? 1;
  const times = moments(plan);
  const end = times.at(-1)!;
  const { startMs } = plan;
  const backMs = startMs + OUTAGE_MS;
  const normal = (time: number) => base.at.get(time)!;
  // Elsewhere nothing can differ because of this outage, so what differs is luck.
  const touched = [...ends.touched(node, base.answering)];

  /** A normal outage-length of a count: those 10 s, or the average since, when the path is a slow one. */
  const usual = (of: (r: Reading) => number) => {
    const since = of(normal(end)) - of(normal(startMs));
    return Math.max(of(normal(backMs)) - of(normal(startMs)), (since * OUTAGE_MS) / Math.max(OUTAGE_MS, end - startMs));
  };
  const unlucky = new Map(touched.map((id) => [id, at(base.processed, id) * unluckyShare(ctx, base, id)]));
  /** How many of the messages lost at `id` over a while were bad luck: what was lost then, or could well have been. */
  const luck = (id: string, usually: number, part = 1) => Math.max(usually, at(unlucky, id) * part);
  /** What each component counts over its own normal run, where that's more than luck. */
  const extra = (now: Counts, usually: Counts, lucky: (id: string, usually: number) => number) =>
    touched.reduce((sum, id) => {
      const more = at(now, id) - at(usually, id);
      return more > chance(lucky(id, at(usually, id))) ? sum + more : sum;
    }, 0);
  /**
   * How much longer than normal a queue may be before it counts as held up: 5% of what it normally handles in an
   * outage, or what luck alone makes of it (never more than twice its longest).
   */
  const slack: Counts = new Map(
    touched.map((id) => {
      const handled = at(base.processed, id);
      const swing = Math.min(chance(handled * queueLuck(ctx, base, id)), 2 * at(base.longest, id));
      return [id, Math.max(1, (handled * OUTAGE_MS * SMALL_SHARE) / 100 / end, swing)];
    }),
  );
  const heldUp = (time: number, queued: Counts) => {
    const more = (id: string) => at(queued, id) - at(normal(time).queued, id);
    const held = new Set(touched.filter((id) => more(id) > at(slack, id)));
    // What a queue already handed to its consumers waits there: part of the same queue.
    for (const id of [...held]) for (const e of ctx.routes(id)) if (isBroker(ctx, id) && !e.deny) held.add(e.to);
    return [...held].reduce((sum, id) => sum + Math.max(0, more(id)), 0);
  };

  // Which callers the outage hit, by the drill report's own rules, from counters with the baseline's taken off.
  let now = 0;
  const recorder = createDrillRecorder(
    ctx.diagram,
    [],
    {
      measure(metric) {
        const value = run.engine.measure(metric);
        if (value === undefined || !("node" in metric)) return value;
        const field = TROUBLES.find((f) => f === metric.field);
        if (!field) return value;
        const usually = normal(now).trouble.get(metric.node)?.[field] ?? 0;
        const fair = down.has(metric.node) ? 0 : chance(luck(metric.node, usually, now / end));
        return Math.max(0, value - usually - fair);
      },
      lostTotal: () => 0,
    },
    (n) => n,
  );
  const fault = (isDown: boolean) => ({ kind: "node", node, down: isDown }) as const;
  if (startMs === 0) recorder.fault(fault(true), undefined, 0);

  let last = NOTHING;
  let lastTime = 0;
  let behindAt = backMs;
  const finished = yield* playThrough(run, times, outOfTime, (time) => {
    now = time;
    if (time === startMs - SIM_TICK_MS) recorder.fault(fault(true), undefined, startMs);
    if (time === backMs - SIM_TICK_MS) recorder.fault(fault(false), undefined, backMs);
    if (time % SAMPLE_MS) return;
    recorder.sample(time, time === end);
    const reading = read();
    if (time > backMs) {
      const before = normal(lastTime).lost;
      const stillLosing = touched.some((id) => {
        const usually = at(normal(time).lost, id) - at(before, id);
        const lost = at(reading.lost, id) - at(last.lost, id);
        return lost - usually > chance(luck(id, usually, (time - lastTime) / end));
      });
      if (stillLosing || heldUp(time, reading.queued)) behindAt = time;
    }
    last = reading;
    lastTime = time;
  });
  if (!finished) return undefined;

  const real = (n: number) => Math.round(n * scale);
  // Lost because the component was down is never luck; only what it would have lost anyway comes off.
  const lost = extra(last.lost, normal(end).lost, (id, usually) => (down.has(id) ? 0 : luck(id, usually)));
  const deadLettered = extra(all("deadLettered"), base.deadLettered, luck);
  const refused = extra(all("rejected"), base.rejected, (_, usually) => usually);
  const waiting = heldUp(end, last.queued);
  return {
    node,
    missing: missingShare(ctx, ends, base, {
      node,
      touched,
      normally: normal(end).arrived,
      arrived: last.arrived,
      usual,
      harmed: Math.min(1, (lost + deadLettered + refused + waiting) / ((at(base.processed, node) * OUTAGE_MS) / end)),
    }),
    lost: real(lost),
    deadLettered: real(deadLettered),
    refused: real(refused),
    waiting: real(waiting),
    callers: (recorder.report()[0]?.callers ?? []).filter((id) =>
      ctx.incoming(node).some((e) => e.from === id && base.used.has(e.id)),
    ),
    // As the drill report: quiet for a second before the end counts as over.
    recoveredMs: end - behindAt >= 2 * SAMPLE_MS ? behindAt - backMs : null,
    failed: run
      .state()
      .expectations.filter((e) => e.status === "fail" && base.passed.has(e.id))
      .map((e) => e.label),
  };
}

/**
 * The percentage: over the ends of the traffic, what each is short of its own normal run, at most an outage-length of
 * it, as a share of a normal outage-length at all of them. Null: nothing that goes by this component ends anywhere.
 */
function missingShare(
  ctx: CheckContext,
  ends: Arrivals,
  base: Baseline,
  of: {
    node: string;
    touched: readonly string[];
    normally: Counts;
    arrived: Counts;
    usual: (of: (r: Reading) => number) => number;
    /** Of what normally goes by the component in an outage, the share lost, set aside, turned away or still waiting. */
    harmed: number;
  },
): number | null {
  const { node, touched, normally, arrived, usual, harmed } = of;
  const all = new Set([...normally].flatMap(([id, n]) => (n > 0 ? [id] : [])));
  const calls = base.answering.has(node);
  if (!ends.onTheWay(node, all, calls)) return null;
  const share = new Map([...all].map((id) => [id, usual((r) => at(r.arrived, id))]));
  const within = touched.filter((id) => all.has(id));
  // Ends that stand in for each other are one end: what moved to another arrived there.
  const together = new Map(within.map((id) => [id, new Set([id])]));
  for (const set of ends.standIns(node, base.caches)) {
    const joined = new Set([...set].flatMap((id) => [...(together.get(id) ?? [])]));
    for (const id of joined) together.set(id, joined);
  }
  /** Of what arrives at an end, the share that comes down to chance: on its way, or going on from there or not. */
  const byChance = (id: string) => {
    const splits = ctx.role(id) !== "store" && ctx.routes(id).some((e) => !e.deny && (e.share ?? 1) < 1);
    const goesOn = splits ? 1 - at(normally, id) / Math.max(1, at(base.processed, id)) : 0;
    return Math.min(1, luckyShare(ctx, base, id) + Math.max(0, goesOn));
  };
  let short = 0;
  for (const group of new Set(together.values())) {
    let missing = 0;
    for (const id of group) {
      const less = at(normally, id) - at(arrived, id);
      if (less < 0 || less > chance(at(normally, id) * byChance(id))) missing += less;
      // Could be luck alone. Where everything has to come by the component, what it harmed is certain.
      else if (less > 0 && ends.dependsOn(id, node, calls)) missing += Math.min(less, harmed * at(share, id));
    }
    short += Math.min(
      Math.max(0, missing),
      [...group].reduce((sum, id) => sum + at(share, id), 0),
    );
  }
  return Math.round((100 * short) / total(share));
}

/** Each of `ids` and whatever they wait for: a call that fails can fail its caller. */
function withCalls(ctx: CheckContext, base: Baseline, ids: Iterable<string>): Set<string> {
  const all = new Set(ids);
  for (const from of all) for (const e of ctx.requests(from)) if (base.answering.has(e.to)) all.add(e.to);
  return all;
}

/** Of what `id` handles, the share lost there by chance: it fails, or a queue's reader fails as often as it may try. */
function unluckyShare(ctx: CheckContext, base: Baseline, id: string): number {
  if (!isBroker(ctx, id)) return at(base.fails, id);
  const tries = resolveNodeProps(ctx.diagram, ctx.nodes.get(id)!, {}).maxDeliveryCount;
  return ctx.routes(id).reduce(
    (sum, e) => {
      if (e.deny) return sum;
      const fine = [...withCalls(ctx, base, [e.to])].reduce((p, one) => p * (1 - Math.min(1, at(base.fails, one))), 1);
      return sum + (1 - fine) ** Math.max(1, tries);
    },
    at(base.fails, id),
  );
}

/** Of what reaches `id`, at most the share that comes down to chance on its way: failures there, and shares of traffic. */
function luckyShare(ctx: CheckContext, base: Baseline, id: string): number {
  const lost = base.at.get([...base.at.keys()].at(-1)!)!.lost;
  const fails = (other: string) =>
    Math.max(at(base.fails, other), at(lost, other) / Math.max(1, at(base.processed, other) + at(lost, other)));
  const before = new Set([id]);
  let share = 0;
  for (const from of before)
    for (const e of ctx.incoming(from)) {
      if (e.deny) continue;
      share += 1 - Math.min(1, e.share ?? 1);
      before.add(e.from);
    }
  for (const one of withCalls(ctx, base, before)) share += fails(one);
  return Math.min(1, share);
}

/** The same for a queue: what reaches it, and how evenly it's worked off. */
function queueLuck(ctx: CheckContext, base: Baseline, id: string): number {
  const workers = isBroker(ctx, id) ? ctx.routes(id).map((e) => e.to) : [id];
  return workers.reduce(
    (sum, worker) => {
      const { jitter } = resolveNodeProps(ctx.diagram, ctx.nodes.get(worker)!, {});
      // A time spread evenly over ±jitter has a variance of a third of its square.
      return sum + at(base.fails, worker) + jitter ** 2 / 3;
    },
    luckyShare(ctx, base, id),
  );
}

/**
 * Takes each component down in turn. Yields the plan (after the run with nothing down), then each component's outcome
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
    const base = yield* playBaseline(ctx, ends, traffic, outOfTime);
    if (!base) return "time";
    // Sources and clients are where traffic comes from, and monitoring only watches it: neither says what breaks.
    const components = diagram.nodes.filter((n) => {
      const role = ctx.role(n.id);
      return role !== "source" && role !== "none" && !isMonitoring(n.stencil);
    });
    const busy = (id: string) => at(base.processed, id);
    const candidates = components
      .map((n) => n.id)
      .filter((id) => busy(id) > 0)
      .sort((a, b) => busy(b) - busy(a) || ctx.rank(a) - ctx.rank(b));
    if (!candidates.length) return "traffic";
    const plan: OutagePlan = {
      ...traffic,
      candidates,
      idle: components.map((n) => n.id).filter((id) => !busy(id)),
      baselineLoses: total(base.at.get(traffic.simulation.durationMs!)!.lost) > 0,
    };
    yield { kind: "plan", plan };
    const of = opts.of ?? 1;
    for (const [i, node] of candidates.entries()) {
      if (i % of !== (opts.part ?? 0)) continue;
      const outcome = yield* playOutage(ctx, ends, plan, base, node, outOfTime);
      if (!outcome) return "time";
      yield { kind: "outcome", outcome };
    }
    return "complete";
  } catch (error) {
    if (error instanceof WorkBudgetError) return "tooBig";
    throw error;
  }
}
