import { baseStencilId } from "../stencils/vendorParents";
import { revisionAtLeast } from "./revisions";
import type { PlanningModel, SimRole } from "./types";

type Revision = PlanningModel["revision"];

/**
 * P4 (sim item 9): what a broker does with a delivery its consumer failed. Before p4 every broker shares the lesson
 * policy (3 deliveries, requeue to the back, then a drawn dead-letter connection or a drop). From p4 the vendors
 * below start from their own defaults; any authored value still wins, and other brokers keep the lesson policy.
 * Each vendor entry applies from the revision that introduced it, so an older document keeps what it ran before.
 *
 * - `route`: after the last delivery, a drawn dead-letter connection takes the message, or it is dropped.
 * - `built-in`: the broker keeps it in its own dead-letter (or poison) queue; nothing is lost and no edge is drawn.
 * - `redrive`: without a dead-letter connection the broker redelivers until retention ends; with one, `route`.
 * - `skip`: a log (Kafka, Kinesis, Event Hubs). It can't take a message back, so the consumer retries in place and holds its partition;
 *   after the last delivery a dead-letter topic takes it, or the consumer commits past it (skipped, never processed).
 */
export type DeadLetterMode = "route" | "built-in" | "redrive" | "skip";
export interface DeliveryPolicy {
  deadLetter: DeadLetterMode;
  /** Deliveries before the dead-letter step. Under `redrive` it applies only with a dead-letter connection. */
  maxDeliveryCount: number;
  /** A failed delivery stays invisible this long before the broker offers it again. */
  redeliveryMs: number;
}
export interface VendorDelivery {
  /** The first planning revision that runs this policy. */
  since: Revision;
  policy: DeliveryPolicy;
  /**
   * p4-w4: a Lambda function reads a failed record again until it expires, unless Max deliveries is set. This many
   * deliveries before it goes to a drawn dead-letter route instead: Infinity where that waits for the expiry too.
   */
  lambda?: number;
}

export const LESSON_DELIVERY: Readonly<DeliveryPolicy> = { deadLetter: "route", maxDeliveryCount: 3, redeliveryMs: 0 };
export const DEAD_LETTER_MODES: readonly DeadLetterMode[] = ["route", "built-in", "redrive", "skip"];

const serviceBus = {
  since: "p4",
  policy: { deadLetter: "built-in", maxDeliveryCount: 10, redeliveryMs: 0 },
} as const satisfies VendorDelivery;

const sqs = {
  since: "p4",
  policy: { deadLetter: "redrive", maxDeliveryCount: 5, redeliveryMs: 30_000 },
} as const satisfies VendorDelivery;

const kafka = {
  since: "p4-w2",
  policy: { deadLetter: "skip", maxDeliveryCount: 10, redeliveryMs: 0 },
  lambda: 11,
} as const satisfies VendorDelivery;

/** Their usual consumers move on after a failure: the Kinesis Client Library and an Event Hubs trigger. */
const oneTry = { deadLetter: "skip", maxDeliveryCount: 1, redeliveryMs: 0 } as const;
const kinesis = { since: "p4-w4", policy: oneTry, lambda: Infinity } as const satisfies VendorDelivery;
const eventHubs = { since: "p4-w4", policy: oneTry } as const satisfies VendorDelivery;

const rabbitQueue = {
  since: "p4-w2",
  policy: { deadLetter: "route", maxDeliveryCount: 20, redeliveryMs: 0 },
} as const satisfies VendorDelivery;

const storageQueue = {
  since: "p4-w2",
  policy: { deadLetter: "built-in", maxDeliveryCount: 5, redeliveryMs: 0 },
} as const satisfies VendorDelivery;

const pubsub = {
  since: "p4-w2",
  policy: { deadLetter: "redrive", maxDeliveryCount: 5, redeliveryMs: 0 },
} as const satisfies VendorDelivery;

/** Base stencil ids with a verified vendor policy, each from the revision that introduced it. Sources: deliveryEvidence. */
export const DELIVERY_POLICIES: Readonly<Record<string, Readonly<VendorDelivery>>> = {
  "azure.service-bus.queue": serviceBus,
  "azure.service-bus.topic": serviceBus,
  "aws.sqs": sqs,
  "kafka.topic": kafka,
  "confluent.cloud": kafka,
  "aws.msk": kafka,
  "aws.kinesis": kinesis,
  "azure.event-hubs": eventHubs,
  "rabbitmq.queue": rabbitQueue,
  "azure.storage-queue": storageQueue,
  "gcp.pubsub": pubsub,
};

const BROKER_ROLES: readonly SimRole[] = ["queue", "topic", "stream"];

/** The vendor entry for `stencil` from the revision that introduced it; otherwise undefined (lesson policy). */
export function vendorDelivery(stencil: string | undefined, role: SimRole, planning: PlanningModel | undefined) {
  if (!stencil || !BROKER_ROLES.includes(role) || !revisionAtLeast(planning?.revision, "p4")) return undefined;
  const id = baseStencilId(stencil);
  const entry = Object.hasOwn(DELIVERY_POLICIES, id) ? DELIVERY_POLICIES[id] : undefined;
  return entry && revisionAtLeast(planning?.revision, entry.since) ? entry : undefined;
}

/** Whether `stencil` reads a log as a Lambda function does (VendorDelivery.lambda). */
export const rereads = (stencil: string | undefined) => !!stencil && baseStencilId(stencil) === "aws.lambda";

/** Whether a document executes authored or vendor delivery policy at all. Older revisions keep the lesson policy. */
export const deliveryPolicyEnabled = (planning: PlanningModel | undefined) => revisionAtLeast(planning?.revision, "p4");

/**
 * From p4-w3 a broker keeps what a managed component (a function, an outside API) has no room for: a delivery waits
 * for a concurrent call, and one refused by a rate limit goes back to be delivered again. Before, both were lost.
 */
export const keepsRefusedDeliveries = (planning: PlanningModel | undefined) =>
  revisionAtLeast(planning?.revision, "p4-w3");

/** The modes `planning` can run: `skip` arrived with p4-w2, so a p4 document neither offers nor executes it. */
export const deadLetterModes = (planning: PlanningModel | undefined): readonly DeadLetterMode[] =>
  !deliveryPolicyEnabled(planning)
    ? []
    : revisionAtLeast(planning?.revision, "p4-w2")
      ? DEAD_LETTER_MODES
      : DEAD_LETTER_MODES.filter((m) => m !== "skip");

/** Whether `value` is a mode `planning` runs (see deadLetterModes). */
export const runsDeadLetterMode = (value: unknown, planning: PlanningModel | undefined): value is DeadLetterMode =>
  deadLetterModes(planning).includes(value as DeadLetterMode);
