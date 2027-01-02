import "../../sim/cache/cacheRuntime";
import "../../sim/scalingRuntime";
import { arrivalsOf, type Arrivals } from "../../checks/arrivals";
import { buildContext, isBroker, type CheckContext } from "../../checks/context";
import { SAMPLE_MS, SOME, watch, type Account } from "../../checks/outageDamage";
import { runSeed } from "../../checks/runSeed";
import type { DiagramFile, Expectation, MetricField, Simulation, TrafficShape } from "../../model/types";
import { SOURCE_VOLUME_CAP, WorkBudgetError } from "../../sim/engine";
import { startWork } from "../../sim/headless";
import { sentBy, trafficWindow } from "../../sim/simulation";
import { STEP } from "../../sim/timing";
import type { ExpectationStatus, SimulationRun } from "../../sim/types";
import { resolveMultiplier } from "../../sim/units";
import { FREE_PLAY, RUN_LIMITS, RUNS, SIDES, type Side, type Versions } from "./plan";
import { monthlyUse, type MonthlyUse } from "./use";

// Plays two versions with the same traffic (./plan.ts) and counts what became of it, in the worker of What breaks first?
// (src/checks/outageWorker.ts), with its own account of a run (src/checks/outageDamage.ts). Nothing is judged here
// (./judge.ts). Pure and deterministic: the clock only decides whether it finishes.

/** As many messages as a run may have, with their copies, for a dot to be one of them. */
const SINGLE = 20_000;
/**
 * What the runs aim for beyond that. Every other run has half the dots, so what only the size of a dot decides shows as a
 * disagreement.
 */
const AIM = [SINGLE, SINGLE / 2];
/** Free play with more messages is played for a shorter time, but for no less than this. */
const LEAST_FREE_PLAY_MS = 10_000;
/** The most messages one run may make, loops and retries included. */
const WORK = 200_000;
/** Finished per second needs at least so much time with traffic. */
const LEAST_WINDOW_MS = 1000;

/** One source's response times, as the engine's recorder has them. */
export interface Answers {
  node: string;
  p50: number;
  p95: number;
  samples: number;
  /** All it sent got through and was done by the end, without a fallback. */
  whole: boolean;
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
  /** What each message was and when it was sent, as one number: the same in both versions, or nothing is compared. */
  stream: number;
  /** What became of every message is known. Else the next three, `ends` and `finished` say nothing. */
  certain: boolean;
  /** Something was lost, turned away, set aside, or failed on the way, be it made up for. */
  harmed: boolean;
  /** Something was still somewhere at the end. */
  left: boolean;
  /** Every message is in one of these: lost in part, turned away or set aside; or else still somewhere at the end, */
  short: number;
  open: number;
  /** or else arrived, and where those ended. */
  arrived: number;
  ends: string[];
  /** Arrived while messages were being sent. None unless they were sent without a break. */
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
  | { end: "complete"; pairs: Pair[]; use?: MonthlyUse | "unsteady" }
  | { end: "time" }
  /** This version makes more messages than fit. */
  | { end: "tooBig"; side: Side };

/** When the traffic is over, and whatever else the timeline does. */
function trafficEnd({ traffic, timeline = [] }: Simulation): number {
  return Math.max(
    0,
    ...traffic.map((p) => trafficWindow(p.shape).endMs),
    ...timeline.map(({ atMs, action }) => atMs + (action.do === "inject" ? (action.spreadMs ?? 0) : 0)),
  );
}

/** How many messages a simulation makes in the version where it makes more, with their copies and without. */
function sizeOf({ older, newer }: Versions, simulation: Simulation) {
  const once = { ...simulation, scale: 1 };
  const work = Math.max(startWork(older, once), startWork(newer, once));
  const messages =
    resolveMultiplier(simulation.multipliers?.traffic) *
    (simulation.traffic.reduce((sum, { shape }) => sum + sentBy(shape, Infinity), 0) +
      (simulation.timeline ?? []).reduce(
        (sum, { action }) => sum + (action.do === "inject" ? Math.max(0, action.count) : 0),
        0,
      ));
  return { work, messages };
}

/** Free play has no length that anybody chose: rather a shorter time than more messages to a dot. */
export function inSingles(versions: Versions, simulation: Simulation): Simulation {
  if (simulation.id !== FREE_PLAY) return simulation;
  const { work, messages } = sizeOf(versions, simulation);
  const part = Math.min(1, SINGLE / work, SOURCE_VOLUME_CAP / messages);
  const durationMs = Math.max(LEAST_FREE_PLAY_MS, Math.floor((RUN_LIMITS.freePlayMs * part) / 1000) * 1000);
  return { ...simulation, traffic: simulation.traffic.map((p) => ({ ...p, shape: { ...p.shape, durationMs } })) };
}

/** The simulation one pair of runs plays: the same seed and scale for both versions. */
export function simulationFor(versions: Versions, simulation: Simulation, run: number): Simulation {
  const { work, messages } = sizeOf(versions, simulation);
  return {
    ...simulation,
    seed: runSeed(simulation, run),
    scale: Math.max(1, messages / SOURCE_VOLUME_CAP, work > SINGLE ? work / AIM[run % AIM.length] : 1),
  };
}

/** From when to when messages are sent, when that is without a break. Neither notes nor idle time count. */
export function sendingWindow({ traffic, timeline = [] }: Simulation): { startMs: number; endMs: number } | undefined {
  const sends = ({ shape }: { shape: TrafficShape }) =>
    shape.kind === "constant"
      ? shape.ratePerSec > 0
      : shape.kind === "spike"
        ? shape.baseRate > 0
        : shape.kind === "ramp" &&
          shape.stages.every(
            (stage, i) => stage.targetRate > 0 || (i ? shape.stages[i - 1].targetRate : shape.startRate),
          );
  if (!traffic.length || !traffic.every(sends) || timeline.some(({ action }) => action.do === "inject"))
    return undefined;
  const [first, ...rest] = traffic.map(({ shape }) => trafficWindow(shape)).sort((a, b) => a.startMs - b.startMs);
  let { endMs } = first;
  for (const next of rest) {
    if (next.startMs > endMs) return undefined;
    endMs = Math.max(endMs, next.endMs);
  }
  return { startMs: first.startMs, endMs };
}

/** What became of each message: exactly one of three, or undefined where nothing tells. What waits where nobody reads hasn't arrived, and never will. */
function outcomesOf({ messages, arrived, lost, refused, setAside, left }: Account) {
  return messages.map((_, i): "short" | "open" | "arrived" | undefined => {
    if (refused.has(i) || setAside.has(i) || lost[i]?.some(({ dots }) => dots > SOME)) return "short";
    if (left[i]) return "open";
    return arrived[i]?.some(({ dots }) => dots > SOME) ? "arrived" : undefined;
  });
}

/**
 * Whether messages kept to the ways on which it's known where traffic ends. Not when they went to monitoring, or to a
 * dead-letter queue that something reads. In a queue that nothing reads they just stay.
 */
const keptToWays = (ctx: CheckContext, { taken }: Account, ends: Arrivals): boolean =>
  ctx.topology.edges.every(
    ({ id, to, dlq }) =>
      !taken.has(id) ||
      (!dlq && ends.counts(to)) ||
      (isBroker(ctx, to) && !ctx.topology.edges.some((e) => e.from === to)),
  );

/** The same messages in the same order and at the same time give the same number (FNV-1a). */
function streamOf(messages: Account["messages"]): number {
  let hash = 0x811c9dc5;
  for (const { kind, bornAt } of messages) {
    const text = `${bornAt} ${kind}\n`;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return hash >>> 0;
}

const COUNTS: readonly MetricField[] = ["processed", "backlog", "inFlight", "failed", "dropped", "rejected"];
const CALLS: readonly MetricField[] = ["timedOut", "retried", "shortCircuited"];
const BROKER: readonly MetricField[] = ["lag", "deadLettered"];
/**
 * Whether what an expectation asks for is there at this moment: the thing itself, and something that it did. Without,
 * the engine reads 0, which meets "under 300 ms". What can't be told apart here isn't compared.
 */
function hasData(ctx: CheckContext, run: SimulationRun, { metric, when = "end" }: Expectation): boolean {
  if (!("node" in metric)) return true;
  const { node, field, group } = metric;
  const read = (of: MetricField) => run.engine.measure({ node, field: of }) ?? 0;
  // Before the first answer it reads 0, so only what is asked at one moment can be told.
  if (field === "p50" || field === "p95") return (when === "end" || when === "at") && read(field) > 0;
  if (CALLS.includes(field) ? !ctx.requests(node).length : BROKER.includes(field) && !isBroker(ctx, node)) return false;
  if (![...COUNTS, ...CALLS, ...BROKER].includes(field)) return false;
  if (group !== undefined && !ctx.topology.groups.get(node)?.some(({ name }) => name === group)) return false;
  return COUNTS.some((of) => read(of) > 0);
}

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
  const ends = arrivalsOf(ctx, simulation);
  const watched = watch(ctx, ends, simulation, undefined, [], {
    lastMs,
    messageBudget: { remaining: WORK },
  });
  const { run } = watched;
  const expected = simulation.expectations ?? [];
  const known: boolean[] = [];
  let at = 0;
  while (at < lastMs && !run.state().done) {
    if (outOfTime()) return undefined;
    for (const until = Math.min(lastMs, at + SAMPLE_MS); at < until && !run.state().done;) {
      run.step(STEP);
      watched.read((at += STEP));
      expected.forEach((e, i) => {
        if (e.when === "at" && known[i] === undefined && at >= (e.atMs ?? 0)) known[i] = hasData(ctx, run, e);
      });
    }
    yield { kind: "slice" };
  }
  const account = watched.account();
  const { messages, done, waiting, totals, split } = account;
  const outcomes = outcomesOf(account);
  const counts = { short: 0, open: 0, arrived: 0, finished: 0 };
  const sending = sendingWindow(simulation);
  const windowMs = sending && Math.min(sending.endMs, lastMs) - sending.startMs;
  const ended = new Set<string>();
  /** Sources with a message that didn't get through, or not by the end. */
  const trouble = new Set<string>();
  outcomes.forEach((outcome, i) => {
    if (outcome) counts[outcome]++;
    for (const { node } of account.arrived[i] ?? []) ended.add(node);
    if (outcome !== "arrived" || split.has(i)) trouble.add((JSON.parse(messages[i].kind) as string[])[0]);
    else if (sending && done[i]! <= sending.endMs) counts.finished++;
  });
  const { nodes } = run.engine.snapshot();
  const state = run.state();
  const into = (id: string) => ctx.topology.edges.filter((e) => e.to === id);
  let backlog: Played["backlog"] = { dots: 0 };
  for (const [node, all] of waiting) {
    // What was set aside isn't waiting for anything.
    if (isBroker(ctx, node) && !ctx.routes(node).length && into(node).length && into(node).every((e) => e.dlq))
      continue;
    const dots = all.reduce((most, now) => Math.max(most, now), 0);
    if (dots > backlog.dots) backlog = { dots, node };
  }
  const sum = (of: (total: { deadLettered: number; fallback: number }) => number) =>
    [...totals.values()].reduce((all, total) => all + of(total), 0);
  const standIns = sum((total) => total.fallback);
  return {
    scale: state.scale ?? 1,
    playedMs: state.time,
    cut: !state.done,
    sent: messages.length,
    stream: streamOf(messages),
    // A part of a dot has a fate of its own, and what a deny rule stops has neither arrived nor got lost.
    certain:
      !split.size &&
      outcomes.every(Boolean) &&
      keptToWays(ctx, account, ends) &&
      Object.values(nodes).every((n) => !n.blocked),
    left: account.left.some(Boolean),
    harmed:
      split.size + account.losses.length + account.refused.size + account.setAside.size > 0 ||
      [...account.harm.values()].some((moments) => moments.length > 0),
    short: counts.short,
    open: counts.open,
    arrived: counts.arrived,
    ends: [...ended].sort(),
    ...(windowMs !== undefined && windowMs >= LEAST_WINDOW_MS && { finished: { dots: counts.finished, windowMs } }),
    backlog,
    deadLettered: sum((total) => total.deadLettered),
    standIns,
    answers: diagram.nodes.flatMap(({ id }) => {
      const latency = ctx.role(id) === "source" ? nodes[id]?.latency : undefined;
      if (!latency?.samples) return [];
      const { p50, p95, samples, sinceFault } = latency;
      return [
        {
          node: id,
          p50,
          p95,
          samples,
          whole: !standIns && !trouble.has(id),
          ...(sinceFault && { sinceMs: sinceFault.atMs }),
        },
      ];
    }),
    expectations: expected.map((e, i) => {
      const { status } = state.expectations[i];
      // Not due, or the run was stopped before its end: the engine calls the first a failure.
      if (e.when === "at" ? known[i] === undefined : !state.done && status === "pending") return "pending";
      return (e.when === "at" ? known[i] : hasData(ctx, run, e)) ? status : "unmeasured";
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
  const fitted = inSingles(versions, simulation);
  for (let run = 0; run < RUNS; run++) {
    const same = simulationFor(versions, fitted, run);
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
