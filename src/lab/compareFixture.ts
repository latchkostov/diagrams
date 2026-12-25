import type { DiagramFile } from "../model/types";

// A small online shop in two versions, with one of each kind of change: for the tests and the Lab.

export const shopBefore: DiagramFile = {
  format: "diagrams/v2",
  planning: { revision: "p3-w2" },
  title: "Online shop",
  direction: "LR",
  groups: [{ id: "backend", label: "Backend", x: 300, y: 40, width: 560, height: 420, tone: "azure" }],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Shop website", x: 40, y: 200 },
    { id: "orders", stencil: "azure.functions", label: "Orders API", x: 340, y: 200, group: "backend" },
    {
      id: "queue",
      stencil: "azure.service-bus.queue",
      label: "Paid orders",
      x: 600,
      y: 200,
      group: "backend",
      props: { maxDeliveryCount: 3 },
    },
    { id: "cache", stencil: "redis.cache", label: "Basket cache", x: 600, y: 340, group: "backend" },
    { id: "email", stencil: "generic.service", label: "Email sender", x: 940, y: 200, props: { replicas: 1 } },
  ],
  edges: [
    { id: "e-web-orders", from: "web", to: "orders", kind: "sync", label: "Place order" },
    { id: "e-orders-queue", from: "orders", to: "queue", label: "OrderPaid" },
    { id: "e-orders-cache", from: "orders", to: "cache", kind: "sync" },
    { id: "e-queue-email", from: "queue", to: "email" },
  ],
  annotations: [{ id: "note", kind: "note", text: "Peak on Fridays", x: 40, y: 40, width: 180, height: 60 }],
  simulations: [
    {
      id: "friday",
      title: "Friday evening",
      traffic: [{ id: "t1", node: "web", shape: { kind: "constant", ratePerSec: 20, durationMs: 10000 } }],
    },
  ],
};

export const shopAfter: DiagramFile = {
  ...shopBefore,
  groups: [{ id: "backend", label: "Shop backend", x: 300, y: 40, width: 560, height: 420, tone: "azure" }],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Shop website", x: 40, y: 260 },
    { id: "orders", stencil: "azure.functions", label: "Orders API", x: 340, y: 200, group: "backend" },
    {
      id: "queue",
      stencil: "azure.service-bus.queue",
      label: "Paid orders",
      x: 600,
      y: 200,
      group: "backend",
      props: { maxDeliveryCount: 5 },
    },
    { id: "email", stencil: "generic.service", label: "Email sender", x: 940, y: 200, props: { replicas: 2 } },
    { id: "invoices", stencil: "postgres", label: "Invoices", x: 940, y: 340 },
  ],
  edges: [
    {
      id: "e-web-orders",
      from: "web",
      to: "orders",
      kind: "sync",
      label: "Place order",
      props: {
        caller: {
          deadlineMs: 2000,
          retry: { maxAttempts: 3, backoffMs: 100, strategy: "exponential", retryOn: ["timeout", "transient"] },
          breaker: { failurePercent: 40 },
        },
      },
    },
    { id: "e-orders-queue", from: "orders", to: "queue", label: "OrderPaid" },
    { id: "e-queue-email", from: "queue", to: "email" },
    { id: "e-orders-invoices", from: "orders", to: "invoices", kind: "sync" },
  ],
  annotations: [{ id: "note", kind: "note", text: "Peak on Fridays, 18:00", x: 40, y: 40, width: 180, height: 60 }],
  simulations: [
    {
      id: "friday",
      title: "Friday evening",
      traffic: [{ id: "t1", node: "web", shape: { kind: "constant", ratePerSec: 50, durationMs: 10000 } }],
      expectations: [
        { id: "x1", label: "No order is lost", metric: { node: "queue", field: "deadLettered" }, op: "==", value: 0 },
      ],
    },
  ],
};
