import { DIAGRAM_FORMAT, type DiagramFile, type Expectation } from "../model/types";
import type { PathReport } from "../sim/callPath";
import type { ExpectationState, NodeSimState } from "../sim/types";

export const latencyBudgetDiagram: DiagramFile = {
  format: DIAGRAM_FORMAT,
  title: "Order pipeline",
  nodes: [
    { id: "client", stencil: "client.browser", label: "Checkout", x: 0, y: 0 },
    { id: "gateway", stencil: "aws.api-gateway", label: "API Gateway", x: 240, y: 0 },
    { id: "enrich", stencil: "service.go", label: "Pricing worker", x: 480, y: 0 },
    { id: "store", stencil: "postgres", label: "Orders DB", x: 720, y: 0 },
  ],
  edges: [
    { id: "e1", from: "client", to: "gateway", kind: "async" },
    { id: "e2", from: "gateway", to: "enrich", kind: "async" },
    { id: "e3", from: "enrich", to: "store", kind: "async" },
  ],
};

function sample(
  id: string,
  role: NodeSimState["role"],
  samples: number,
  meanMs: number,
  p50: number,
  p95: number,
): NodeSimState {
  const workMs = meanMs * samples * 0.6;
  const waitMs = meanMs * samples - workMs;
  return {
    id,
    role,
    status: "up",
    backlog: 0,
    lag: {},
    inFlight: 0,
    processed: samples,
    failed: 0,
    deadLettered: 0,
    dropped: 0,
    throughput: 20,
    latency: { samples, p50, p95, p99: p95 + 20, waitMs, workMs, travelMs: 600 * samples, byType: {} },
  };
}

export const latencyBudgetNodes: Record<string, NodeSimState> = {
  client: {
    id: "client",
    role: "source",
    status: "up",
    backlog: 0,
    lag: {},
    inFlight: 0,
    processed: 50,
    failed: 0,
    deadLettered: 0,
    dropped: 0,
    throughput: 20,
  },
  gateway: sample("gateway", "gateway", 50, 45, 40, 65),
  enrich: sample("enrich", "processor", 50, 365, 340, 440),
  store: sample("store", "store", 50, 410, 385, 510),
};

export const latencyBudgetExpectations: Expectation[] = [
  { id: "gw-p50", label: "Gateway stays fast", metric: { node: "gateway", field: "p50" }, op: "<=", value: 80 },
  {
    id: "db-p95",
    label: "Orders persist within 300 ms",
    metric: { node: "store", field: "p95" },
    op: "<=",
    value: 300,
  },
  { id: "enrich-p95", label: "Pricing within 500 ms", metric: { node: "enrich", field: "p95" }, op: "<", value: 500 },
];

export const latencyBudgetResults: ExpectationState[] = [
  { id: "gw-p50", label: "Gateway stays fast", status: "pass", value: 40 },
  { id: "db-p95", label: "Orders persist within 300 ms", status: "fail", value: 510 },
  { id: "enrich-p95", label: "Pricing within 500 ms", status: "pass", value: 440 },
];

/** What following the calls near each row's percentile finds: Orders DB's p95, then the gateway's p50. */
export const latencyBudgetReports: PathReport[] = [
  {
    how: "path",
    calls: 3,
    fromMs: 480,
    toMs: 510,
    meanMs: 497,
    parts: [
      { kind: "work", node: "gateway", ms: 24 },
      { kind: "queue", node: "enrich", ms: 262.4 },
      { kind: "work", node: "enrich", ms: 118.3 },
      { kind: "other", reason: "step", ms: 6 },
      { kind: "work", node: "store", ms: 86.3 },
    ],
  },
  {
    how: "answer",
    calls: 21,
    fromMs: 40,
    toMs: 40,
    meanMs: 40,
    parts: [
      { kind: "there", edge: "e1", ms: 10 },
      { kind: "work", node: "gateway", ms: 30 },
    ],
  },
];
