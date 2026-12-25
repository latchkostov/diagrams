import type { DiagramFile } from "../model/types";

/** A small shop whose names hold everything Markdown and HTML could trip over. */
export const reportShop: DiagramFile = {
  format: "diagrams/v1",
  title: "Corner shop | <checkout>",
  description:
    "Takes an order and **stores** it.\n\n- See [the runbook](https://wiki.example/shop)\n- `orders|v1` is the topic",
  groups: [{ id: "cloud", label: "Shop & warehouse", x: 280, y: -40, width: 760, height: 260 }],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Shoppers", x: 0, y: 0, props: { ratePerSec: 20 } },
    {
      id: "api",
      stencil: "service.node",
      label: "`Orders` API <script>",
      group: "cloud",
      x: 320,
      y: 0,
      props: { replicas: 1, concurrency: 2, latencyMs: 50 },
      description: "Owned by the *shop* team.",
    },
    { id: "db", stencil: "postgres", label: "خدمة الطلبات", group: "cloud", x: 640, y: 0 },
  ],
  edges: [
    { id: "e1", from: "web", to: "api", kind: "sync", label: "Place an order" },
    { id: "e2", from: "api", to: "db", kind: "sync" },
  ],
  simulations: [
    {
      id: "calm",
      title: "A calm morning",
      seed: 3,
      durationMs: 10_000,
      traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 10, durationMs: 8000 } }],
      expectations: [
        { id: "x", label: "Every order is stored", metric: { node: "db", field: "processed" }, op: "==", value: 80 },
      ],
    },
    {
      id: "rush",
      title: "The sale opens",
      seed: 3,
      durationMs: 10_000,
      traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 80, durationMs: 8000 } }],
      expectations: [
        {
          id: "y",
          label: "Shoppers wait less than a second",
          metric: { node: "web", field: "p95" },
          op: "<",
          value: 1000,
          when: "always",
        },
      ],
    },
    {
      id: "night",
      title: "Nobody there",
      durationMs: 2000,
      traffic: [{ id: "t", node: "web", shape: { kind: "burst", count: 1, spreadMs: 0 } }],
    },
  ],
};
