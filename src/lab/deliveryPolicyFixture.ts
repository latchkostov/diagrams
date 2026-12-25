import { localRateQuota } from "../model/admissionPresets";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";

/**
 * P4: one poison-message stream into four brokers with the same failing worker behind each. The generic queue
 * drops after 3 deliveries, Service Bus keeps the message in its built-in dead-letter queue after 10, SQS waits
 * out its 30 s visibility timeout between receives and never gives up without a redrive route, and the Kafka topic's
 * consumer retries each record in place 10 times (holding its partition), then skips it.
 */
export function deliveryPolicyFixture(): DiagramFile {
  const lanes = [
    { key: "generic", stencil: "generic.queue", label: "Generic queue", sublabel: "drops after 3" },
    { key: "sb", stencil: "azure.service-bus.queue", label: "Service Bus queue", sublabel: "built-in DLQ after 10" },
    { key: "sqs", stencil: "aws.sqs", label: "SQS queue", sublabel: "redelivers every 30 s" },
    { key: "kafka", stencil: "kafka.topic", label: "Kafka topic", sublabel: "retries in place, then skips" },
  ];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  lanes.forEach((lane, i) => {
    const y = i * 180;
    nodes.push(
      {
        id: `${lane.key}-source`,
        stencil: "client.browser",
        label: "Shoppers",
        x: 0,
        y,
        props: { ratePerSec: 1 },
      },
      { id: lane.key, stencil: lane.stencil, label: lane.label, sublabel: lane.sublabel, x: 300, y },
      {
        id: `${lane.key}-worker`,
        stencil: "generic.service",
        label: "Fulfilment",
        x: 600,
        y,
        props: { failureRate: 0.8, latencyMs: 80, jitter: 0 },
      },
    );
    edges.push(
      { id: `${lane.key}-publish`, from: `${lane.key}-source`, to: lane.key, kind: "async", props: { travelMs: 120 } },
      { id: `${lane.key}-consume`, from: lane.key, to: `${lane.key}-worker`, kind: "async", props: { travelMs: 120 } },
    );
  });
  return { format: "diagrams/v2", title: "Failed deliveries by broker", planning: { revision: "p4-w2" }, nodes, edges };
}

/**
 * P4-W3: brokers in front of components with a limit. Work over the function's four concurrent calls waits in SQS
 * and, a partition at a time, in Kafka. What the API's 5 requests a second refuse goes back to RabbitMQ.
 */
export function queueToManagedFixture(): DiagramFile {
  const calls = { scaling: "fixed", concurrency: 4, latencyMs: 250, jitter: 0 };
  const lanes = [
    { key: "sqs", stencil: "aws.sqs", label: "Orders", to: "aws.lambda", target: "Send receipt", props: calls },
    { key: "kafka", stencil: "kafka.topic", label: "Shipments", to: "azure.functions", target: "Notify", props: calls },
    {
      key: "rabbit",
      stencil: "rabbitmq.queue",
      label: "Payouts",
      to: "generic.external-api",
      target: "Bank API",
      props: { latencyMs: 100, api: { quotas: [localRateQuota(5)] } },
    },
  ];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  lanes.forEach(({ key, stencil, label, to, target, props }, i) => {
    const y = i * 180;
    nodes.push(
      { id: `${key}-source`, stencil: "client.browser", label: "Shoppers", x: 0, y, props: { ratePerSec: 20 } },
      { id: key, stencil, label, x: 300, y, props: { redeliveryMs: 1000 } },
      { id: `${key}-target`, stencil: to, label: target, x: 600, y, props },
    );
    edges.push(
      { id: `${key}-publish`, from: `${key}-source`, to: key, kind: "async", props: { travelMs: 120 } },
      { id: `${key}-consume`, from: key, to: `${key}-target`, kind: "async", props: { travelMs: 120 } },
    );
  });
  return { format: "diagrams/v2", title: "Queues with a limit behind", planning: { revision: "p4-w3" }, nodes, edges };
}
