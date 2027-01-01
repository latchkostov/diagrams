import { sweepOutages } from "../checks/outageSweep";
import type { OutagePlan, OutageTarget } from "../checks/outagePlan";
import type { Replay } from "../checks/outageReplay";
import type { DiagramFile } from "../model/types";
import type { DrillSource } from "../report/drillSheet";

// For tests: one outage and its moments worked out in place, by the same sweep the drill sheet's worker runs.

export function replayOf(diagram: DiagramFile, only: OutageTarget, simulation?: string): Replay {
  let plan: OutagePlan | undefined;
  for (const step of sweepOutages(diagram, { simulation, only, moments: true })) {
    if (step.kind === "plan") plan = step.plan;
    if (step.kind === "outcome") return { plan: plan!, outcome: step.outcome, moments: step.moments! };
  }
  throw new Error(`Nothing reaches ${only.id}`);
}

export const drillSource = (
  diagram: DiagramFile,
  only: OutageTarget,
  { traffic = null, ...over }: Partial<DrillSource> = {},
): DrillSource => ({
  diagram,
  traffic,
  changed: false,
  now: new Date(2027, 0, 1, 9, 0),
  build: "abc1234",
  ...replayOf(diagram, only, traffic ?? undefined),
  ...over,
});
