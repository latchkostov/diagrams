import type { DiagramFile, DiagramGroup } from "../../model/types";
import serverless from "../../examples/aws-serverless-orders.json";
import dispatch from "../../examples/delivery-dispatch.json";
import ledger from "../../examples/payments-ledger.json";

// The shipped serverless orders example (22 components, one boundary around nearly all of them), with a boundary
// drawn around each of its parts where they already stand: what someone does with Ctrl+G before a meeting.
const box = (id: string, label: string, x: number, y: number, width: number, height: number): DiagramGroup => ({
  id,
  label,
  tone: "aws",
  group: "aws",
  x,
  y,
  width,
  height,
});
const PARTS: [DiagramGroup, string[]][] = [
  [box("ordering", "Ordering", 390, 110, 1050, 400), ["apigw", "create-order", "orders-table", "stream-fn", "cognito"]],
  [box("reconciliation", "Reconciliation", 390, 590, 680, 160), ["schedule", "reconcile"]],
  [box("fulfilment", "Fulfilment", 1910, 230, 680, 280), ["dlq", "fulfillment-q", "fulfillment-fn"]],
  [box("notifications", "Customer updates", 1530, 530, 680, 280), ["sns", "email", "sms"]],
  [box("archive", "Order archive", 1910, 830, 680, 370), ["archive-q", "archive-dlq", "archive-fn", "archive-s3"]],
];

function withParts(d: DiagramFile): DiagramFile {
  const partOf = new Map(PARTS.flatMap(([g, ids]) => ids.map((id): [string, string] => [id, g.id])));
  return {
    ...d,
    groups: [...(d.groups ?? []), ...PARTS.map(([g]) => g)],
    nodes: d.nodes.map((n) => ({ ...n, group: partOf.get(n.id) ?? n.group })),
  };
}

/** The other two are shipped as they are: real boundaries, drawn long before anyone thought of collapsing them. */
export const C4_DIAGRAMS: Record<string, DiagramFile> = {
  orders: withParts(serverless as DiagramFile),
  dispatch: dispatch as DiagramFile,
  ledger: ledger as DiagramFile,
};

/** The component the prototype's outage stops: one well inside a system, so the card has to say it. */
export const C4_OUTAGE: Record<string, string> = {
  orders: "fulfillment-fn",
  dispatch: "matcher",
  ledger: "psp-router",
};
