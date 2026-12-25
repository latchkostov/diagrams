import { revisionAtLeast } from "../model/revisions";
import type { SimRole, PlanningModel } from "../model/types";
import { brokerSpec } from "../model/brokers";
import { managedKind } from "../model/admissionPresets";
import type { NodeSimProps } from "../sim/types";

// Which simulation fields the inspector shows: only the ones that can change the run where they are
// (docs/research/sim-flows-review.md, F-28 and F-23). A value already in the file for a field that does nothing
// stays in the file and is said in a muted note instead, with a way to remove it.

export type SimKey = keyof NodeSimProps;

/** Which simulation tunables apply to each role. */
export const SIM_FIELDS_BY_ROLE: Record<SimRole, SimKey[]> = {
  source: ["ratePerSec", "messageType"],
  processor: ["replicas", "latencyMs", "concurrency", "failureRate", "emits"],
  // A gateway takes any number at once (its concurrency is unlimited in the engine).
  gateway: ["latencyMs"],
  store: ["latencyMs"],
  // A sink finishes each message as it arrives.
  sink: [],
  topic: ["partitions", "maxDeliveryCount"],
  stream: ["partitions", "maxDeliveryCount"],
  queue: ["maxDeliveryCount"],
  none: [],
};

/**
 * Which of a flow edge's fields can change the run, from the role of the node it leaves: a consumer group only
 * out of a topic or stream (a queue's consumers always compete), a dead-letter route only out of a broker (a
 * service's "dead-letter" edge is never used for its failures, and carries nothing).
 */
export function edgeSimFields(sourceRole: SimRole | undefined): { group: boolean; dlq: boolean } {
  const grouped = sourceRole === "topic" || sourceRole === "stream";
  return { group: grouped, dlq: grouped || sourceRole === "queue" };
}

/** Profile-aware fields; legacy files retain their old controls and semantics. */
export function nodeSimFields(
  role: SimRole,
  stencil: string,
  planning?: PlanningModel,
  props: Record<string, unknown> = {},
): SimKey[] {
  if (revisionAtLeast(planning?.revision, "p3") && managedKind(stencil)) return role === "processor" ? ["emits"] : [];
  return SIM_FIELDS_BY_ROLE[role].filter(
    (key) =>
      (key !== "replicas" || (props.autoscaling as NodeSimProps["autoscaling"])?.mode !== "on") &&
      (key !== "partitions" || brokerSpec(stencil, role, planning)?.partitioned),
  );
}
