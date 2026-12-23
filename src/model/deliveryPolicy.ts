import { baseStencilId } from "../stencils/vendorParents";
import { revisionAtLeast } from "./revisions";
import type { PlanningModel, SimRole } from "./types";

/**
 * P4 (sim item 9): what a broker does with a delivery its consumer failed. Before p4 every broker shares the lesson
 * policy (3 deliveries, requeue to the back, then a drawn dead-letter connection or a drop). From p4 the vendors
 * below start from their own defaults; any authored value still wins, and other brokers keep the lesson policy.
 */
export type DeadLetterMode = "route" | "built-in" | "redrive";
export interface DeliveryPolicy {
  deadLetter: DeadLetterMode;
  /** Deliveries before the dead-letter step. Under `redrive` it applies only with a dead-letter connection. */
  maxDeliveryCount: number;
  /** A failed delivery stays invisible this long before the broker offers it again. */
  redeliveryMs: number;
}
export interface DeliveryEvidence {
  key: keyof DeliveryPolicy;
  evidence: "default" | "assumption";
  note: string;
  url: string;
  checked: string;
}

export const LESSON_DELIVERY: Readonly<DeliveryPolicy> = { deadLetter: "route", maxDeliveryCount: 3, redeliveryMs: 0 };
export const DEAD_LETTER_MODES: readonly DeadLetterMode[] = ["route", "built-in", "redrive"];

const SB_SETTINGS = "https://learn.microsoft.com/azure/service-bus-messaging/service-bus-dead-letter-queues";
const SB_SETTLEMENT = "https://learn.microsoft.com/azure/service-bus-messaging/message-transfers-locks-settlement";
const SQS_VISIBILITY =
  "https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html";
const SQS_DLQ =
  "https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html";
const LAMBDA_SQS = "https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html";
const CHECKED = "2026-12-23";

const serviceBus = {
  policy: { deadLetter: "built-in", maxDeliveryCount: 10, redeliveryMs: 0 },
  sources: [
    {
      key: "deadLetter",
      evidence: "default",
      note: "Every queue and subscription has a dead-letter subqueue; messages past the delivery limit move there.",
      url: SB_SETTINGS,
      checked: CHECKED,
    },
    {
      key: "maxDeliveryCount",
      evidence: "default",
      note: "MaxDeliveryCount defaults to 10.",
      url: SB_SETTINGS,
      checked: CHECKED,
    },
    {
      key: "redeliveryMs",
      evidence: "default",
      note: "A failed handler abandons the message, which releases its lock for immediate redelivery.",
      url: SB_SETTLEMENT,
      checked: CHECKED,
    },
  ],
} as const satisfies { policy: DeliveryPolicy; sources: readonly DeliveryEvidence[] };

const sqs = {
  policy: { deadLetter: "redrive", maxDeliveryCount: 5, redeliveryMs: 30_000 },
  sources: [
    {
      key: "deadLetter",
      evidence: "default",
      note: "Without a redrive policy a failed message is received again until the retention period (4 days by default) ends.",
      url: SQS_DLQ,
      checked: CHECKED,
    },
    {
      key: "maxDeliveryCount",
      evidence: "assumption",
      note: "maxReceiveCount has no default; 5 follows the Lambda guidance for queues with a dead-letter queue.",
      url: LAMBDA_SQS,
      checked: CHECKED,
    },
    {
      key: "redeliveryMs",
      evidence: "default",
      note: "The visibility timeout defaults to 30 seconds.",
      url: SQS_VISIBILITY,
      checked: CHECKED,
    },
  ],
} as const satisfies { policy: DeliveryPolicy; sources: readonly DeliveryEvidence[] };

/** Base stencil ids with a verified vendor policy. Kafka-style logs (skip and keep) are P4b. */
export const DELIVERY_POLICIES: Readonly<
  Record<string, { policy: Readonly<DeliveryPolicy>; sources: readonly DeliveryEvidence[] }>
> = {
  "azure.service-bus.queue": serviceBus,
  "azure.service-bus.topic": serviceBus,
  "aws.sqs": sqs,
};

const BROKER_ROLES: readonly SimRole[] = ["queue", "topic", "stream"];

/** The vendor entry for `stencil` when the document is p4 or later; otherwise undefined (lesson policy). */
export function vendorDelivery(stencil: string | undefined, role: SimRole, planning: PlanningModel | undefined) {
  if (!stencil || !BROKER_ROLES.includes(role) || !revisionAtLeast(planning?.revision, "p4")) return undefined;
  const id = baseStencilId(stencil);
  return Object.hasOwn(DELIVERY_POLICIES, id) ? DELIVERY_POLICIES[id] : undefined;
}

/** Whether a document executes authored or vendor delivery policy at all. Older revisions keep the lesson policy. */
export const deliveryPolicyEnabled = (planning: PlanningModel | undefined) => revisionAtLeast(planning?.revision, "p4");

export const isDeadLetterMode = (value: unknown): value is DeadLetterMode =>
  DEAD_LETTER_MODES.includes(value as DeadLetterMode);
