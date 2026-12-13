import { describe, expect, it, vi } from "vitest";
import { cacheFixture } from "../lab/cacheFixture";
import { ROUTING_TABLE, routingFixture } from "../lab/routingFixture";
import { waitingFixture } from "../lab/waitingFixture";
import { resourceLesson } from "../model/autoscalingLessons";
import type { DiagramFile } from "../model/types";
import { probeIterations } from "../planning/workBudget";
import * as planner from "../sim/capacityPlanning";
import * as topology from "../sim/topology";
import { emptyInputs, freePlaySimulation, TRAFFIC_STOPS } from "./capacityModel";
import { trafficHeadroom } from "./trafficHeadroom";

function service(ratePerSec = 50): DiagramFile {
  return {
    format: "diagrams/v2",
    title: "Capacity",
    nodes: [
      { id: "in", stencil: "client.browser", label: "In", x: 0, y: 0, props: { ratePerSec } },
      {
        id: "api",
        stencil: "service.go",
        label: "API",
        x: 1,
        y: 0,
        props: { replicas: 1, latencyMs: 10, concurrency: 1 },
      },
    ],
    edges: [{ id: "call", from: "in", to: "api" }],
  };
}

const run = (d: DiagramFile, traffic = 1) => freePlaySimulation(d, { ...emptyInputs(), traffic });
const probes = (d: DiagramFile, sim = run(d)) => [...trafficHeadroom(d, sim)];
const last = (d: DiagramFile, sim = run(d)) => probes(d, sim).at(-1);

describe("traffic headroom", () => {
  it("tests the off-slider current setting first, even if already overloaded", () => {
    const d = service(80);
    expect(probes(d, run(d, 1.3))).toEqual([
      {
        kind: "exceeded",
        traffic: 1.3,
        caveats: [],
        limits: [{ nodeId: "api", label: "API", utilization: 1.04, routes: [] }],
      },
    ]);
  });

  it("can test higher settings from a zero traffic multiplier", () => {
    const d = service(90);
    expect(last(d, run(d, 0))).toMatchObject({ kind: "exceeded", traffic: 1.25 });
  });

  it("passes exact saturation and keeps every simultaneous overload in diagram order", () => {
    const d = service();
    d.nodes.push({ ...d.nodes[1], id: "other" }, { ...d.nodes[1], id: "idle" });
    d.edges.push({ id: "second", from: "in", to: "other" });
    const results = probes(d, run(d, 1.17));
    expect(results.map((p) => p.traffic)).toEqual([1.17, 1.25, 1.5, 2, 2.5]);
    expect(results.at(-1)).toMatchObject({
      kind: "exceeded",
      limits: [
        { nodeId: "api", utilization: 1.25 },
        { nodeId: "other", utilization: 1.25 },
      ],
    });
  });

  it("runs one real analysis per advance and reuses one topology until cancelled", () => {
    const d = service(1);
    const compile = vi.spyOn(topology, "compileTopology");
    const analyze = vi.spyOn(planner, "analyzePlanningCapacity");
    try {
      const scan = trafficHeadroom(d, run(d));
      expect(analyze).not.toHaveBeenCalled();
      expect(scan.next().value).toEqual({ kind: "checking", traffic: 1 });
      expect(analyze).toHaveBeenCalledTimes(1);
      expect(scan.next().value).toEqual({ kind: "checking", traffic: 1.25 });
      scan.return();
      expect(scan.next().done).toBe(true);
      expect(analyze).toHaveBeenCalledTimes(2);
      expect(compile).toHaveBeenCalledTimes(1);
    } finally {
      compile.mockRestore();
      analyze.mockRestore();
    }
  });

  it("reports only the tested range, including an above-slider current value", () => {
    const d = service(10);
    const results = probes(d, run(d, 0.07));
    expect(results.map((p) => p.traffic)).toEqual([0.07, ...TRAFFIC_STOPS]);
    expect(results.at(-1)).toEqual({ kind: "not-exceeded", traffic: 10 });
    expect(probes(d, run(d, 11))).toMatchObject([{ kind: "exceeded", traffic: 11 }]);
  });

  it("distinguishes no demand, unbounded service, and unknown managed capacity", () => {
    expect(last(service(0))).toMatchObject({ kind: "unavailable", caveats: [{ reason: "no-demand" }] });
    const d = service();
    d.nodes[1].stencil = "postgres";
    expect(last(d)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "no-limit" }] });
    d.planning = { revision: "p3" };
    d.nodes[1].stencil = "generic.external-api";
    d.nodes[1].props = { api: {} };
    expect(last(d)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "unknown-capacity", nodeId: "api" }] });
    d.nodes[1].props = { api: { maxInFlight: 0 } };
    expect(last(d)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "admission" }] });
  });

  it("keeps unknown limits visible alongside a later modeled overload", () => {
    const d = service();
    d.planning = { revision: "p3" };
    d.nodes.push({ id: "vendor", stencil: "generic.external-api", label: "Vendor", x: 2, y: 0, props: { api: {} } });
    d.edges.push({ id: "vendor-call", from: "api", to: "vendor" });
    expect(last(d)).toMatchObject({
      kind: "exceeded",
      traffic: 2.5,
      limits: [{ nodeId: "api" }],
      caveats: [{ reason: "unknown-capacity", nodeId: "vendor" }],
    });
  });

  it("stops before compilation on excessive graph or effective workload inputs", () => {
    const d = service();
    const sim = run(d);
    const compile = vi.spyOn(topology, "compileTopology");
    try {
      const refusal = [{ kind: "unavailable", traffic: 1, caveats: [{ reason: "budget" }] }];
      expect(probes(d, { ...sim, traffic: Array(5000).fill(sim.traffic[0]) })).toEqual(refusal);
      expect(probes({ ...d, nodes: Array(257).fill(d.nodes[0]) }, sim)).toEqual(refusal);
      expect(compile).not.toHaveBeenCalled();
    } finally {
      compile.mockRestore();
    }
  });

  it("charges distinct cold cache tables once and limits repeated band work", () => {
    const d = cacheFixture();
    const setup = (keys: number[]) => {
      const sim = run(d);
      const rules = keys.map((size, i) => ({
        id: "rule-" + i,
        match: { types: ["type-" + i] },
        policy: { keys: size, ttlMs: 1000, coalesce: true, staleWhileRevalidateMs: 2000 },
      }));
      sim.setup = { props: { cache: { cache: { rules } } } };
      return sim;
    };
    expect(probeIterations(d, setup([1000000, 1000000]))).toBeGreaterThan(0);
    expect(probeIterations(d, setup(Array(32).fill(1000)))).toBeLessThan(30);
    expect(last(d, setup([1000000, 999999, 999998]))).toMatchObject({
      kind: "unavailable",
      caveats: [{ reason: "budget" }],
    });
  });

  it("accounts for routed traffic classes at wide brokers before probing", () => {
    const d = service();
    d.nodes[1].stencil = "kafka.topic";
    for (let i = 0; i < 40; i++) {
      const id = "reader-" + i;
      d.nodes.push({ id, stencil: "service.go", label: id, x: 2, y: i });
      d.edges.push({ id, from: "api", to: id, props: { group: "shared" } });
    }
    expect(probeIterations(d, run(d))).toBe(256);
    d.planning = {
      revision: "p3-a1",
      requestRoutes: Array.from({ length: 64 }, (_, i) => ({
        id: "route-" + i,
        address: { method: "GET", path: "/" + i },
      })),
    };
    expect(probeIterations(d, run(d))).toBeLessThan(10);
  });

  it("allows long convergent paths and loops when the work fits, and reports a limited probe distinctly", () => {
    const loop = service(50);
    loop.edges.push({ id: "back", from: "api", to: "api", props: { share: 0.8 } });
    expect(planner.analyzePlanningCapacity(loop, run(loop)).iterations).toBeGreaterThan(64);
    expect(last(loop)).toMatchObject({ kind: "exceeded", traffic: 1 });

    const chain = service(110);
    for (let i = 1; i <= 70; i++) {
      const id = "hop" + i;
      chain.edges.push({ id, from: chain.nodes.at(-1)!.id, to: id });
      chain.nodes.push({ ...chain.nodes[1], id });
    }
    expect(last(chain)).toMatchObject({ kind: "exceeded", traffic: 1 });
    chain.nodes[0].label = "A".repeat(150);
    const sim = run(chain);
    const budget = probeIterations(chain, sim);
    expect(budget).toBeGreaterThan(0);
    expect(budget).toBeLessThan(70);
    expect(planner.analyzePlanningCapacity(chain, sim).converged).toBe(true);
    expect(last(chain, sim)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "budget" }] });
  });

  it("retains partial coverage without missing a later overload elsewhere", () => {
    const d = service();
    d.nodes.push({ ...d.nodes[1], id: "topic", stencil: "kafka.topic" }, { ...d.nodes[1], id: "down" });
    d.edges.push({ id: "feed", from: "in", to: "topic" }, { id: "other", from: "in", to: "down" });
    expect([...trafficHeadroom(d, run(d), { down: "down" })].at(-1)).toMatchObject({
      kind: "exceeded",
      traffic: 2.5,
      limits: [{ nodeId: "api" }],
      caveats: [
        { reason: "no-reader", nodeId: "topic" },
        { reason: "outage", nodeId: "down" },
      ],
    });
  });

  it("does not interpret a feedback loop or a missing reader as overload", () => {
    const d = service();
    d.edges.push({ id: "loop", from: "api", to: "api" });
    expect(last(d)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "nonconvergent" }] });
    d.edges.pop();
    d.nodes[1].stencil = "kafka.topic";
    expect(last(d)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "no-reader" }] });
  });

  it.each([false, true])("keeps looking past a paused group (another group active: %s)", (secondGroup) => {
    const d = service();
    d.nodes.push(
      { ...d.nodes[1], id: "topic", stencil: "kafka.topic", props: { partitions: 4 } },
      { ...d.nodes[1], id: "worker" },
    );
    d.edges.push(
      { id: "feed", from: "in", to: "topic" },
      { id: "read", from: "topic", to: "worker", props: { group: "work" } },
    );
    if (secondGroup) {
      d.nodes.push({ ...d.nodes[1], id: "audit", props: { latencyMs: 1, concurrency: 100 } });
      d.edges.push({ id: "audit-call", from: "topic", to: "audit", props: { group: "audit" } });
    }
    const plan = [...trafficHeadroom(d, run(d), { worker: "paused" })].at(-1);
    expect(plan).toMatchObject({
      kind: "exceeded",
      traffic: 2.5,
      limits: [{ nodeId: "api" }],
      caveats: [{ reason: "outage", nodeId: "worker" }],
    });
  });

  it("checks a gateway's connection pool even when service capacity is unlimited", () => {
    const d = waitingFixture();
    d.nodes[0].props!.ratePerSec = 10;
    d.nodes[1].stencil = "nginx";
    d.edges[1].props!.caller = { wait: "blocking", poolConnections: 1 };
    const gateway = planner.analyzePlanningCapacity(d, run(d)).nodes.caller;
    expect(gateway.waits?.poolCeiling).toBeLessThan(10);
    expect(last(d)).toMatchObject({ kind: "exceeded", traffic: 1, limits: [{ nodeId: "caller" }] });
  });

  it("finds a rule-only throttle on a router without a service ceiling and distinguishes 404s", () => {
    const table = structuredClone(ROUTING_TABLE);
    table.rules[1].quotas = [{ id: "rate", unit: "requests", amount: 100, windowMs: 1000, algorithm: "token-bucket" }];
    const d = routingFixture({ rate: 100, table });
    d.nodes[1].stencil = "nginx";
    for (const target of d.nodes.slice(2)) target.stencil = "postgres";
    expect(planner.analyzePlanningCapacity(d, run(d)).nodes.kong.capacity).toBe(Infinity);
    expect(last(d)).toEqual({
      kind: "exceeded",
      traffic: 1.5,
      caveats: [],
      limits: [
        { nodeId: "kong", label: "Gateway", routes: [{ routeId: "search-get", throttled: expect.closeTo(20) }] },
      ],
    });
    d.nodes[1].stencil = "kong";
    expect(last(d)).toMatchObject({
      kind: "exceeded",
      traffic: 1.5,
      limits: [{ nodeId: "kong", utilization: 1.2, routes: [{ routeId: "search-get" }] }],
    });
    d.nodes[1].props!.routeTable = { rules: [table.rules[0]] };
    expect(last(d)).toMatchObject({
      kind: "unavailable",
      caveats: [
        { reason: "route-rejected", nodeId: "kong" },
        { reason: "unknown-capacity", nodeId: "kong" },
      ],
    });
  });

  it("matches fresh full plans with the effective workload, live status and fixed ready fleet", () => {
    const d = service();
    d.planning = { revision: "p3-a1" };
    const sim = freePlaySimulation(d, {
      rates: { in: 15 },
      traffic: 1.13,
      capacity: 3,
      props: { api: { resources: resourceLesson(), latencyMs: 20 } },
    });
    sim.setup!.status = { api: "down" };
    const before = structuredClone(sim);
    expect(last(d, sim)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "outage" }] });
    const status = { api: "up" } as const;
    expect([...trafficHeadroom(d, sim, status, { api: 0 })]).toMatchObject([
      { kind: "unavailable", caveats: [{ reason: "zero-capacity", nodeId: "api" }] },
    ]);
    const readyReplicas = { api: 2 };
    const expected = [1.13, ...TRAFFIC_STOPS.filter((m) => m > 1.13)].find((traffic) => {
      const copy = structuredClone(sim);
      copy.multipliers!.traffic = traffic;
      const plan = planner.analyzePlanningCapacity(d, copy, { status, readyReplicas });
      return plan.nodes.api.offered > plan.nodes.api.capacity;
    });
    expect(expected).toBe(4);
    expect([...trafficHeadroom(d, sim, status, readyReplicas)].at(-1)).toMatchObject({
      kind: "exceeded",
      traffic: expected,
      limits: [{ nodeId: "api" }],
    });
    expect(sim).toEqual(before);
  });
});
