import "../sim/cache/cacheRuntime";
import { emptyInputs, freePlayScale } from "../live/playbackInputs";
import { DEFAULT_SEED } from "../live/storm";
import type { DiagramFile, Simulation, TrafficShape } from "../model/types";
import { sourceTraffic } from "../sim/capacityInputs";
import { WorkBudgetError } from "../sim/engine";
import { estimateTotalMs, trafficRateAt, trafficWindow } from "../sim/simulation";
import { arrivalsOf, isMonitoring, type Arrivals } from "./arrivals";
import { buildContext, type CheckContext } from "./context";
import { startWork } from "./evidence";
import { EVIDENCE_LIMITS } from "./evidenceLimits";
import { damage, SAMPLE_MS, SOME, watch, type Account } from "./outageDamage";
import { AFTER_MS, OUTAGE_MS, outageSimulation, SWEEP_LIMITS, type OutageOutcome, type OutagePlan } from "./outagePlan";

// What breaks first (docs/design-review/2026-12-24-what-breaks-first.md): plays the diagram once with nothing down,
// then once per component with that component down for 10 s, on the same seed and traffic, and reports what each outage
// did on top of the first run. Both runs give each message the same luck, so it's compared with itself
// (outageDamage.ts); what counts as arrived is in arrivals.ts. Pure and deterministic: the numbers never depend on the
// machine, on how many workers share the components, or on when the clock runs out; only which components were tried
// does.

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
function baseline(
  diagram: DiagramFile,
  id: string | undefined,
): Omit<OutagePlan, "candidates" | "idle" | "rare"> | undefined {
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

/** Plays a run to its end, reading by reading. False: the clock ran out first. */
function* playThrough(
  { run, read }: ReturnType<typeof watch>,
  endMs: number,
  outOfTime: () => boolean,
): Generator<SweepStep, boolean, void> {
  for (let at = 0; at < endMs;) {
    if (outOfTime()) return false;
    run.step(SAMPLE_MS);
    read((at += SAMPLE_MS));
    yield { kind: "slice" };
  }
  return true;
}

/** The run with nothing down: its account, the expectations that hold, and the connections that carried a message. */
interface Normal {
  account: Account;
  passed: ReadonlySet<string>;
  used: ReadonlySet<string>;
}

/** Plays one component's outage and measures it against the run with nothing down. */
function* playOutage(
  ctx: CheckContext,
  ends: Arrivals,
  plan: OutagePlan,
  normal: Normal,
  node: string,
  outOfTime: () => boolean,
): Generator<SweepStep, OutageOutcome | undefined, void> {
  const endMs = plan.simulation.durationMs!;
  const watched = watch(ctx, ends, outageSimulation(plan, node));
  if (!(yield* playThrough(watched, endMs, outOfTime))) return undefined;
  const { run, account } = watched;
  const usually = normal.account;
  const { missing, waiting, recoveredMs } = damage(usually, account, plan);
  /** What each component counts over its own normal run: what one place gains never hides what another lost. */
  const extra = (of: (from: Account, id: string) => number) =>
    ctx.diagram.nodes.reduce((sum, { id }) => sum + Math.max(0, of(account, id) - of(usually, id)), 0);
  const scale = run.state().scale ?? 1;
  const real = (dots: number) => (dots > SOME ? Math.max(1, Math.round(dots * scale)) : 0);
  const worse = (id: string, ...fields: Parameters<Account["total"]>[1][]) =>
    fields.reduce((sum, f) => sum + account.total(id, f) - usually.total(id, f), 0) > SOME;
  // As the drill report: what the component drops is every caller's loss; a caller's own troubles name it alone.
  const callers = new Set(ctx.incoming(node).flatMap((e) => (!e.dlq && normal.used.has(e.id) ? [e.from] : [])));
  const hit = worse(node, "dropped");
  return {
    node,
    missing: !missing && !ends.onTheWay(node, usually.answering.has(node)) ? null : missing && Math.round(missing),
    lost: real(extra((from, id) => from.lostAt(id))),
    deadLettered: real(extra((from, id) => from.total(id, "deadLettered"))),
    refused: real(extra((from, id) => from.total(id, "rejected"))),
    waiting: real(waiting),
    callers: [...callers].filter((id) => hit || worse(id, "dropped", "timedOut", "shortCircuited")),
    recoveredMs,
    failed: run
      .state()
      .expectations.filter((e) => e.status === "fail" && normal.passed.has(e.id))
      .map((e) => e.label),
  };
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
    const watched = watch(ctx, ends, traffic.simulation);
    if (!(yield* playThrough(watched, traffic.simulation.durationMs!, outOfTime))) return "time";
    const { run, account } = watched;
    const normal: Normal = {
      account,
      passed: new Set(run.state().expectations.flatMap((e) => (e.status === "pass" ? [e.id] : []))),
      used: new Set(Object.values(run.engine.snapshot().edges).flatMap((e) => (e.delivered > 0 ? [e.id] : []))),
    };
    // Sources and clients are where traffic comes from, and monitoring only watches it: neither says what breaks.
    const components = diagram.nodes.filter((n) => {
      const role = ctx.role(n.id);
      return role !== "source" && role !== "none" && !isMonitoring(n.stencil);
    });
    const busy = (id: string) => account.total(id, "processed");
    const candidates = components
      .map((n) => n.id)
      .filter((id) => busy(id) > 0)
      .sort((a, b) => busy(b) - busy(a) || ctx.rank(a) - ctx.rank(b));
    if (!candidates.length) return "traffic";
    // Sampled, a trickle may not show at all: too few to try isn't the same as none.
    const quiet = components.map((n) => n.id).filter((id) => !busy(id));
    const reached = reachedBy(ctx, traffic.simulation);
    const plan: OutagePlan = {
      ...traffic,
      candidates,
      idle: quiet.filter((id) => !reached.has(id)),
      rare: quiet.filter((id) => reached.has(id)),
      baselineLoses: diagram.nodes.some((n) => account.lostAt(n.id) > 0),
    };
    yield { kind: "plan", plan };
    const of = opts.of ?? 1;
    for (const [i, node] of candidates.entries()) {
      if (i % of !== (opts.part ?? 0)) continue;
      const outcome = yield* playOutage(ctx, ends, plan, normal, node, outOfTime);
      if (!outcome) return "time";
      yield { kind: "outcome", outcome };
    }
    return "complete";
  } catch (error) {
    if (error instanceof WorkBudgetError) return "tooBig";
    throw error;
  }
}
