import type { Simulation } from "../../model/types";
import { faultTarget, type DeployFault } from "../../model/faults";
import { deployStrategies, type DeployStrategy } from "../../model/deploy";
import type { DeployOutcome, DrillWindow } from "../../sim/drillReport";
import { advanceHeadless, createHeadlessRun, startWork, type VerificationContext } from "../../sim/headless";
import { estimateTotalMs } from "../../sim/simulation";
import { drillsByHand, MESSAGES, START_WORK } from "./handDrills";
import { AFTER_MS, playInSlices, replayByHand, starts } from "./handRun";

/** Longest the page goes without answering: a slice of one replay. */
const SLICE_MS = 12;
/** What the controller calls a run of Free play. */
const FREE_PLAY = "free-play";
/** Free play has no end: how much longer than the deployment that was seen the others may take. */
const LONGER_MS = 60_000;

/** Another way for the same version to go out. */
export interface Way {
  strategy: DeployStrategy;
  /** A canary with its usual one step, beside one that grows in several. */
  oneStep?: true;
}

export interface StrategyRow extends Way, Pick<DeployOutcome, "cause" | "unjudged"> {
  /** Requests the new version handled, and requests the component failed while it lasted, in real units. */
  met: number;
  failed: number;
  /** Requests whose caller stopped waiting for the component: a slow version fails none itself. */
  gaveUp: number;
  /** From the start of the deployment until the old version had everything again. */
  undoneMs?: number;
}

export interface Comparison {
  rows: StrategyRow[];
  /** For a deployment made by hand: how long each was played, from its start. */
  forMs?: number;
}

const otherWay = (fault: DeployFault, { strategy, oneStep }: Way): DeployFault => {
  const { steps, ...rest } = fault;
  return { ...rest, strategy, ...(strategy === "canary" && !oneStep && steps && { steps }) };
};
const waysOf = (stencil: string, { steps }: DeployFault): Way[] =>
  deployStrategies(stencil).flatMap((strategy): Way[] =>
    strategy === "canary" && steps ? [{ strategy }, { strategy, oneStep: true }] : [{ strategy }],
  );
const rowOf = (way: Way, { deploy, startMs }: DrillWindow): StrategyRow => ({
  ...way,
  met: deploy?.served ?? 0,
  failed: deploy?.failedAll ?? 0,
  gaveUp: Math.max(0, ...(deploy?.elsewhere ?? []).map((e) => e.gaveUp ?? 0)),
  ...(deploy?.cause && { cause: deploy.cause }),
  ...(deploy?.unjudged && { unjudged: deploy.unjudged }),
  ...(deploy?.undoneMs !== undefined && { undoneMs: deploy.undoneMs - startMs }),
});

/** `simulation` with the deployment that starts at `startMs` going out another way. Undefined when it has none there. */
export function withStrategy(
  simulation: Simulation,
  { fault, startMs }: Pick<DrillWindow, "fault" | "startMs">,
  way: Way,
): Simulation | undefined {
  if (fault.kind !== "deploy") return;
  const index = (simulation.timeline ?? []).findIndex(
    ({ atMs, action }) =>
      action.do === "fault" &&
      action.fault.kind === "deploy" &&
      action.fault.strategy !== "undo" &&
      action.fault.node === fault.node &&
      // A step applies at the first tick at or after its time.
      startMs - atMs >= 0 &&
      startMs - atMs < 100,
  );
  if (index < 0) return;
  return {
    ...simulation,
    timeline: simulation.timeline!.map((step, i) =>
      i === index && step.action.do === "fault"
        ? { ...step, action: { ...step.action, fault: otherWay(step.action.fault as DeployFault, way) } }
        : step,
    ),
  };
}

/**
 * Plays the run again with each strategy its component can use: same seed, same traffic, and whatever was changed
 * while it ran. In short slices, so the page keeps answering. Undefined when it is too big for that, or was stopped.
 */
export async function compareStrategies(
  context: VerificationContext,
  window: Pick<DrillWindow, "fault" | "startMs"> & Partial<Pick<DrillWindow, "endMs" | "deploy">>,
  stopped: () => boolean,
): Promise<Comparison | undefined> {
  const { diagram, simulation } = context.origin;
  if (window.fault.kind !== "deploy") return;
  const { node } = window.fault;
  const stencil = diagram.nodes.find((n) => n.id === node)?.stencil;
  if (!stencil || startWork(diagram, simulation) > START_WORK) return;
  const budget = { remaining: MESSAGES };
  const { fault } = window;
  const ways = waysOf(stencil, fault);
  const start = context.controls
    .filter((c) => c.time === window.startMs && starts(c) && c.op.kind === "fault" && faultTarget(c.op.fault) === node)
    .at(-1);
  if (start && simulation.id !== FREE_PLAY) {
    // By hand in a saved simulation: it has an end, and its timeline goes on as it did.
    const rows: StrategyRow[] = [];
    for (const way of ways) {
      const op = { kind: "fault" as const, fault: otherWay(fault, way) };
      const controls = context.controls.map((c) => (c === start ? { ...c, op } : c));
      const windows = await drillsByHand({ ...context, controls }, stopped, budget);
      const played = windows
        ?.filter((w) => w.deploy && w.startMs === window.startMs && faultTarget(w.fault) === node)
        .at(-1);
      if (!played) return;
      rows.push(rowOf(way, played));
    }
    return { rows };
  }
  if (start) {
    const { startMs, endMs = startMs, deploy } = window;
    const seenMs = Math.max(endMs, deploy?.outMs ?? 0, deploy?.undoneMs ?? 0, context.controls.at(-1)?.time ?? 0);
    return compareByHand(context, { fault, startMs }, seenMs, ways, budget, stopped);
  }
  const horizon = estimateTotalMs(simulation);
  const rows: StrategyRow[] = [];
  try {
    for (const way of ways) {
      const sim = withStrategy(simulation, window, way);
      if (!sim) return;
      const run = createHeadlessRun(diagram, sim, budget, context);
      while (!run.state().done && run.state().time < horizon) {
        const until = performance.now() + SLICE_MS;
        while (performance.now() < until && !run.state().done && run.state().time < horizon)
          advanceHeadless(run, Math.min(horizon, run.state().time + 250));
        await new Promise((resolve) => setTimeout(resolve));
        if (stopped()) return;
      }
      const played = run.state().drills?.find((w) => w.fault.kind === "deploy" && w.startMs === window.startMs);
      if (!played) return;
      rows.push(rowOf(way, played));
    }
  } catch {
    // Over the budget: no comparison is better than half of one.
    return;
  }
  return { rows };
}

/**
 * The same for a deployment made by hand. Free play goes on, so nothing says when the others are over: all of them are
 * played side by side until the last one has ended, and read at the same moment.
 */
async function compareByHand(
  context: VerificationContext,
  at: { fault: DeployFault; startMs: number },
  /** Until when the run was seen: its deployment had ended, and the last thing was done to it. */
  seenMs: number,
  ways: readonly Way[],
  budget: { remaining: number },
  stopped: () => boolean,
): Promise<Comparison | undefined> {
  try {
    const replays = ways.map((way) => replayByHand(context, at, budget, otherWay(at.fault, way)));
    let until = at.startMs;
    for (;;) {
      until += 500;
      for (const replay of replays) if (!(await playInSlices(replay, until, stopped))) return;
      const over = replays.every((r) => (r.endedAt() ?? Infinity) + AFTER_MS <= until);
      if ((over && until >= seenMs) || until >= seenMs + LONGER_MS) break;
    }
    const windows = replays.map((replay) => replay.report()!);
    return { rows: windows.map((window, i) => rowOf(ways[i], window)), forMs: until - at.startMs };
  } catch {
    return;
  }
}
