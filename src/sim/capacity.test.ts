import { describe, expect, it } from "vitest";
import type { CacheTable } from "../model/caching";
import type { RequestRoute, TrafficMix } from "../model/requestRouting";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import { analyzeCapacity } from "./capacity";
import { routingCounters } from "./routeMatching";
import { createSimulationRun } from "./simulation";

const node = (id: string, stencil = "generic.service", props: Record<string, unknown> = {}): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  props: { jitter: 0, ...props },
});
const edge = (from: string, to: string, props: Record<string, unknown> = {}, id = `${from}-${to}`): DiagramEdge => ({
  id,
  from,
  to,
  props: { travelMs: 10, ...props },
});
const diagram = (nodes: DiagramNode[], edges: DiagramEdge[] = []): DiagramFile => ({
  format: "diagrams/v1",
  title: "Capacity",
  nodes,
  edges,
});
const traffic = (rates: Record<string, number>, patch: Partial<Simulation> = {}): Simulation => ({
  id: "capacity",
  title: "Capacity",
  traffic: Object.entries(rates).map(([id, rate]) => ({
    id,
    node: id,
    shape: { kind: "constant", ratePerSec: rate, durationMs: 60000 },
  })),
  ...patch,
});

describe("capacity routing regressions", () => {
  it("preserves legacy arithmetic at an exact replica recommendation boundary", () => {
    const d = diagram(
      [node("source", "client.browser"), node("worker", undefined, { replicas: 3, concurrency: 1, latencyMs: 180 })],
      [edge("source", "worker")],
    );
    const result = analyzeCapacity(d, traffic({ source: 200 }));
    expect(result.nodes.worker.capacity).toBe(3000 / 180);
    expect(result.nodes.worker.utilization).toBe(12);
    expect(result.suggestion).toBe("worker: raise replicas from 3 to 36.");
  });

  it.each(["generic.queue", "kafka.topic", "azure.event-hubs"])(
    "%s excludes incompatible consumers and preserves blocked demand",
    (stencil) => {
      const d = diagram(
        [
          node("s", "client.user"),
          node("b", stencil, { partitions: 10 }),
          node("orders", undefined, { status: "paused", concurrency: 1, latencyMs: 100 }),
          node("invoices", undefined, { concurrency: 1, latencyMs: 100 }),
        ],
        [
          edge("s", "b", { share: 0.5, emits: "Order" }),
          edge("b", "orders", { group: "g", filter: ["Order"] }),
          edge("b", "invoices", { group: "g", filter: ["Invoice"] }),
        ],
      );
      const result = analyzeCapacity(d, traffic({ s: 10 }));
      expect(result.nodes.b).toMatchObject({ offered: 5, capacity: 0, utilization: Infinity });
      expect(result.nodes.orders).toMatchObject({ offered: 5, utilization: Infinity });
      expect(result.nodes.invoices.offered).toBe(0);
    },
  );

  it("accounts for per-type compatibility and shared service budgets within a group", () => {
    const d = diagram(
      [
        node("b", "generic.queue"),
        node("a", undefined, { concurrency: 1, latencyMs: 100 }),
        node("c", undefined, { concurrency: 1, latencyMs: 100 }),
      ],
      [edge("b", "a", { filter: ["Order", "Invoice"] }), edge("b", "c", { filter: ["Invoice"] })],
    );
    const profiles: Simulation["traffic"] = [
      { id: "o", node: "b", messageType: "Order", shape: { kind: "constant", ratePerSec: 8, durationMs: 1000 } },
      { id: "i", node: "b", messageType: "Invoice", shape: { kind: "constant", ratePerSec: 8, durationMs: 1000 } },
    ];
    expect(analyzeCapacity(d, traffic({}, { traffic: profiles })).nodes.b.capacity).toBe(20);
    profiles[0].shape = { kind: "constant", ratePerSec: 12, durationMs: 1000 };
    profiles[1].shape = { kind: "constant", ratePerSec: 4, durationMs: 1000 };
    expect(analyzeCapacity(d, traffic({}, { traffic: profiles })).nodes.b.capacity).toBeCloseTo(40 / 3);
  });

  it("normalizes DLQ classification identically to playback, including ordinary source/store edges", () => {
    const d = diagram(
      [node("s", "client.user"), node("db", "postgres", { latencyMs: 0 }), node("p")],
      [edge("s", "db", { dlq: true }), edge("db", "p", { dlq: true })],
    );
    const input = traffic({ s: 5 });
    const analysis = analyzeCapacity(d, input);
    expect(analysis.nodes.db.offered).toBe(5);
    expect(analysis.nodes.p.offered).toBe(5);
    const run = createSimulationRun(d, {
      ...input,
      traffic: [{ id: "burst", node: "s", shape: { kind: "burst", count: 10 } }],
      durationMs: 2000,
    });
    run.step(2000);
    expect(run.engine.frame().nodes.db.processed).toBe(10);
    expect(run.engine.frame().nodes.p.processed).toBeGreaterThan(0);
  });

  it("finds a shared type-subset limit and handles unlimited compatible consumers", () => {
    const d = diagram(
      [
        node("b", "generic.queue"),
        node("a", undefined, { concurrency: 1, latencyMs: 100 }),
        node("c", undefined, { concurrency: 1, latencyMs: 100 }),
      ],
      [edge("b", "a", { filter: ["Order", "Invoice"] }), edge("b", "c", { filter: ["Email"] })],
    );
    const profiles: Simulation["traffic"] = ["Order", "Invoice", "Email"].map((type) => ({
      id: type,
      node: "b",
      messageType: type,
      shape: { kind: "constant", ratePerSec: 5, durationMs: 1000 },
    }));
    expect(analyzeCapacity(d, traffic({}, { traffic: profiles })).nodes.b.capacity).toBe(15);
    d.nodes[2] = node("c", "generic.email");
    expect(analyzeCapacity(d, traffic({}, { traffic: profiles })).nodes.b.capacity).toBe(15);
    d.edges[1] = edge("b", "c");
    expect(analyzeCapacity(d, traffic({}, { traffic: profiles })).nodes.b.capacity).toBe(Infinity);
  });
});

describe("capacity analysis by hand", () => {
  it("computes real processor capacity and replica suggestions without mutation or a run", () => {
    const d = diagram(
      [node("s", "client.user"), node("p", undefined, { replicas: 2, concurrency: 2, latencyMs: 1000 })],
      [edge("s", "p")],
    );
    const input = traffic({ s: 8 });
    const before = structuredClone({ d, input });
    const result = analyzeCapacity(d, input);
    expect(result.nodes.p).toMatchObject({ capacity: 4, offered: 8, utilization: 2, replicas: 2, activeReplicas: 2 });
    expect(result.bottleneck?.id).toBe("p");
    expect(result.suggestion).toContain("from 2 to 4");
    expect({ d, input }).toEqual(before);
    expect(result.converged).toBe(true);
  });
  it("copies fan-out and accounts for edge share, node emits, edge emits and filters", () => {
    const d = diagram(
      [
        node("s", "client.user"),
        node("p", undefined, { emits: { Order: "Paid", "*": "Other" } }),
        node("a", "generic.email"),
        node("b", "generic.email"),
        node("c", "generic.email"),
      ],
      [
        edge("s", "p", { emits: "Order" }),
        edge("s", "c"),
        edge("p", "a", { filter: ["Paid*"], share: 0.35, emits: "Email" }),
        edge("a", "b", { filter: ["Email"] }),
        edge("p", "b", { filter: ["Order"] }),
      ],
    );
    const result = analyzeCapacity(d, traffic({ s: 100 }));
    expect(result.nodes.p.offered).toBe(100);
    expect(result.nodes.c.offered).toBe(100);
    expect(result.nodes.a.offered).toBe(35);
    expect(result.nodes.b.offered).toBe(0);
  });
  it("round-robins gateways, with a single-lane latency capacity for gateway/store planning", () => {
    const d = diagram(
      [
        node("g", "nginx", { latencyMs: 100 }),
        node("a", "postgres", { latencyMs: 50 }),
        node("b", "postgres", { latencyMs: 100 }),
      ],
      [edge("g", "a"), edge("g", "b")],
    );
    const result = analyzeCapacity(d, traffic({ g: 12 }));
    expect(result.nodes.g).toMatchObject({ offered: 12, capacity: 10, utilization: 1.2 });
    expect(result.nodes.a).toMatchObject({ offered: 6, capacity: 20, utilization: 0.3 });
    expect(result.nodes.b).toMatchObject({ offered: 6, capacity: 10, utilization: 0.6 });
  });
  it("queues split competing traffic in proportion to consumer capacity, rather than copy", () => {
    const d = diagram(
      [
        node("q", "generic.queue"),
        node("a", undefined, { concurrency: 1, latencyMs: 500 }),
        node("b", undefined, { replicas: 3, concurrency: 1, latencyMs: 500 }),
      ],
      [edge("q", "a"), edge("q", "b")],
    );
    const result = analyzeCapacity(d, traffic({ q: 8 }));
    expect(result.nodes.q).toMatchObject({ capacity: 8, offered: 8, utilization: 1 });
    expect(result.nodes.a.offered).toBe(2);
    expect(result.nodes.b.offered).toBe(6);
    expect(result.nodes.b.activeReplicas).toBe(3);
  });
  it.each(["kafka.topic", "azure.event-hubs"])(
    "%s copies per group and caps active replicas by partitions",
    (stencil) => {
      const d = diagram(
        [
          node("t", stencil, { partitions: 3 }),
          node("Payments", undefined, { replicas: 6, concurrency: 2, latencyMs: 100 }),
          node("audit", undefined, { replicas: 3, concurrency: 4, latencyMs: 100 }),
        ],
        [edge("t", "Payments", { group: "pay" }), edge("t", "audit", { group: "audit" })],
      );
      const result = analyzeCapacity(d, traffic({ t: 90 }));
      expect(result.nodes.Payments).toMatchObject({
        capacity: 60,
        offered: 90,
        utilization: 1.5,
        activeReplicas: 3,
        idleReplicas: 3,
      });
      expect(result.nodes.audit).toMatchObject({ capacity: 120, offered: 90, utilization: 0.75 });
      expect(result.nodes.t).toMatchObject({ capacity: 60, utilization: 1.5 });
      expect(result.bottleneck?.id).toBe("Payments");
      expect(result.suggestion).toContain("3 of 6 replicas idle");
      expect(result.suggestion).toContain("(3 -> 6)");
    },
  );
  it("divides partition assignments among nodes sharing a group and coalesces duplicate members", () => {
    const d = diagram(
      [
        node("t", "kafka.topic", { partitions: 3 }),
        node("a", undefined, { replicas: 4, concurrency: 1, latencyMs: 1000 }),
        node("b", undefined, { replicas: 4, concurrency: 1, latencyMs: 1000 }),
      ],
      [edge("t", "a", { group: "g" }), edge("t", "a", { group: "g" }, "duplicate"), edge("t", "b", { group: "g" })],
    );
    const result = analyzeCapacity(d, traffic({ t: 3 }));
    expect(result.nodes.a.activeReplicas + result.nodes.b.activeReplicas).toBe(3);
    expect(result.nodes.t.capacity).toBe(3);
    // Duplicate delivery routes still participate in ready-consumer round-robin.
    expect(result.nodes.a.offered).toBe(2);
    expect(result.nodes.b.offered).toBe(1);
  });
  it("normalizes broker capacity for filtered groups and routes distinct message types", () => {
    const d = diagram(
      [
        node("t", "kafka.topic", { partitions: 10 }),
        node("a", undefined, { concurrency: 1, latencyMs: 1000 }),
        node("b", undefined, { concurrency: 1, latencyMs: 100 }),
      ],
      [edge("t", "a", { group: "a", filter: ["Order*"] }), edge("t", "b", { group: "b", filter: ["Invoice"] })],
    );
    const input = traffic(
      {},
      {
        traffic: [
          { id: "o", node: "t", messageType: "Order", shape: { kind: "constant", ratePerSec: 2, durationMs: 1000 } },
          { id: "i", node: "t", messageType: "Invoice", shape: { kind: "constant", ratePerSec: 8, durationMs: 1000 } },
        ],
      },
    );
    const result = analyzeCapacity(d, input);
    expect(result.nodes.a.offered).toBe(2);
    expect(result.nodes.b.offered).toBe(8);
    expect(result.nodes.t.capacity).toBe(5);
    expect(result.nodes.t.utilization).toBe(2);
  });
  it("treats store arrivals as CDC only but store injection as source-like fan-out", () => {
    const d = diagram(
      [node("s", "client.user"), node("db", "postgres"), node("feed", "generic.email"), node("sync", "generic.email")],
      [edge("s", "db"), edge("db", "feed"), { ...edge("db", "sync"), kind: "sync" }],
    );
    const result = analyzeCapacity(d, traffic({ s: 10, db: 4 }));
    expect(result.nodes.db.offered).toBe(14);
    expect(result.nodes.feed.offered).toBe(14);
    expect(result.nodes.sync.offered).toBe(4);
  });
  it("uses setup, traffic/capacity multipliers and ignores sampling scale in real-unit analysis", () => {
    const d = diagram(
      [node("s", "client.user"), node("p", undefined, { replicas: 2, concurrency: 1, latencyMs: 1000 })],
      [edge("s", "p")],
    );
    const input = traffic(
      { s: 3 },
      { scale: 50, multipliers: { traffic: 2, capacity: 1.5 }, setup: { props: { p: { replicas: 3 } } } },
    );
    const result = analyzeCapacity(d, input);
    expect(result.nodes.p).toMatchObject({ capacity: 5, offered: 6, replicas: 5, utilization: 1.2 });
  });
  it("falls back to free-play source rates without a simulation", () => {
    const d = diagram([node("s", "client.user", { ratePerSec: 7 }), node("p")], [edge("s", "p")]);
    expect(analyzeCapacity(d).nodes.p.offered).toBe(7);
    expect(analyzeCapacity(d, traffic({})).nodes.p.offered).toBe(0);
  });
  it("reports zero capacity, infinite utilization and a ready-consumer suggestion for retained brokers", () => {
    const result = analyzeCapacity(diagram([node("q", "generic.queue")]), traffic({ q: 10 }));
    expect(result.nodes.q).toMatchObject({ capacity: 0, utilization: Infinity });
    expect(result.suggestion).toContain("ready consumer");
  });
  it("handles down/paused nodes and zero-concurrency processors without NaN", () => {
    const d = diagram([node("p", undefined, { concurrency: 0 }), node("q", undefined, { status: "down" })]);
    const result = analyzeCapacity(d, traffic({ p: 2, q: 3 }));
    expect(result.nodes.p.utilization).toBe(Infinity);
    expect(result.nodes.q.utilization).toBe(Infinity);
    const idle = analyzeCapacity(d, traffic({}));
    expect(idle.nodes.p.utilization).toBe(0);
  });
  it("takes a run's current statuses over the setup's and the diagram's", () => {
    const d = diagram([node("api"), node("pay", undefined, { status: "down" })], [edge("api", "pay")]);
    const sim = traffic({ api: 10 }, { setup: { status: { api: "paused" } } });
    const planned = analyzeCapacity(d, sim);
    expect(planned.nodes.api.capacity).toBe(0);
    expect(planned.nodes.pay.capacity).toBe(0);
    const live = analyzeCapacity(d, sim, { status: { api: "up", pay: "down" } });
    expect(live.nodes.api.capacity).toBeGreaterThan(0);
    expect(live.nodes.pay).toMatchObject({ capacity: 0, utilization: Infinity, offered: 10 });
    const revived = analyzeCapacity(d, sim, { status: { api: "up", pay: "up" } });
    expect(revived.nodes.pay.utilization).toBeLessThan(1);
    // Nodes the run doesn't mention keep their planned status.
    expect(analyzeCapacity(d, sim, { status: {} }).nodes.pay.capacity).toBe(0);
  });
  it("has no bottleneck without traffic and treats zero-latency processors as unlimited", () => {
    const d = diagram([node("p", undefined, { latencyMs: 0 })]);
    expect(analyzeCapacity(d, traffic({})).bottleneck).toBeUndefined();
    expect(analyzeCapacity(d, traffic({ p: 100 })).nodes.p.capacity).toBe(Infinity);
  });
  it("excludes inferred/explicit DLQ paths and honors explicit opt-out", () => {
    const d = diagram(
      [node("q", "generic.queue"), node("p"), node("dlq", "postgres")],
      [edge("q", "p"), edge("q", "dlq")],
    );
    expect(analyzeCapacity(d, traffic({ q: 10 })).nodes.dlq.offered).toBe(0);
    d.edges[1].props!.dlq = false;
    expect(analyzeCapacity(d, traffic({ q: 10 })).nodes.dlq.offered).toBeGreaterThan(0);
  });
  it("converges attenuating cycles using a fixed point", () => {
    const d = diagram([node("p", undefined, { latencyMs: 0 })], [edge("p", "p", { share: 0.5 })]);
    const result = analyzeCapacity(d, traffic({ p: 10 }));
    expect(result.converged).toBe(true);
    expect(result.nodes.p.offered).toBeCloseTo(20, 5);
  });
  it("caps unbounded cycles and signals uncertainty without hanging", () => {
    const d = diagram([node("p", undefined, { latencyMs: 0 })], [edge("p", "p")]);
    const result = analyzeCapacity(d, traffic({ p: 10 }));
    expect(result.converged).toBe(false);
    expect(result.iterations).toBe(256);
    expect(result.suggestion).toContain("did not converge");
    expect(Number.isFinite(result.nodes.p.offered)).toBe(true);
  });
  it("ignores dangling/duplicate edges, unknown entries and malformed numerical props", () => {
    const d = diagram(
      [node("s", "client.user"), node("p", undefined, { latencyMs: NaN, replicas: -2 })],
      [edge("s", "p"), edge("s", "p"), edge("missing", "p")],
    );
    const result = analyzeCapacity(d, traffic({ s: 10, missing: 200 }));
    expect(result.nodes.p.offered).toBe(10);
    expect(result.nodes.p.capacity).toBe(16);
  });
});

describe("analytic utilization versus simulation", () => {
  it.each([1, 5])("a direct processor at scale %s is within 20%% of the analytic rate", (scale) => {
    const d = diagram(
      [node("s", "client.user"), node("p", undefined, { replicas: 2, concurrency: 5, latencyMs: 1000 })],
      [edge("s", "p")],
    );
    const input = traffic({ s: 6 }, { scale, durationMs: 60000 });
    const analytic = analyzeCapacity(d, input).nodes.p;
    const run = createSimulationRun(d, input);
    run.step(40000);
    const initial = run.engine.frame().nodes.p.processed;
    run.step(20000);
    const utilization = ((run.engine.frame().nodes.p.processed - initial) * scale) / 20 / analytic.capacity;
    expect(Math.abs(utilization - analytic.utilization) / analytic.utilization).toBeLessThan(0.2);
    expect(analytic.utilization).toBe(0.6);
  });
  it.each([1, 2])("a partition-limited consumer at scale %s is within 20%%", (scale) => {
    const d = diagram(
      [
        node("t", "kafka.topic", { partitions: 2 }),
        node("p", undefined, { replicas: 6, concurrency: 2, latencyMs: 1000 }),
      ],
      [edge("t", "p")],
    );
    const input = traffic({ t: 3.2 }, { scale, durationMs: 60000 });
    const analytic = analyzeCapacity(d, input).nodes.p;
    const run = createSimulationRun(d, input);
    run.step(40000);
    const initial = run.engine.frame().nodes.p.processed;
    run.step(20000);
    const utilization = ((run.engine.frame().nodes.p.processed - initial) * scale) / 20 / analytic.capacity;
    expect(Math.abs(utilization - analytic.utilization) / analytic.utilization).toBeLessThan(0.2);
    expect(analytic.utilization).toBe(0.8);
    expect(analytic.idleReplicas).toBe(4);
  });
});

describe("capacity fixed-point boundaries", () => {
  it("caps amplifying fan-out and reports cycle uncertainty", () => {
    const d = diagram([node("p", undefined, { latencyMs: 0 })], [edge("p", "p"), edge("p", "p", {}, "second")]);
    const result = analyzeCapacity(d, traffic({ p: 10 }));
    expect(result.converged).toBe(false);
    expect(result.nodes.p.offered).toBe(1e12);
  });
  it("uses the largest assignment for multiple subscriptions, reserving one shared fleet", () => {
    const d = diagram(
      [
        node("a", "kafka.topic", { partitions: 2 }),
        node("b", "kafka.topic", { partitions: 3 }),
        node("p", undefined, { replicas: 6, concurrency: 2, latencyMs: 1000 }),
      ],
      [edge("a", "p"), edge("b", "p")],
    );
    const result = analyzeCapacity(d, traffic({ a: 2, b: 3 }));
    expect(result.nodes.p).toMatchObject({ activeReplicas: 3, idleReplicas: 3, capacity: 6, offered: 5 });
  });
  it("coalesces a shared group once while distinct groups still copy", () => {
    const d = diagram(
      [
        node("t", "kafka.topic", { partitions: 6 }),
        node("a", undefined, { replicas: 2 }),
        node("b", undefined, { replicas: 2 }),
      ],
      [edge("t", "a", { group: "g" }), edge("t", "b", { group: "g" }), edge("t", "a", { group: "other" }, "other")],
    );
    const result = analyzeCapacity(d, traffic({ t: 10 }));
    expect(result.nodes.a.offered).toBe(15);
    expect(result.nodes.b.offered).toBe(5);
  });
});

describe("broker routing plan caching and bounds", () => {
  const routedDiagram = (
    routes: RequestRoute[],
    nodes: DiagramNode[],
    edges: DiagramEdge[],
    title = "Broker plan",
  ): DiagramFile => ({
    format: "diagrams/v2",
    title,
    planning: { revision: "p3-w3", requestRoutes: routes },
    nodes,
    edges,
  });
  const uniformMix = (routes: RequestRoute[]): TrafficMix => ({
    mode: "shares",
    entries: routes.map((route) => ({ routeId: route.id, share: 1 / routes.length })),
  });
  const addRouteSources = (
    nodes: DiagramNode[],
    edges: DiagramEdge[],
    routes: RequestRoute[],
    target: string,
    ratePerRoute = 1,
  ) => {
    for (let start = 0; start < routes.length; start += 50) {
      const slice = routes.slice(start, start + 50);
      const id = `src-${start}`;
      nodes.push(
        node(id, "client.browser", {
          ratePerSec: slice.length * ratePerRoute,
          messageType: "Event",
          trafficMix: uniformMix(slice),
        }),
      );
      edges.push({ id: `in-${start}`, from: id, to: target, kind: "async" });
    }
  };

  it("keeps broker predicate evaluations invariant across solver iterations", () => {
    const routes: RequestRoute[] = Array.from({ length: 16 }, (_, i) => ({
      id: `r${i}`,
      address: { method: "GET", path: "/a".repeat(i + 1) },
    }));
    const build = (feedbackShare: number): DiagramFile => {
      const nodes: DiagramNode[] = [
        node("src", "client.browser", { ratePerSec: 160, messageType: "Event", trafficMix: uniformMix(routes) }),
        node("topic", "kafka.topic", { partitions: 32 }),
        ...Array.from({ length: 12 }, (_, i) =>
          node(`w${i}`, "service.go", { replicas: 2, concurrency: 2, latencyMs: 20 }),
        ),
      ];
      const edges: DiagramEdge[] = [
        { id: "in", from: "src", to: "topic", kind: "async" },
        ...Array.from({ length: 12 }, (_, i) => ({
          id: `sub-${i}`,
          from: "topic",
          to: `w${i}`,
          kind: "async" as const,
          props: { group: "g", requestFilter: { path: { kind: "prefix", value: "/a".repeat((i % 8) + 1) } } },
        })),
        ...(feedbackShare > 0
          ? [{ id: "fb", from: "w0", to: "topic", kind: "async" as const, props: { share: feedbackShare } }]
          : []),
      ];
      return routedDiagram(routes, nodes, edges);
    };

    const beforeSingle = routingCounters.predicates;
    const single = analyzeCapacity(build(0));
    const singlePreds = routingCounters.predicates - beforeSingle;

    const beforeCycle = routingCounters.predicates;
    const cycle = analyzeCapacity(build(0.8));
    const cyclePreds = routingCounters.predicates - beforeCycle;

    expect(single.converged).toBe(true);
    expect(cycle.converged).toBe(true);
    expect(cycle.iterations).toBeGreaterThan(15);
    expect(singlePreds).toBe(16 * 12);
    expect(cyclePreds).toBe(singlePreds);
    expect(cycle.nodes.topic.offered).toBeGreaterThan(single.nodes.topic.offered);
  });

  it("checks each filter once across 500 sparse topic groups and 500 classes", () => {
    const count = 500;
    const routes: RequestRoute[] = Array.from({ length: count }, (_, i) => ({
      id: `r${i}`,
      address: { method: "GET", path: `/t/${i}` },
    }));
    const nodes: DiagramNode[] = [
      node("topic", "kafka.topic", { partitions: count }),
      ...Array.from({ length: count }, (_, i) =>
        node(`w${i}`, "service.go", { replicas: 1, concurrency: 2, latencyMs: 50 }),
      ),
    ];
    const edges: DiagramEdge[] = [
      ...Array.from({ length: count }, (_, i) => ({
        id: `sub-${i}`,
        from: "topic",
        to: `w${i}`,
        kind: "async" as const,
        props: { group: `g${i}`, requestFilter: { path: { kind: "exact", value: `/t/${i}` } } },
      })),
      { id: "fb", from: "w0", to: "topic", kind: "async", props: { share: 0.5 } },
    ];
    addRouteSources(nodes, edges, routes, "topic");

    const before = routingCounters.predicates;
    const result = analyzeCapacity(routedDiagram(routes, nodes, edges, "Sparse 500x500"));
    const preds = routingCounters.predicates - before;

    expect(result.converged).toBe(true);
    expect(result.iterations).toBeGreaterThan(15);
    expect(preds).toBe(count * count);
    expect(result.nodes.w0.offered).toBeCloseTo(2, 5);
    expect(result.nodes.w1.offered).toBeCloseTo(1, 5);
    expect(result.nodes.w499.offered).toBeCloseTo(1, 5);
    expect(result.nodes.topic.offered).toBeCloseTo(count + 1, 5);
    // Group g0 carries 2/501 of broker traffic with consumer capacity 40, setting the tightest limit: 40 * (501/2).
    expect(result.nodes.topic.capacity).toBeCloseTo(20 * (count + 1), 2);
  });

  it("splits duplicate consumer edges, renamed emits and deny rules accurately", () => {
    const routes: RequestRoute[] = [
      { id: "orders", address: { method: "POST", path: "/orders" } },
      { id: "other", address: { method: "POST", path: "/other" } },
      { id: "blocked", address: { method: "DELETE", path: "/blocked" } },
    ];
    const mix: TrafficMix = {
      mode: "shares",
      entries: [
        { routeId: "orders", share: 60 / 210 },
        { routeId: "other", share: 60 / 210 },
        { routeId: "blocked", share: 90 / 210 },
      ],
    };
    const d = routedDiagram(
      routes,
      [
        node("src", "client.browser", { ratePerSec: 210, messageType: "Order", trafficMix: mix }),
        node("topic", "kafka.topic", { partitions: 10 }),
        node("wA", "service.go", { replicas: 2, concurrency: 2, latencyMs: 100 }),
        node("wB", "service.go", { replicas: 1, concurrency: 2, latencyMs: 100 }),
        node("fw", "generic.firewall"),
        node("sinkFast", "service.go", { replicas: 10, concurrency: 2, latencyMs: 10 }),
        node("sinkSlow", "service.go", { replicas: 10, concurrency: 2, latencyMs: 10 }),
      ],
      [
        { id: "in", from: "src", to: "topic", kind: "async" },
        {
          id: "e1",
          from: "topic",
          to: "wA",
          kind: "async",
          props: { group: "g", emits: "FastOrder", requestFilter: { path: { kind: "exact", value: "/orders" } } },
        },
        { id: "e2", from: "topic", to: "wA", kind: "async", props: { group: "g", emits: "SlowOrder" } },
        { id: "e3", from: "topic", to: "wB", kind: "async", props: { group: "g" } },
        {
          id: "eDeny",
          from: "topic",
          to: "fw",
          kind: "async",
          props: { group: "g", deny: true, requestFilter: { path: { kind: "exact", value: "/blocked" } } },
        },
        { id: "outFast", from: "wA", to: "sinkFast", kind: "async", props: { filter: ["FastOrder"] } },
        { id: "outSlow", from: "wA", to: "sinkSlow", kind: "async", props: { filter: ["SlowOrder"] } },
      ],
    );

    const result = analyzeCapacity(d);
    expect(result.converged).toBe(true);
    expect(result.connections.e1).toBeCloseTo(20, 6);
    expect(result.connections.e2).toBeCloseTo(90, 6);
    expect(result.connections.e3).toBeCloseTo(60, 6);
    expect(result.nodes.wA.offered).toBeCloseTo(110, 6);
    expect(result.nodes.wB.offered).toBeCloseTo(60, 6);
    expect(result.nodes.sinkFast.offered).toBeCloseTo(20, 6);
    expect(result.nodes.sinkSlow.offered).toBeCloseTo(90, 6);
    expect(result.nodes.topic.capacity).toBeCloseTo(105, 6);
  });

  it("refreshes cached broker weights when cache-aside or retry-budget waiting changes", () => {
    const asideRoutes: RequestRoute[] = [
      { id: "hot", address: { method: "GET", path: "/hot" } },
      { id: "cold", address: { method: "GET", path: "/cold" } },
    ];
    const cacheTable: CacheTable = {
      rules: [
        {
          id: "hot",
          match: { path: { kind: "exact", value: "/hot" } },
          policy: { ttlMs: 10000, keys: 100, popularity: "steep", coalesce: true },
        },
        {
          id: "cold",
          match: { path: { kind: "exact", value: "/cold" } },
          policy: { ttlMs: 2000, keys: 5000, popularity: "even", coalesce: false },
        },
      ],
    };
    const asideDiagram = routedDiagram(
      asideRoutes,
      [
        node("src", "client.browser", {
          ratePerSec: 200,
          messageType: "Req",
          trafficMix: {
            mode: "shares",
            entries: [
              { routeId: "hot", share: 0.7 },
              { routeId: "cold", share: 0.3 },
            ],
          },
        }),
        node("b", "kafka.topic", { partitions: 10 }),
        node("w1", "service.go", {
          replicas: 4,
          concurrency: 4,
          latencyMs: 10,
          resources: { vcpu: 2, memoryMb: 1024, cpuMsPerMessage: 5, memoryMbPerInFlight: 2 },
        }),
        node("w2", "service.go", { replicas: 4, concurrency: 4, latencyMs: 30 }),
        node("redis", "redis.cache", { latencyMs: 2, cache: cacheTable }),
        node("db", "postgres", { latencyMs: 120 }),
      ],
      [
        { id: "in", from: "src", to: "b", kind: "async" },
        { id: "b-w1", from: "b", to: "w1", kind: "async", props: { group: "workers" } },
        { id: "b-w2", from: "b", to: "w2", kind: "async", props: { group: "workers" } },
        { id: "w1-lookup", from: "w1", to: "redis", kind: "sync", props: { networkDelayMs: 2 } },
        {
          id: "w1-miss",
          from: "w1",
          to: "db",
          kind: "sync",
          props: { networkDelayMs: 15, caller: { onMiss: "w1-lookup", pool: 20 } },
        },
        { id: "fb", from: "w2", to: "b", kind: "async", props: { share: 0.3 } },
      ],
    );
    const asideIter2 = analyzeCapacity(asideDiagram, undefined, { maxIterations: 2 });
    const asideFull = analyzeCapacity(asideDiagram);
    expect(asideFull.converged).toBe(true);
    expect(asideFull.iterations).toBeGreaterThanOrEqual(3);
    expect(asideFull.nodes.w1.waits?.callMs ?? 0).toBeGreaterThan(0);
    const asideShare2 = asideIter2.nodes.w1.offered / (asideIter2.nodes.w1.offered + asideIter2.nodes.w2.offered);
    const asideShareFinal =
      asideFull.connections["b-w1"] / (asideFull.connections["b-w1"] + asideFull.connections["b-w2"]);
    expect(Math.abs(asideShareFinal - asideShare2)).toBeGreaterThan(0.05);
    expect(asideShareFinal).toBeCloseTo(
      asideFull.nodes.w1.capacity / (asideFull.nodes.w1.capacity + asideFull.nodes.w2.capacity),
      6,
    );

    const retryRoutes: RequestRoute[] = [
      { id: "pay", address: { method: "POST", path: "/pay" } },
      { id: "ship", address: { method: "POST", path: "/ship" } },
    ];
    const retryDiagram = routedDiagram(
      retryRoutes,
      [
        node("src", "client.browser", { ratePerSec: 18, messageType: "Job", trafficMix: uniformMix(retryRoutes) }),
        node("q", "generic.queue"),
        node("w1", "service.go", { replicas: 2, concurrency: 2, latencyMs: 20 }),
        node("w2", "service.go", { replicas: 2, concurrency: 2, latencyMs: 40 }),
        node("ext", "service.go", { replicas: 10, concurrency: 4, latencyMs: 60, failureRate: 0.5 }),
      ],
      [
        { id: "in", from: "src", to: "q", kind: "async" },
        { id: "q-w1", from: "q", to: "w1", kind: "async" },
        { id: "q-w2", from: "q", to: "w2", kind: "async" },
        {
          id: "w1-ext",
          from: "w1",
          to: "ext",
          kind: "sync",
          props: {
            networkDelayMs: 5,
            caller: {
              retry: {
                maxAttempts: 5,
                backoffMs: 80,
                strategy: "exponential",
                retryOn: ["transient"],
                budget: { percent: 15, minPerSec: 8 },
              },
            },
          },
        },
        { id: "fb", from: "w2", to: "q", kind: "async", props: { share: 0.4 } },
      ],
    );
    const retryIter2 = analyzeCapacity(retryDiagram, undefined, { maxIterations: 2 });
    const retryFull = analyzeCapacity(retryDiagram);
    expect(retryFull.converged).toBe(true);
    expect(retryFull.iterations).toBeGreaterThanOrEqual(3);
    expect(retryFull.nodes.w1.waits?.callMs ?? 0).toBeGreaterThan(60);
    const retryShare2 = retryIter2.nodes.w1.offered / (retryIter2.nodes.w1.offered + retryIter2.nodes.w2.offered);
    const retryShareFinal =
      retryFull.connections["q-w1"] / (retryFull.connections["q-w1"] + retryFull.connections["q-w2"]);
    expect(Math.abs(retryShareFinal - retryShare2)).toBeGreaterThan(0.02);
    expect(retryShareFinal).toBeCloseTo(
      retryFull.nodes.w1.capacity / (retryFull.nodes.w1.capacity + retryFull.nodes.w2.capacity),
      6,
    );
  });

  it("falls back to uncached routing and limits when retained plan cells exceed the cap", () => {
    const routeCount = 100;
    const consumerCount = 180;
    const routes: RequestRoute[] = Array.from({ length: routeCount }, (_, i) => ({
      id: `r${i}`,
      address: { method: "GET", path: `/r/${i}` },
    }));
    const nodes: DiagramNode[] = [
      node("topic", "kafka.topic", { partitions: 1000 }),
      node("fw", "generic.firewall"),
      ...Array.from({ length: consumerCount }, (_, i) =>
        node(`w${i}`, "service.go", { replicas: i === 0 ? 2 : 1, concurrency: 2, latencyMs: 20 }),
      ),
    ];
    const edges: DiagramEdge[] = [
      ...Array.from({ length: consumerCount }, (_, i) => ({
        id: `sub-${i}`,
        from: "topic",
        to: `w${i}`,
        kind: "async" as const,
        props: { group: "g", requestFilter: { path: { kind: "prefix", value: "/" } } },
      })),
      {
        id: "deny-last",
        from: "topic",
        to: "fw",
        kind: "async",
        props: { group: "g", deny: true, requestFilter: { path: { kind: "exact", value: "/r/99" } } },
      },
      { id: "fb", from: "w0", to: "topic", kind: "async", props: { share: 0.5 } },
    ];
    addRouteSources(nodes, edges, routes, "topic");

    const before = routingCounters.predicates;
    const result = analyzeCapacity(routedDiagram(routes, nodes, edges, "Cap overflow fallback"));
    const preds = routingCounters.predicates - before;

    const edgeCount = consumerCount + 1;
    expect(result.converged).toBe(true);
    expect(result.iterations).toBeGreaterThan(3);
    // Overflow classes (90..99) fall back to uncached matching while cached classes (0..89) stay cached.
    expect(preds).toBeGreaterThan(routeCount * edgeCount);
    expect(preds).toBeLessThan(result.iterations * routeCount * edgeCount);
    const expectedNonDenied = 99 * (181 / 180);
    const expectedDenied = 362 / 361;
    const expectedTopicOffered = expectedNonDenied + expectedDenied;
    expect(result.nodes.topic.offered).toBeCloseTo(expectedTopicOffered, 6);
    expect(result.nodes.w0.offered).toBeCloseTo(99 / 90 + 2 / 361, 6);
    expect(result.nodes.w1.offered).toBeCloseTo(99 / 180 + 2 / 361, 6);
    expect(result.nodes.w179.offered).toBeCloseTo(99 / 180 + 2 / 361, 6);
    expect(result.nodes.topic.capacity).toBeCloseTo((18100 / expectedNonDenied) * expectedTopicOffered, 4);
  });
});
