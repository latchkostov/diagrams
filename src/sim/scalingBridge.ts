import type { AutoscalingConfig, CloudController, ComputeResources, ExecutableController } from "../model/autoscaling";
import type { Simulation } from "../model/types";
import type { Fleet } from "./autoscaling";
import type { CloudReads } from "./cloudScalers";
import type { Group, Node } from "./engine/model";

// Between the engine and the scaling policies (./scalingRuntime.ts: HPA, KEDA and the cloud adapters), which only a
// diagram that scales needs. The engine is synchronous: whoever starts a run has the policies loaded first, so when
// they arrive never changes what a run does.

export interface ScalingRuntime {
  /** A new fleet's policy state: its polls, alarms and cooldowns. */
  reset(f: Fleet, c: ExecutableController, now: number, node: string, reads: CloudReads): void;
  /**
   * The controller's turn on one tick: once an evaluation is due, or a request asks for an instance now, its decision
   * goes to `reconcile` (false: the fleet can't take it yet). True when it decided.
   */
  scale(
    f: Fleet,
    c: ExecutableController,
    r: ComputeResources,
    now: number,
    reads: CloudReads,
    node: string,
    multiplier: number,
    scale: number,
    concurrency: number,
    /** A controller that also scales between its evaluations, on demand. */
    cloud: CloudController | undefined,
    reconcile: (desired: number) => boolean,
  ): boolean;
  /** Pushed requests (in dots) that wait at a node now, not broker deliveries. */
  waiting(node: Node, groups: readonly Group[]): number;
  /** A pause ended: the policy's clocks move on by its length. */
  shift(f: Fleet, duration: number): void;
  /** Only a run with faults needs these two, so they come with the policies: a new version of a component going out
   * (./rollout.ts), and what each fault of a timeline cost (./drillReport.ts). */
  rollout: Pick<typeof import("./rollout"), "apply" | "tick" | "take" | "handled" | "pace" | "readRollout">;
  drills: typeof import("./drillReport").createDrillRecorder;
}
let installed: ScalingRuntime | undefined;
export function installScalingRuntime(runtime: ScalingRuntime | undefined): void {
  installed = runtime;
}
export const scalingReady = (): boolean => !!installed;
export function requireScalingRuntime(): ScalingRuntime {
  if (!installed) throw new Error("Scaling runtime must be loaded before starting this run");
  return installed;
}

type Props = { autoscaling?: unknown };
type Sets = Pick<Simulation, "setup" | "timeline">;
interface Nodes {
  nodes: readonly { props?: Props }[];
}
const scales = (props?: Props) => (props?.autoscaling as AutoscalingConfig | undefined)?.mode === "on";
/**
 * Whether runs of `diagram`, with these simulations, need the policies and they aren't here: a node scales, or a
 * simulation turns scaling on or has a fault. Only a question: `loadScaling` gets them.
 */
export function needsScaling(
  diagram: Nodes & { simulations?: readonly Sets[] },
  simulations: readonly Sets[] = diagram.simulations ?? [],
): boolean {
  return (
    !installed &&
    (diagram.nodes.some((n) => scales(n.props)) ||
      simulations.some(
        (s) =>
          Object.values(s.setup?.props ?? {}).some(scales) ||
          s.timeline?.some(({ action }) => action.do === "fault" || (action.do === "props" && scales(action.props))),
      ))
  );
}
/** Refuses, before anything changes, what can't run without the policies. */
export function assertScaling(diagram: Nodes, simulations: readonly Sets[] = []): void {
  if (needsScaling(diagram, simulations)) requireScalingRuntime();
}
let request: Promise<unknown> | undefined;
/** The policies' download, shared while it's under way; after a failure, asking starts it again. */
export const loadScaling = (): Promise<unknown> =>
  (request ??= import("./scalingRuntime").catch((error: unknown) => {
    request = undefined;
    throw error;
  }));
