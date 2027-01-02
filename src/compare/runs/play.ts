import "../../sim/cache/cacheRuntime";
import "../../sim/scalingRuntime";
import { arrivalsOf } from "../../checks/arrivals";
import { buildContext } from "../../checks/context";
import { SAMPLE_MS, watch } from "../../checks/outageDamage";
import { keepsWaiting } from "../../checks/outageTrouble";
import { runSeed } from "../../checks/runSeed";
import type { DiagramFile, Expectation, Simulation } from "../../model/types";
import { SOURCE_VOLUME_CAP, WorkBudgetError } from "../../sim/engine";
import { startWork } from "../../sim/headless";
import { sentBy, trafficWindow } from "../../sim/simulation";
import { STEP } from "../../sim/timing";
import type { ExpectationStatus } from "../../sim/types";
import { resolveMultiplier } from "../../sim/units";
import { RUN_LIMITS, RUNS, SIDES, type Side, type Versions } from "./plan";
import { monthlyUse, type MonthlyUse } from "./use";

// Plays two versions with the same traffic (./plan.ts) and counts what became of it, in the worker of What breaks first?
// (src/checks/outageWorker.ts), with its own account of a run (src/checks/outageDamage.ts). Nothing is judged here
// (./judge.ts). Pure and deterministic: the clock only decides whether it finishes.

/** What the two runs of a version aim for, in messages with their copies: a dot is one message up to there. */
const AIM = [30_000, 90_000];
/** The most messages one run may make, loops and retries included. */
const WORK = 400_000;
/** Finished per second needs at least so much time with traffic. */
const LEAST_WINDOW_MS = 1000;

/** One source's response times, as the engine's recorder has them. */
export interface Answers {
  node: string;
  p50: number;
  p95: number;
  samples: number;
  /** Counted from a fault on, and not from the start. */
  sinceMs?: number;
}
export type Met = ExpectationStatus | "unmeasured";

/** What one run of one version did with its messages. In dots, each `scale` messages. */
export interface Played {
  scale: number;
  playedMs: number;
  /** It was stopped before the simulation was over. */
  cut: boolean;
  sent: number;
  /** Lost in part, or ended without getting anywhere. */
  short: number;
  /** Not finished at the end. */
  open: number;
  /** Per second of traffic; none when all of it is sent at once. */
  finished?: { dots: number; windowMs: number };
  /** The most that waited in one place. */
  backlog: { dots: number; node?: string };
  deadLettered: number;
  standIns: number;
  /** By source that waits for answers. */
  answers: Answers[];
  /** In the simulation's order. */
  expectations: Met[];
}
export type Pair = Readonly<Record<Side, Played>>;

export type RunsStep = { kind: "playing"; done: number; total: number } | { kind: "slice" };
export type RunsEnd =
  | { end: "complete"; pairs: Pair[]; use?: MonthlyUse }
  | { end: "time" }
  /** This version makes more messages than fit. */
  | { end: "tooBig"; side: Side };

/** When the traffic is over, batches on the timeline included. */
function trafficEnd({ traffic, timeline = [] }: Simulation): number {
  return Math.max(
    0,
    ...traffic.map((p) => trafficWindow(p.shape).endMs),
    ...timeline.map(({ atMs, action }) => atMs + (action.do === "inject" ? (action.spreadMs ?? 0) : 0)),
  );
}

/** The simulation one pair of runs plays: the same seed and scale for both versions. */
export function simulationFor({ older, newer }: Versions, simulation: Simulation, run: number): Simulation {
  const once = { ...simulation, scale: 1 };
  const work = Math.max(startWork(older, once), startWork(newer, once));
  const messages =
    resolveMultiplier(simulation.multipliers?.traffic) *
    (simulation.traffic.reduce((sum, { shape }) => sum + sentBy(shape, Infinity), 0) +
      (simulation.timeline ?? []).reduce(
        (sum, { action }) => sum + (action.do === "inject" ? Math.max(0, action.count) : 0),
        0,
      ));
  return {
    ...simulation,
    seed: runSeed(simulation, run),
    scale: Math.max(1, work / AIM[run], messages / SOURCE_VOLUME_CAP),
  };
}

/** What these measure reads 0 when there was nothing to take it from, which meets "under 300 ms". */
const NEEDS_DATA: readonly string[] = ["p50", "p95", "hitRatio", "originOffload", "amplification"];

/** Plays one version to its end. Undefined: the clock ran out first. */
function* playOne(
  diagram: DiagramFile,
  simulation: Simulation,
  outOfTime: () => boolean,
): Generator<RunsStep, Played | undefined, void> {
  const ctx = buildContext(diagram);
  const trafficMs = trafficEnd(simulation);
  const lastMs = Math.min(
    RUN_LIMITS.simulatedMs,
    Math.ceil((simulation.durationMs ?? trafficMs + RUN_LIMITS.drainMs) / STEP) * STEP,
  );
  const watched = watch(ctx, arrivalsOf(ctx, simulation), simulation, undefined, [], {
    lastMs,
    messageBudget: { remaining: WORK },
  });
  const { run } = watched;
  let at = 0;
  while (at < lastMs && !run.state().done) {
    if (outOfTime()) return undefined;
    for (const until = Math.min(lastMs, at + SAMPLE_MS); at < until && !run.state().done;) {
      run.step(STEP);
      watched.read((at += STEP));
    }
    yield { kind: "slice" };
  }
  const { messages, arrived, lost, done, waiting, totals } = watched.account();
  const windowMs = Math.min(trafficMs, lastMs);
  const counts = { short: 0, open: 0, finished: 0 };
  messages.forEach((_, i) => {
    if (lost[i]?.length || (done[i] !== undefined && !arrived[i]?.length)) counts.short++;
    else if (done[i] === undefined) counts.open++;
    else if (done[i]! <= windowMs) counts.finished++;
  });
  const { nodes } = run.engine.snapshot();
  const state = run.state();
  let backlog: Played["backlog"] = { dots: 0 };
  for (const [node, all] of waiting) {
    if (!keepsWaiting(ctx, node)) continue;
    const dots = all.reduce((most, now) => Math.max(most, now), 0);
    if (dots > backlog.dots) backlog = { dots, node };
  }
  const sum = (of: (total: { deadLettered: number; fallback: number }) => number) =>
    [...totals.values()].reduce((all, total) => all + of(total), 0);
  const unmeasured = ({ metric }: Expectation, value: number) =>
    "node" in metric &&
    NEEDS_DATA.includes(metric.field) &&
    !value &&
    !run.engine.measure({ node: metric.node, field: "processed" });
  return {
    scale: state.scale ?? 1,
    playedMs: state.time,
    cut: !state.done,
    sent: messages.length,
    short: counts.short,
    open: counts.open,
    ...(windowMs >= LEAST_WINDOW_MS && { finished: { dots: counts.finished, windowMs } }),
    backlog,
    deadLettered: sum((total) => total.deadLettered),
    standIns: sum((total) => total.fallback),
    answers: diagram.nodes.flatMap(({ id }) => {
      const latency = ctx.role(id) === "source" ? nodes[id]?.latency : undefined;
      if (!latency?.samples) return [];
      const { p50, p95, samples, sinceFault } = latency;
      return [{ node: id, p50, p95, samples, ...(sinceFault && { sinceMs: sinceFault.atMs }) }];
    }),
    expectations: (simulation.expectations ?? []).map((e, i) => {
      const { status, value } = state.expectations[i];
      return unmeasured(e, value) ? "unmeasured" : status;
    }),
  };
}

export function* playVersions(
  versions: Versions,
  simulation: Simulation,
  { now = () => performance.now(), wallMs = RUN_LIMITS.wallMs }: { now?: () => number; wallMs?: number } = {},
): Generator<RunsStep, RunsEnd, void> {
  const deadline = now() + wallMs;
  const outOfTime = () => now() > deadline;
  const pairs: Pair[] = [];
  for (let run = 0; run < RUNS; run++) {
    const same = simulationFor(versions, simulation, run);
    const pair: Partial<Record<Side, Played>> = {};
    for (const [i, side] of SIDES.entries()) {
      yield { kind: "playing", done: run * SIDES.length + i, total: RUNS * SIDES.length };
      try {
        pair[side] = yield* playOne(versions[side], same, outOfTime);
      } catch (error) {
        if (error instanceof WorkBudgetError) return { end: "tooBig", side };
        throw error;
      }
      if (!pair[side]) return { end: "time" };
    }
    pairs.push(pair as Pair);
  }
  return { end: "complete", pairs, use: monthlyUse(versions, simulation) };
}
