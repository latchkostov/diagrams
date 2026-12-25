import type { DeliveryPolicy } from "./deliveryPolicy";

/**
 * Where each vendor delivery default in deliveryPolicy comes from. Kept apart from the policies so the simulator
 * (and the read-only viewer it ships in) carries the numbers, not the citations.
 */
export interface DeliveryEvidence {
  /** A policy's setting, or what a Lambda function that reads the log does (VendorDelivery.lambda). */
  key: keyof DeliveryPolicy | "lambda";
  evidence: "default" | "assumption";
  note: string;
  url: string;
  checked: string;
}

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
const LAMBDA_KINESIS = "https://docs.aws.amazon.com/lambda/latest/dg/kinesis-on-failure-destination.html";
const LAMBDA_KAFKA = "https://docs.aws.amazon.com/lambda/latest/dg/kafka-retry-configurations.html";
const KCL = "https://docs.aws.amazon.com/streams/latest/dev/troubleshooting-consumers.html";
const FUNCTIONS_EVENT_HUBS =
  "https://learn.microsoft.com/en-us/azure/azure-functions/functions-reliable-event-processing";
const EVENT_PROCESSOR = "https://learn.microsoft.com/en-us/azure/event-hubs/event-processor-balance-partition-load";
const CHECKED = "2026-12-23";
/** Event Hubs, Kinesis and Lambda's event source mappings (p4-w4). */
const CHECKED_LOGS = "2026-12-25";

const serviceBus: readonly DeliveryEvidence[] = [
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
];

const sqs: readonly DeliveryEvidence[] = [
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
];

const kafka: readonly DeliveryEvidence[] = [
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
    key: "lambda",
    evidence: "default",
    note: "A Lambda event source mapping for Kafka retries a failed batch without end; with an on-failure destination (provisioned mode) it applies at most 10 retries: eleven deliveries in all.",
    url: LAMBDA_KAFKA,
    checked: CHECKED_LOGS,
  },
  {
    key: "redeliveryMs",
    evidence: "assumption",
    note: "The default back-off has no delay between attempts.",
    url: SPRING_KAFKA,
    checked: CHECKED,
  },
];

const rabbitQueue: readonly DeliveryEvidence[] = [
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
];

const storageQueue: readonly DeliveryEvidence[] = [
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
];

const pubsub: readonly DeliveryEvidence[] = [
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
];

const kinesis: readonly DeliveryEvidence[] = [
  {
    key: "deadLetter",
    evidence: "assumption",
    note: "A stream has no dead-letter queue. With the Kinesis Client Library an exception from the record processor is absorbed and the batch isn't sent again, so its records are skipped.",
    url: KCL,
    checked: CHECKED_LOGS,
  },
  {
    key: "maxDeliveryCount",
    evidence: "assumption",
    note: "One delivery with the Kinesis Client Library, which doesn't resend a failed batch to avoid retrying it forever.",
    url: KCL,
    checked: CHECKED_LOGS,
  },
  {
    key: "lambda",
    evidence: "default",
    note: "A Lambda event source mapping retries a failed batch until its records expire, and the shard waits: up to a week with the default settings. Only then does an on-failure destination get them.",
    url: LAMBDA_KINESIS,
    checked: CHECKED_LOGS,
  },
  {
    key: "redeliveryMs",
    evidence: "assumption",
    note: "No wait between Lambda's attempts is documented for this case, so the next one starts at once.",
    url: LAMBDA_KINESIS,
    checked: CHECKED_LOGS,
  },
];

const eventHubs: readonly DeliveryEvidence[] = [
  {
    key: "deadLetter",
    evidence: "assumption",
    note: "An event hub has no dead-letter queue. Azure Functions, the usual consumer, moves its pointer on whether the function succeeded or not, so a failed event is skipped; other clients decide in their own error handling.",
    url: FUNCTIONS_EVENT_HUBS,
    checked: CHECKED_LOGS,
  },
  {
    key: "maxDeliveryCount",
    evidence: "assumption",
    note: "One delivery: an Event Hubs trigger retries only with a retry policy, and the event processor leaves retries to your code.",
    url: EVENT_PROCESSOR,
    checked: CHECKED_LOGS,
  },
  {
    key: "redeliveryMs",
    evidence: "assumption",
    note: "No delay by default; a Functions retry policy sets its own delay between attempts.",
    url: FUNCTIONS_EVENT_HUBS,
    checked: CHECKED_LOGS,
  },
];

/** Sources by base stencil id: the same keys as DELIVERY_POLICIES. */
export const DELIVERY_EVIDENCE: Readonly<Record<string, readonly DeliveryEvidence[]>> = {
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
