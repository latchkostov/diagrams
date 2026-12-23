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
 * - `skip`: a log (Kafka). It can't take a message back, so the consumer retries in place and holds its partition;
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
  sources: readonly DeliveryEvidence[];
}
export interface DeliveryEvidence {
  key: keyof DeliveryPolicy;
  evidence: "default" | "assumption";
  note: string;
  url: string;
  checked: string;
}

export const LESSON_DELIVERY: Readonly<DeliveryPolicy> = { deadLetter: "route", maxDeliveryCount: 3, redeliveryMs: 0 };
export const DEAD_LETTER_MODES: readonly DeadLetterMode[] = ["route", "built-in", "redrive", "skip"];

const SB_SETTINGS = "https://learn.microsoft.com/azure/service-bus-messaging/service-bus-dead-letter-queues";
const SB_SETTLEMENT = "https://learn.microsoft.com/azure/service-bus-messaging/message-transfers-locks-settlement";
const SQS_VISIBILITY =
  "https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html";
const SQS_DLQ =
  "https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html";
const LAMBDA_SQS = "https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html";
const SPRING_KAFKA = "https://docs.spring.io/spring-kafka/reference/kafka/annotation-error-handling.html";
const RABBIT_QUORUM = "https://www.rabbitmq.com/docs/quorum-queues";
const FUNCTIONS_QUEUE = "https://learn.microsoft.com/azure/azure-functions/functions-bindings-storage-queue";
const PUBSUB_DLT = "https://cloud.google.com/pubsub/docs/dead-letter-topics";
const PUBSUB_PROPERTIES = "https://cloud.google.com/pubsub/docs/subscription-properties";
const CHECKED = "2026-12-23";

const serviceBus = {
  since: "p4",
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
} as const satisfies VendorDelivery;

const sqs = {
  since: "p4",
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
} as const satisfies VendorDelivery;

const kafka = {
  since: "p4-w2",
  policy: { deadLetter: "skip", maxDeliveryCount: 10, redeliveryMs: 0 },
  sources: [
    {
      key: "deadLetter",
      evidence: "assumption",
      note: "Kafka has no redelivery. Spring for Apache Kafka's DefaultErrorHandler retries the record in place, then logs it and commits its offset (skips it), or publishes it to a dead-letter topic when one is configured.",
      url: SPRING_KAFKA,
      checked: CHECKED,
    },
    {
      key: "maxDeliveryCount",
      evidence: "assumption",
      note: "DefaultErrorHandler defaults to FixedBackOff(0, 9): ten deliveries in all.",
      url: SPRING_KAFKA,
      checked: CHECKED,
    },
    {
      key: "redeliveryMs",
      evidence: "assumption",
      note: "The default back-off has no delay between attempts.",
      url: SPRING_KAFKA,
      checked: CHECKED,
    },
  ],
} as const satisfies VendorDelivery;

const rabbitQueue = {
  since: "p4-w2",
  policy: { deadLetter: "route", maxDeliveryCount: 20, redeliveryMs: 0 },
  sources: [
    {
      key: "deadLetter",
      evidence: "default",
      note: "Past the delivery limit a message is dropped, or dead-lettered if a dead-letter exchange is configured.",
      url: RABBIT_QUORUM,
      checked: CHECKED,
    },
    {
      key: "maxDeliveryCount",
      evidence: "assumption",
      note: "Quorum queues default to a delivery limit of 20 from RabbitMQ 4.0; classic queues have none.",
      url: RABBIT_QUORUM,
      checked: CHECKED,
    },
    {
      key: "redeliveryMs",
      evidence: "default",
      note: "A rejected or nacked message is requeued for immediate redelivery.",
      url: RABBIT_QUORUM,
      checked: CHECKED,
    },
  ],
} as const satisfies VendorDelivery;

const storageQueue = {
  since: "p4-w2",
  policy: { deadLetter: "built-in", maxDeliveryCount: 5, redeliveryMs: 0 },
  sources: [
    {
      key: "deadLetter",
      evidence: "assumption",
      note: "Storage queues have no poison queue of their own; an Azure Functions queue trigger, the usual consumer, moves a message it can't process to a queue named <queue>-poison.",
      url: FUNCTIONS_QUEUE,
      checked: CHECKED,
    },
    {
      key: "maxDeliveryCount",
      evidence: "assumption",
      note: "The Functions host's maxDequeueCount defaults to 5, the first try included; the queue itself has no limit.",
      url: FUNCTIONS_QUEUE,
      checked: CHECKED,
    },
    {
      key: "redeliveryMs",
      evidence: "assumption",
      note: "The Functions host's visibilityTimeout defaults to zero, so a failed message reappears at once (other clients choose their own).",
      url: FUNCTIONS_QUEUE,
      checked: CHECKED,
    },
  ],
} as const satisfies VendorDelivery;

const pubsub = {
  since: "p4-w2",
  policy: { deadLetter: "redrive", maxDeliveryCount: 5, redeliveryMs: 0 },
  sources: [
    {
      key: "deadLetter",
      evidence: "default",
      note: "Without a dead-letter topic Pub/Sub redelivers until the message expires (retention defaults to 7 days).",
      url: PUBSUB_PROPERTIES,
      checked: CHECKED,
    },
    {
      key: "maxDeliveryCount",
      evidence: "default",
      note: "With a dead-letter topic, max_delivery_attempts defaults to 5.",
      url: PUBSUB_DLT,
      checked: CHECKED,
    },
    {
      key: "redeliveryMs",
      evidence: "default",
      note: "Subscriptions default to immediate redelivery after a negative acknowledgment.",
      url: PUBSUB_PROPERTIES,
      checked: CHECKED,
    },
  ],
} as const satisfies VendorDelivery;

/** Base stencil ids with a verified vendor policy, each from the revision that introduced it. */
export const DELIVERY_POLICIES: Readonly<Record<string, Readonly<VendorDelivery>>> = {
  "azure.service-bus.queue": serviceBus,
  "azure.service-bus.topic": serviceBus,
  "aws.sqs": sqs,
  "kafka.topic": kafka,
  "confluent.cloud": kafka,
  "aws.msk": kafka,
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

/** Whether a document executes authored or vendor delivery policy at all. Older revisions keep the lesson policy. */
export const deliveryPolicyEnabled = (planning: PlanningModel | undefined) => revisionAtLeast(planning?.revision, "p4");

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
