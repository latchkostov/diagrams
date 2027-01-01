// Nothing else loads what plays caches, scaling and deployments in this worker.
import "../sim/cache/cacheRuntime";
import { CallPaths, type PathReport } from "../sim/callPath";
import { playedDiagram } from "../sim/playedDiagram";
import { advanceHeadless, createHeadlessRun, startWork, type VerificationContext } from "../sim/headless";

// Plays a finished run again, on the same seed and with everything done by hand, and follows the calls whose time is
// near a budget's percentile (src/sim/callPath.ts). Only its worker imports this: the engine Live downloads can't
// follow calls. docs/SIMULATIONS.md, "Latency budgets".

export interface FollowedBudget {
  node: string;
  field: "p50" | "p95";
  /** What the run on screen measured. */
  ms: number;
}

export interface FollowRequest {
  context: VerificationContext;
  /** When the run on screen ended, simulated. */
  untilMs: number;
  budgets: FollowedBudget[];
}

export const FOLLOW_LIMITS = {
  /** Messages a run may start for it to be played again. */
  startWork: 3_000_000,
  messages: 10_000_000,
} as const;

/** One report per budget; undefined where the second run didn't measure the same percentile, or nothing ended there. */
export function followCalls({ context, untilMs, budgets }: FollowRequest): (PathReport | undefined)[] {
  const { simulation } = context.origin;
  const diagram = playedDiagram(context);
  if (startWork(diagram, simulation) > FOLLOW_LIMITS.startWork) return budgets.map(() => undefined);
  const paths = new CallPaths(budgets);
  const run = createHeadlessRun(diagram, simulation, { remaining: FOLLOW_LIMITS.messages }, context, paths);
  advanceHeadless(run, untilMs);
  // Numbers from any other run would explain something nobody has seen.
  return budgets.map((budget) =>
    run.engine.measure({ node: budget.node, field: budget.field }) === budget.ms ? paths.report(budget) : undefined,
  );
}
