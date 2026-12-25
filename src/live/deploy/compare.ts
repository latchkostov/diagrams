import type { Simulation } from "../../model/types";
import type { DeployFault } from "../../model/faults";
import { deployStrategies, type DeployStrategy } from "../../model/deploy";
import type { DrillWindow } from "../../sim/drillReport";
import { advanceHeadless, createHeadlessRun, startWork, type VerificationContext } from "../../sim/headless";
import { estimateTotalMs } from "../../sim/simulation";

/** Messages all the replays together may play, and what one run may start. */
const MESSAGES = 1_000_000;
const START_WORK = 250_000;
/** Longest the page goes without answering: a slice of one replay. */
const SLICE_MS = 12;

export interface StrategyRow {
  strategy: DeployStrategy;
  /** Requests the new version handled, and requests the component failed while it lasted, in real units. */
  met: number;
  failed: number;
  /** From the start of the deployment until the old version had everything again. */
  undoneMs?: number;
}

/** `simulation` with the deployment that starts at `startMs` going out another way. Undefined when it has none there. */
export function withStrategy(
  simulation: Simulation,
  { fault, startMs }: Pick<DrillWindow, "fault" | "startMs">,
  strategy: DeployStrategy,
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
        ? { ...step, action: { ...step.action, fault: { ...(step.action.fault as DeployFault), strategy } } }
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
  window: Pick<DrillWindow, "fault" | "startMs">,
  stopped: () => boolean,
): Promise<StrategyRow[] | undefined> {
  const { diagram, simulation } = context.origin;
  if (window.fault.kind !== "deploy") return;
  const { node } = window.fault;
  const stencil = diagram.nodes.find((n) => n.id === node)?.stencil;
  if (!stencil || startWork(diagram, simulation) > START_WORK) return;
  const budget = { remaining: MESSAGES };
  const horizon = estimateTotalMs(simulation);
  const rows: StrategyRow[] = [];
  try {
    for (const strategy of deployStrategies(stencil)) {
      const sim = withStrategy(simulation, window, strategy);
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
      rows.push({
        strategy,
        met: played.deploy?.served ?? 0,
        failed: played.deploy?.failedAll ?? 0,
        ...(played.deploy?.undoneMs !== undefined && { undoneMs: played.deploy.undoneMs - played.startMs }),
      });
    }
  } catch {
    // Over the budget: no comparison is better than half of one.
    return;
  }
  return rows;
}
