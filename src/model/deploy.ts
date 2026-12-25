import type { SimRole } from "./types";
import { stencilRole } from "../stencils/roles";
import { baseStencilId } from "../stencils/vendorParents";
import type { DeployFault } from "./faults";
import { deployable } from "./deployable";

/** What a deployment uses for a setting its fault leaves out (docs/research/deployments.md says where each is from). */
export const DEPLOY_DEFAULTS = { watchMs: 5000, startMs: 3000, share: 10, surge: 25, unavailable: 25 } as const;
/** The error limit a new deployment is offered with, in percent. A fault without one never rolls itself back. */
export const ROLLBACK_AT = 5;

/** Runs without instances of its own to replace: a new version gets a share of the traffic. */
const TRAFFIC = new Set([
  "aws.lambda",
  "azure.functions",
  "gcp.cloud-functions",
  "cloudflare.workers",
  "fastly.compute",
  "aws.step-functions",
  "azure.logic-apps",
  "azure.static-web-apps",
  "vercel",
  "netlify",
]);
/** How a new version goes out on a component: instance by instance, by traffic only, or not at all (undefined). */
export function deployKind(
  stencil: string,
  role: SimRole | undefined = stencilRole(stencil),
): "instances" | "traffic" | undefined {
  if (!deployable(stencil, role)) return undefined;
  return TRAFFIC.has(baseStencilId(stencil)) ? "traffic" : "instances";
}

export const deployTargets = <T extends { stencil: string }>(nodes: readonly T[]): T[] =>
  nodes.filter((n) => deployable(n.stencil));

/** The strategies a component can use; the rest play as all at once there. */
export const deployStrategies = (stencil: string): readonly DeployStrategy[] =>
  deployKind(stencil) === "traffic" ? ["canary", "all-at-once"] : ["rolling", "canary", "blue-green", "all-at-once"];
export type DeployStrategy = Exclude<DeployFault["strategy"], "undo">;

/** The deployment a menu or a drill starts from: one that goes wrong, and is caught. */
export function newDeployment(node: string, stencil = ""): DeployFault {
  return {
    kind: "deploy",
    node,
    strategy: deployKind(stencil) === "traffic" ? "canary" : "rolling",
    rate: 0.5,
    rollbackAt: ROLLBACK_AT,
  };
}

/**
 * How many of the requests a component failed are the deployment's doing: those a version that fails requests failed,
 * and those while an all-at-once one left nothing running. The rest failed because something else did.
 */
export const ownFailures = (fault: DeployFault, seen: { failed: number; failedAll: number }): number =>
  (fault.rate ? seen.failed : 0) + (fault.strategy === "all-at-once" ? seen.failedAll - seen.failed : 0);
