import type { AutoscalingConfig, ComputeResources, ExecutableController } from "../model/autoscaling";
import type { Simulation } from "../model/types";
import type { Fleet, ScalingDecision } from "./autoscaling";
import type { CloudReads } from "./cloudScalers";

// Between the engine and the scaling policies (./scalingRuntime.ts: HPA, KEDA and the cloud adapters), which only a
// diagram that scales needs. The engine is synchronous: whoever starts a run has the policies loaded first, so when
// they arrive never changes what a run does.

export interface ScalingRuntime {
  /** A new fleet's policy state: its polls, alarms and cooldowns. */
  reset(f: Fleet, c: ExecutableController, now: number, node: string, reads: CloudReads): void;
  /** One scheduled evaluation, whichever the controller. */
  evaluate(
    f: Fleet,
    c: ExecutableController,
    r: ComputeResources,
    now: number,
    reads: CloudReads,
    node: string,
    multiplier: number,
    scale: number,
    concurrency: number,
  ): ScalingDecision | undefined;
  onDemand: typeof import("./cloudScalers").onDemand;
  shiftCloud: typeof import("./cloudScalers").shiftCloud;
}
let installed: ScalingRuntime | undefined;
export function installScalingRuntime(runtime: ScalingRuntime | undefined): void {
  installed = runtime;
}
export function requireScalingRuntime(): ScalingRuntime {
  if (!installed) throw new Error("Scaling runtime must be loaded before starting this run");
  return installed;
}

type Props = { autoscaling?: unknown };
interface Nodes {
  nodes: readonly { props?: Props }[];
}
const scales = (props?: Props) => (props?.autoscaling as AutoscalingConfig | undefined)?.mode === "on";
/** A node scales, or one of the simulations turns scaling on. */
function usesScaling(diagram: Nodes, simulations: readonly Simulation[]): boolean {
  return (
    diagram.nodes.some((n) => scales(n.props)) ||
    simulations.some(
      (s) =>
        Object.values(s.setup?.props ?? {}).some(scales) ||
        s.timeline?.some((e) => e.action.do === "props" && scales(e.action.props)),
    )
  );
}
/** What runs of `diagram` wait for: undefined when they need no policies, or those are here. Asking again retries. */
export function scalingDownload(
  diagram: Nodes & { simulations?: readonly Simulation[] },
  simulations: readonly Simulation[] = diagram.simulations ?? [],
): Promise<unknown> | undefined {
  return !installed && usesScaling(diagram, simulations) ? import("./scalingRuntime") : undefined;
}
