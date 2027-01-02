import "../../sim/cache/cacheRuntime";
import "../../sim/scalingRuntime";
import { createLuck, type Sent } from "../../checks/commonLuck";
import { buildContext, isBroker, type CheckContext } from "../../checks/context";
import { runSeed, seedOf } from "../../checks/runSeed";
import type { DiagramFile, Expectation, MetricField, Simulation, TrafficShape } from "../../model/types";
import { SOURCE_VOLUME_CAP, WorkBudgetError } from "../../sim/engine";
import { startWork } from "../../sim/headless";
import { createSimulationRun, sentBy, trafficWindow } from "../../sim/simulation";
import { STEP } from "../../sim/timing";
import type { ExpectationStatus, SimSnapshot, SimulationRun } from "../../sim/types";
import { resolveMultiplier } from "../../sim/units";
import { FREE_PLAY, RUN_LIMITS, RUNS, SIDES, type Side, type Versions } from "./plan";
import { monthlyUse, type MonthlyUse } from "./use";

// Plays two versions with the same traffic (./plan.ts) and reads what the engine counted, in the worker of What breaks
// first? (src/checks/outageWorker.ts), with the same luck for both (src/checks/commonLuck.ts). Every number is a counter
// that Live shows, never an account of our own of what became of a message. Nothing is judged here (./judge.ts). Pure and
// deterministic: the clock only decides whether it finishes.

/** How often it's seen whether the time is up, simulated. */
const SLICE_MS = 500;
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
const MOST = 200_000;
/** Succeeded per second needs at least so much time with traffic. */
const LEAST_WINDOW_MS = 1000;
/** Anything less is how counters round. */
const SOME = 1e-6;

/** What a source that waits for answers got, by its own counters. All in dots. */
export interface Requests {
  node: string;
  sent: number;
  /** In the end, after other tries and with fallbacks: when it was `processed` there, and when it `failed`. */
  succeeded: number;
  failed: number;
  /** Neither, by the end. */
  waiting: number;
  /** Of those that succeeded: as much as a fallback answered. */
  fallback: number;
  /** For how long it sent, if that was without a break. */
  sendingMs?: number;
  /** The engine's recorder has these of every request that ended. Counted from a fault on: `sinceMs`. */
  p50: number;
  p95: number;
  samples: number;
  sinceMs?: number;
}
/** What a component where messages end did with them. One can be in several: every delivery counts. */
export const WORK = ["processed", "failed", "rejected", "blocked", "dropped"] as const;
export type Work = Readonly<Record<(typeof WORK)[number], number>>;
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
  /** From the first message to the last, if they were sent without a break. */
  sendingMs?: number;
  /** By source: what it asked for. None for one that doesn't wait for an answer to everything it sends, */
  requests: Requests[];
  /** and those of them that wait for some. */
  partly: string[];
  /** A dot stood for several messages, and a part of one failed while the rest went on: its source counts all of it as one. */
  split: boolean;
  /** By component where messages end. */
  work: Readonly<Record<string, Work>>;
  /** The most that waited in one place, */
  backlog: { dots: number; node?: string };
  /** and how much got to each component, by its connections. */
  given: Readonly<Record<string, number>>;
  /** Something failed, was turned away, blocked or dropped somewhere, or answered by a fallback. */
  harmed: boolean;
  /** Something was still somewhere at the end. */
  left: boolean;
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

/** The same messages in the same order and at the same time give the same number (FNV-1a). */
function streamOf(messages: readonly Pick<Sent, "kind" | "bornAt">[]): number {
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

type Nodes = SimSnapshot["nodes"];
type Edges = SimSnapshot["edges"];
const total = (numbers: Iterable<number>) => [...numbers].reduce((sum, n) => sum + n, 0);

/** What each source got that waits for an answer to everything it sends, and which wait for some. */
function requestsOf(
  ctx: CheckContext,
  simulation: Simulation,
  nodes: Nodes,
  sentBySource: ReadonlyMap<string, number>,
  lastMs: number,
) {
  const requests: Requests[] = [];
  const partly: string[] = [];
  for (const { id } of ctx.diagram.nodes) {
    const sent = sentBySource.get(id);
    if (ctx.role(id) !== "source" || !sent || !ctx.requests(id).length) continue;
    const { processed, failed, dropped, degraded = 0, latency } = nodes[id];
    // Only a request that waits for an answer is timed. Times are counted afresh from a fault on.
    const samples = latency?.samples ?? 0;
    const always = ctx.requests(id).some((e) => (e.share ?? 1) >= 1 && !e.filter && !e.deny);
    const ended = processed + failed;
    if (ctx.incoming(id).length || samples < (always ? Math.min(ended, SOME) : ended - SOME)) {
      partly.push(id);
      continue;
    }
    const own = simulation.traffic.filter((p) => p.node === id);
    const timeline = simulation.timeline?.filter(({ action }) => action.do === "inject" && action.node === id);
    requests.push({
      node: id,
      sent,
      succeeded: processed,
      failed,
      waiting: Math.max(0, sent - processed - Math.max(failed, dropped)),
      fallback: degraded,
      ...sendingMs({ ...simulation, traffic: own, timeline }, lastMs),
      p50: latency?.p50 ?? 0,
      p95: latency?.p95 ?? 0,
      samples,
      ...(latency?.sinceFault && { sinceMs: latency.sinceFault.atMs }),
    });
  }
  return { requests, partly };
}

/** For how long messages are sent before the end, when that is without a break. */
function sendingMs(simulation: Simulation, lastMs: number): { sendingMs?: number } {
  const sending = sendingWindow(simulation);
  const ms = sending ? Math.min(sending.endMs, lastMs) - sending.startMs : 0;
  return ms >= LEAST_WINDOW_MS ? { sendingMs: ms } : {};
}

/** Where messages end: in a store, and in a component that sends nothing on. */
const isEnd = (ctx: CheckContext, id: string) =>
  ctx.role(id) === "store" ||
  (!["source", "none"].includes(ctx.role(id)) &&
    !isBroker(ctx, id) &&
    !ctx.topology.edges.some((e) => e.from === id && !e.deny));

/** Calls that failed in the end over a component's connections, and that no fallback answered. */
const unanswered = (ctx: CheckContext, edges: Edges, id: string) =>
  total(ctx.requests(id).map((e) => edges[e.id]?.calls?.unanswered ?? 0));

/** Plays one version to its end. Undefined: the clock ran out first. */
function* playOne(
  diagram: DiagramFile,
  simulation: Simulation,
  outOfTime: () => boolean,
): Generator<RunsStep, Played | undefined, void> {
  const ctx = buildContext(diagram);
  const lastMs = Math.min(
    RUN_LIMITS.simulatedMs,
    Math.ceil((simulation.durationMs ?? trafficEnd(simulation) + RUN_LIMITS.drainMs) / STEP) * STEP,
  );
  const seed = seedOf(simulation);
  const luck = createLuck(seed);
  const run = createSimulationRun(diagram, simulation, { seed, luck, messageBudget: { remaining: MOST } });
  run.setTraceActions(false);
  const expected = simulation.expectations ?? [];
  const known: boolean[] = [];
  const queues = diagram.nodes.flatMap(({ id }) => {
    const into = ctx.incoming(id);
    // What was set aside isn't waiting for anything.
    const aside = isBroker(ctx, id) && !ctx.routes(id).length && into.length > 0 && into.every((e) => e.dlq);
    return ctx.role(id) === "none" || aside ? [] : [{ node: id, field: "backlog" as const }];
  });
  let backlog: Played["backlog"] = { dots: 0 };
  let at = 0;
  while (at < lastMs && !run.state().done) {
    if (outOfTime()) return undefined;
    for (const until = Math.min(lastMs, at + SLICE_MS); at < until && !run.state().done;) {
      run.step(STEP);
      at += STEP;
      for (const queue of queues) {
        const dots = run.engine.measure(queue) ?? 0;
        if (dots > backlog.dots) backlog = { dots, node: queue.node };
      }
      expected.forEach((e, i) => {
        if (e.when === "at" && known[i] === undefined && at >= (e.atMs ?? 0)) known[i] = hasData(ctx, run, e);
      });
    }
    yield { kind: "slice" };
  }
  const { nodes, edges, inSystem } = run.engine.snapshot();
  const state = run.state();
  const scale = state.scale ?? 1;
  const sentBySource = new Map<string, number>();
  for (const { kind } of luck.messages) {
    const [node] = JSON.parse(kind) as [string];
    sentBySource.set(node, (sentBySource.get(node) ?? 0) + 1);
  }
  const did = ({ processed, failed, rejected = 0, blocked = 0, dropped }: Nodes[string]): Work => ({
    processed,
    failed,
    rejected,
    blocked,
    dropped,
  });
  const ids = diagram.nodes.flatMap(({ id }) => (nodes[id] && ctx.role(id) !== "none" ? [id] : []));
  return {
    scale,
    playedMs: state.time,
    cut: !state.done,
    sent: luck.messages.length,
    stream: streamOf(luck.messages),
    ...sendingMs(simulation, lastMs),
    ...requestsOf(ctx, simulation, nodes, sentBySource, lastMs),
    split: scale > 1 && ids.some((id) => unanswered(ctx, edges, id) > nodes[id].failed + SOME),
    work: Object.fromEntries(ids.filter((id) => isEnd(ctx, id)).map((id) => [id, did(nodes[id])])),
    backlog,
    given: Object.fromEntries(ids.map((id) => [id, total(ctx.incoming(id).map((e) => edges[e.id]?.delivered ?? 0))])),
    harmed:
      ids.some((id) => {
        const { processed: _, ...harm } = did(nodes[id]);
        return total(Object.values(harm)) + nodes[id].deadLettered + (nodes[id].degraded ?? 0) > SOME;
      }) || Object.values(edges).some(({ calls }) => (calls?.failed ?? 0) > SOME),
    left: inSystem > 0,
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
