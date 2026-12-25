import type { DiagramFile, PlanningModel, Simulation, TrafficShape } from "../model/types";

const planning = {
  revision: "p3-w1",
  requestRoutes: [
    { id: "list", address: { method: "GET", path: "/products", query: { page: "2" } } },
    { id: "view", address: { method: "GET", path: "/products/42" } },
    {
      id: "order",
      address: {
        method: "POST",
        path: "/orders",
        host: "shop.example",
        headers: { "X-Api-Key": "not-a-real-key", "X-Channel": "web" },
      },
    },
  ],
} as unknown as PlanningModel;

export const shapes = {
  constant: { kind: "constant", ratePerSec: 20, durationMs: 10_000 },
  ramp: {
    kind: "ramp",
    startRate: 5,
    stages: [
      { durationMs: 5000, targetRate: 50 },
      { durationMs: 5000, targetRate: 50 },
      { durationMs: 2000, targetRate: 0 },
    ],
  },
  spike: { kind: "spike", baseRate: 10, peakRate: 60, atMs: 4000, peakMs: 3000, durationMs: 12_000 },
  burst: { kind: "burst", count: 90, atMs: 1500, spreadMs: 3000 },
} satisfies Record<string, TrafficShape>;

const simulation = (patch: Partial<Simulation> & Pick<Simulation, "id" | "title" | "traffic">): Simulation => ({
  seed: 3,
  ...patch,
});

/** A small online shop: shoppers with a mix of requests, a partner with one, and a queue no client sees. */
export const loadTestShop: DiagramFile = {
  format: "diagrams/v1",
  title: "Corner shop",
  planning,
  nodes: [
    {
      id: "web",
      stencil: "client.browser",
      label: "Shoppers",
      x: 0,
      y: 0,
      props: {
        trafficMix: {
          mode: "shares",
          entries: [
            { routeId: "list", share: 0.6 },
            { routeId: "view", share: 0.3 },
            { routeId: "order", share: 0.1 },
          ],
        },
      },
    },
    { id: "partner", stencil: "client.team", label: "Partner", x: 0, y: 200 },
    {
      id: "api",
      stencil: "service.node",
      label: "Shop API",
      x: 320,
      y: 0,
      props: { replicas: 2, concurrency: 20, latencyMs: 40 },
    },
    {
      id: "stock",
      stencil: "service.node",
      label: "Stock service",
      x: 320,
      y: 200,
      props: { replicas: 2, concurrency: 10, latencyMs: 30 },
    },
    { id: "db", stencil: "postgres", label: "Orders", x: 640, y: 0, props: { latencyMs: 8 } },
    { id: "queue", stencil: "generic.queue", label: "Emails", x: 640, y: 200 },
    {
      id: "mailer",
      stencil: "service.node",
      label: "Mailer",
      x: 960,
      y: 200,
      props: { concurrency: 20, latencyMs: 50 },
    },
  ],
  edges: [
    { id: "e1", from: "web", to: "api", kind: "sync", props: { caller: { deadlineMs: 2000 } } },
    { id: "e2", from: "partner", to: "stock", kind: "sync", label: "GET /stock/{sku}" },
    { id: "e3", from: "api", to: "db", kind: "sync" },
    { id: "e4", from: "api", to: "queue", kind: "async" },
    { id: "e5", from: "queue", to: "mailer", kind: "async" },
  ],
  simulations: [
    simulation({
      id: "sale",
      title: "The sale opens",
      traffic: [
        { id: "a", node: "web", label: "Shoppers arrive", shape: shapes.ramp },
        { id: "b", node: "partner", shape: shapes.constant },
      ],
      timeline: [{ atMs: 6000, action: { do: "status", node: "db", status: "down" } }],
      expectations: [
        {
          id: "x1",
          label: "Shoppers wait less than 300 ms",
          metric: { node: "web", field: "p95" },
          op: "<",
          value: 300,
          when: "always",
        },
        {
          id: "x2",
          label: "No shopper's request is lost",
          metric: { node: "web", field: "dropped" },
          op: "==",
          value: 0,
        },
        {
          id: "x3",
          label: "The partner gets 19 answers a second",
          metric: { node: "partner", field: "goodput" },
          op: ">=",
          value: 19,
          when: "eventually",
        },
        { id: "x4", label: "Emails don't pile up", metric: { node: "queue", field: "backlog" }, op: "<", value: 100 },
      ],
    }),
    simulation({
      id: "inside",
      title: "Night job",
      traffic: [{ id: "c", node: "queue", shape: { kind: "burst", count: 50 } }],
    }),
  ],
};
