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
import { stencilRelation } from "../stencils/relations";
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
// did on top of the first run. Pure and deterministic: the numbers never depend on the machine, on how many workers
// share the components, or on when the clock runs out; only which components were tried does.

/** The engine is read this often, simulated: the drill report's own interval. */
const SAMPLE_MS = 500;
const SETTLE_MS = 5_000;
/** The latest an outage starts in a saved simulation, so its recovery still fits in the minute. */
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

/** How a sweep ended: every component tried, out of time, or nothing it could play. */
export type SweepEnd = "complete" | "time" | "traffic" | "tooBig";

const onGrid = (ms: number) => Math.round(ms / SAMPLE_MS) * SAMPLE_MS;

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
 * When the outage starts: 5 s after the traffic does (a quarter of the way in, when there's less than 20 s of it), or
 * at the start of the busiest 10 s after that. Undefined: nothing is sent in the first minute.
 */
export function outageStart(sim: Simulation): number | undefined {
  const shapes = [
    ...sim.traffic.map((p) => p.shape),
    ...(sim.timeline ?? []).flatMap((s): TrafficShape[] =>
      s.action.do === "inject"
        ? [{ kind: "burst", count: s.action.count, atMs: s.atMs, spreadMs: s.action.spreadMs }]
        : [],
    ),
  ].filter((shape) => sent(shape, 0, SWEEP_LIMITS.simulatedMs) > 0);
  if (!shapes.length) return undefined;
  const windows = shapes.map(trafficWindow);
  const first = Math.min(...windows.map((w) => w.startMs));
  const last = Math.max(...windows.map((w) => w.endMs));
  const earliest = Math.max(SAMPLE_MS, onGrid(first + Math.min(SETTLE_MS, (last - first) / 4)));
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
  const ownMs = saved ? estimateTotalMs(saved) : 0;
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

/** Where traffic ends: what reaches these has arrived. Monitoring and dead-letter queues don't count. */
function endsOf(ctx: CheckContext): string[] {
  const receives = ctx.diagram.nodes.filter(
    (n) => ctx.role(n.id) !== "none" && !monitoring(n.stencil) && ctx.incoming(n.id).some((e) => !e.dlq && !e.deny),
  );
  const ends = receives.filter((n) => !ctx.routes(n.id).some((e) => !e.dlq && !e.deny));
  return (ends.length ? ends : receives).map((n) => n.id);
}

const monitoring = (stencil: string) => stencilRelation(stencil).in === "telemetry";

/** One moment of a run, in sampled messages. */
interface Reading {
  arrived: number;
  lost: number;
  waiting: number;
}

function reader(ctx: CheckContext, run: SimulationRun) {
  const { engine } = run;
  const field = (node: string, f: "processed" | "backlog") => engine.measure({ node, field: f }) ?? 0;
  const ends = endsOf(ctx);
  // Nobody takes messages out of these: what's in them arrived (or was set aside), and isn't held up.
  const resting = ctx.diagram.nodes
    .filter((n) => isBroker(ctx, n.id) && !ctx.routes(n.id).some((e) => !e.dlq))
    .map((n) => n.id);
  return (): Reading => ({
    arrived: ends.reduce((sum, id) => sum + field(id, "processed"), 0),
    lost: engine.lostTotal(),
    waiting: (engine.measure({ system: "inSystem" }) ?? 0) - resting.reduce((sum, id) => sum + field(id, "backlog"), 0),
  });
}

type Trouble = "dropped" | "timedOut" | "shortCircuited";

/** The run with nothing down: a reading per moment, each component's troubles then, and its totals at the end. */
interface Baseline {
  at: Map<number, Reading & { trouble: Map<string, Record<Trouble, number>> }>;
  deadLettered: number;
  passed: Set<string>;
  processed: Map<string, number>;
}

/**
 * How far two runs differ by chance alone when the count is `count` sampled messages: three standard deviations. A
 * component is blamed only for more than this, so a system that already loses messages isn't blamed on the outage. With
 * nothing lost in the baseline it's 0: one lost message counts.
 */
const chance = (count: number) => 3 * Math.sqrt(Math.max(0, count));

const deadLetters = (ctx: CheckContext, run: SimulationRun) =>
  ctx.diagram.nodes.reduce((sum, n) => sum + (run.engine.measure({ node: n.id, field: "deadLettered" }) ?? 0), 0);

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

function* playBaseline(
  ctx: CheckContext,
  plan: Pick<OutagePlan, "simulation" | "startMs">,
  outOfTime: () => boolean,
): Generator<SweepStep, Baseline | undefined, void> {
  const run = createSimulationRun(ctx.diagram, plan.simulation);
  const read = reader(ctx, run);
  const at: Baseline["at"] = new Map();
  const finished = yield* playThrough(run, moments(plan), outOfTime, (time) => {
    const trouble = new Map(
      ctx.diagram.nodes.map((n) => {
        const of = (field: Trouble) => run.engine.measure({ node: n.id, field }) ?? 0;
        return [n.id, { dropped: of("dropped"), timedOut: of("timedOut"), shortCircuited: of("shortCircuited") }];
      }),
    );
    at.set(time, { ...read(), trouble });
  });
  if (!finished) return undefined;
  return {
    at,
    deadLettered: deadLetters(ctx, run),
    passed: new Set(run.state().expectations.flatMap((e) => (e.status === "pass" ? [e.id] : []))),
    processed: new Map(
      ctx.diagram.nodes.map((n) => [n.id, run.engine.measure({ node: n.id, field: "processed" }) ?? 0]),
    ),
  };
}

/** Plays one component's outage and measures it against the run with nothing down. */
function* playOutage(
  ctx: CheckContext,
  plan: OutagePlan,
  base: Baseline,
  node: string,
  outOfTime: () => boolean,
): Generator<SweepStep, OutageOutcome | undefined, void> {
  const run = createSimulationRun(ctx.diagram, outageSimulation(plan, node));
  const read = reader(ctx, run);
  const scale = run.state().scale ?? 1;
  const times = moments(plan);
  const end = times.at(-1)!;
  const { startMs } = plan;
  const backMs = startMs + OUTAGE_MS;
  const normal = (time: number) => base.at.get(time)!;
  // A normal outage-length of traffic: what arrived in those 10 s, or the average since, when the path is a slow one.
  const since = normal(end).arrived - normal(startMs).arrived;
  const usual = Math.max(
    normal(backMs).arrived - normal(startMs).arrived,
    (since * OUTAGE_MS) / Math.max(OUTAGE_MS, end - startMs),
  );
  const heldUp = (time: number, waiting: number) => {
    const usually = normal(time).waiting;
    const extra = waiting - usually;
    return extra > Math.max((usual * SMALL_SHARE) / 100, chance(usually)) ? extra : 0;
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
        const usually = normal(now).trouble.get(metric.node)?.[metric.field as Trouble];
        return usually === undefined ? value : Math.max(0, value - usually - chance(usually));
      },
      lostTotal: () => Math.max(0, run.engine.lostTotal() - normal(now).lost),
    },
    (n) => n,
  );

  let last: Reading = { arrived: 0, lost: 0, waiting: 0 };
  let lastTime = 0;
  let behindAt = backMs;
  const finished = yield* playThrough(run, times, outOfTime, (time) => {
    now = time;
    if (time === startMs - SIM_TICK_MS) recorder.fault({ kind: "node", node, down: true }, undefined, startMs);
    if (time === backMs - SIM_TICK_MS) recorder.fault({ kind: "node", node, down: false }, undefined, backMs);
    if (time % SAMPLE_MS) return;
    recorder.sample(time, time === end);
    const reading = read();
    if (time > backMs) {
      const usualLoss = normal(time).lost - normal(lastTime).lost;
      const stillLosing = reading.lost - last.lost - usualLoss > chance(usualLoss);
      if (stillLosing || heldUp(time, reading.waiting)) behindAt = time;
    }
    last = reading;
    lastTime = time;
  });
  if (!finished) return undefined;

  const real = (n: number) => Math.round(n * scale);
  const extra = (count: number, usually: number) => (count - usually > chance(usually) ? real(count - usually) : 0);
  const short = normal(end).arrived - last.arrived;
  return {
    node,
    missing: usual > 0 ? Math.round(Math.min(1, Math.max(0, short / usual)) * 100) : 0,
    lost: extra(last.lost, normal(end).lost),
    deadLettered: extra(deadLetters(ctx, run), base.deadLettered),
    waiting: real(heldUp(end, last.waiting)),
    callers: recorder.report()[0]?.callers ?? [],
    // As the drill report: quiet for a second before the end counts as over.
    recoveredMs: end - behindAt >= 2 * SAMPLE_MS ? behindAt - backMs : null,
    failed: run
      .state()
      .expectations.filter((e) => e.status === "fail" && base.passed.has(e.id))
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
    const base = yield* playBaseline(ctx, traffic, outOfTime);
    if (!base) return "tooBig";
    // Sources and clients are where traffic comes from, and monitoring only watches it: neither says what breaks.
    const components = diagram.nodes.filter((n) => {
      const role = ctx.role(n.id);
      return role !== "source" && role !== "none" && !monitoring(n.stencil);
    });
    const busy = (id: string) => base.processed.get(id) ?? 0;
    const candidates = components
      .map((n) => n.id)
      .filter((id) => busy(id) > 0)
      .sort((a, b) => busy(b) - busy(a) || ctx.rank(a) - ctx.rank(b));
    if (!candidates.length) return "traffic";
    const plan: OutagePlan = {
      ...traffic,
      candidates,
      idle: components.map((n) => n.id).filter((id) => !busy(id)),
      baselineLoses: base.at.get(traffic.simulation.durationMs!)!.lost > 0,
    };
    yield { kind: "plan", plan };
    const of = opts.of ?? 1;
    for (const [i, node] of candidates.entries()) {
      if (i % of !== (opts.part ?? 0)) continue;
      const outcome = yield* playOutage(ctx, plan, base, node, outOfTime);
      if (!outcome) return "time";
      yield { kind: "outcome", outcome };
    }
    return "complete";
  } catch (error) {
    if (error instanceof WorkBudgetError) return "tooBig";
    throw error;
  }
}
