import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";

/**
 * P4: one poison-message stream into three brokers with the same failing worker behind each. The generic queue
 * drops after 3 deliveries, Service Bus keeps the message in its built-in dead-letter queue after 10, and SQS waits
 * out its 30 s visibility timeout between receives and never gives up without a redrive route.
 */
export function deliveryPolicyFixture(): DiagramFile {
  const lanes = [
    { key: "generic", stencil: "generic.queue", label: "Generic queue", sublabel: "drops after 3" },
    { key: "sb", stencil: "azure.service-bus.queue", label: "Service Bus queue", sublabel: "built-in DLQ after 10" },
    { key: "sqs", stencil: "aws.sqs", label: "SQS queue", sublabel: "redelivers every 30 s" },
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
        props: { failureRate: 0.6, latencyMs: 80, jitter: 0 },
      },
    );
    edges.push(
      { id: `${lane.key}-publish`, from: `${lane.key}-source`, to: lane.key, kind: "async", props: { travelMs: 120 } },
      { id: `${lane.key}-consume`, from: lane.key, to: `${lane.key}-worker`, kind: "async", props: { travelMs: 120 } },
    );
  });
  return { format: "diagrams/v2", title: "Failed deliveries by broker", planning: { revision: "p4" }, nodes, edges };
}
