import { describe, expect, it } from "vitest";
import { autoscalingFixture } from "../lab/autoscalingFixture";
import { cacheFixture } from "../lab/cacheFixture";
import { waitingFixture } from "../lab/waitingFixture";
import { cacheRuntime } from "./cache/cacheRuntime";
import { createEngine } from "./engine";

describe("readouts module boundary", () => {
  it("reads current replaceable roots across checkpoint restore, faults, routes and scale edits", () => {
    const diagram = waitingFixture();
    diagram.planning = {
      revision: "p3-w2",
      requestRoutes: [{ id: "score", address: { method: "POST", path: "/score" } }],
    };
    diagram.edges[1].props = {
      travelMs: 30,
      networkDelayMs: 20,
      requestRouteId: "score",
      caller: {
        wait: "blocking",
        deadlineMs: 60,
        poolConnections: 2,
        retry: { maxAttempts: 2, backoffMs: 20, strategy: "fixed", retryOn: ["timeout", "transient"] },
      },
    };
    const engine = createEngine({ seed: 11, scale: 2 });
    engine.load(diagram);
    engine.setLatencySinceFault(true);
    engine.inject("source", 6, { routeId: "score" });
    engine.step(40);
    const token = engine.checkpoint();

    const observe = () => {
      const frame = engine.frame();
      return {
        frame,
        snapshot: engine.snapshot(),
        effectiveProps: engine.effectiveProps("caller"),
        threadUsage: engine.threadUsage("caller"),
        lostTotal: engine.lostTotal(),
        queuedCalls: engine.queuedCalls("call"),
        timeoutLosses: engine.timeoutLosses(new Set(["call"])),
        metrics: {
          system: engine.measure({ system: "inSystem" }),
          p50: engine.measure({ node: "caller", field: "p50" }),
          p95: engine.measure({ node: "caller", field: "p95" }),
          inFlight: engine.measure({ node: "caller", field: "inFlight" }),
          timedOut: engine.measure({ node: "caller", field: "timedOut" }),
          retried: engine.measure({ node: "caller", field: "retried" }),
          shortCircuited: engine.measure({ node: "caller", field: "shortCircuited" }),
          amplification: engine.measure({ node: "caller", field: "amplification" }),
          goodput: engine.measure({ node: "caller", field: "goodput" }),
          threadsWaiting: engine.measure({ node: "caller", field: "threadsWaiting" }),
          threadsBusy: engine.measure({ node: "caller", field: "threadsBusy" }),
          backlog: engine.measure({ node: "caller", field: "backlog" }),
          processed: engine.measure({ node: "caller", field: "processed" }),
          dropped: engine.measure({ node: "caller", field: "dropped" }),
        },
      };
    };

    const suffix = () => {
      engine.step(30);
      engine.setFault({ kind: "node", node: "partner", down: true });
      engine.step(40);
      const mid = structuredClone(observe());
      engine.setScale(4);
      engine.setFault({ kind: "node", node: "partner", down: false });
      engine.step(200);
      const end = structuredClone(observe());
      return { mid, end };
    };

    const expected = suffix();
    expect(expected.mid.frame.faults).toEqual([{ kind: "node", node: "partner", down: true }]);
    expect(expected.mid.frame.routes?.score.sent).toBeGreaterThan(0);
    expect(expected.end.frame.scale).toBe(4);
    expect(expected.end.lostTotal).toBeGreaterThan(0);
    expect(expected.end.metrics.retried).toBeGreaterThan(0);

    for (let replay = 0; replay < 2; replay++) {
      engine.restore(token);
      expect(suffix()).toEqual(expected);
    }
  });

  it("keeps fleet, replica page and replica bounds aligned after capacity multiplier changes and restore", () => {
    const diagram = autoscalingFixture();
    const engine = createEngine({ seed: 3 });
    engine.load(diagram);
    engine.inject("source", 10);
    engine.step(20);
    const token = engine.checkpoint();

    const observe = () => ({
      fleet: engine.fleet("worker"),
      page: engine.replicaPage("worker", 0),
      bounds: engine.replicaBounds("worker"),
      frame: engine.frame(),
    });

    const suffix = () => {
      engine.setCapacityMultiplier(2);
      engine.step(50);
      return structuredClone(observe());
    };

    const expected = suffix();
    expect(expected.bounds?.multiplier).toBe(2);
    expect(expected.fleet).toBeDefined();
    expect(expected.page.length).toBeGreaterThan(0);

    engine.restore(token);
    expect(engine.replicaBounds("worker")?.multiplier).toBe(1);
    expect(suffix()).toEqual(expected);
  });

  it("measures cache readouts, item observation and broker group lag across restore", () => {
    const diagram = cacheFixture();
    diagram.nodes[1].props!.cache = {
      rules: [],
      default: { ttlMs: 1000, keys: 1, popularity: "even", coalesce: true },
    };
    const engine = createEngine({ seed: 7, scale: 2 });
    engine.load(diagram, cacheRuntime.plan(diagram));
    engine.inject("source", 10, { type: "Page" });
    engine.step(200);
    const token = engine.checkpoint();

    const observe = () => ({
      originFetches: engine.measure({ node: "cache", field: "originFetches" }),
      itemFetches: engine.measure({ node: "cache", field: "itemFetches" }),
      hitRatio: engine.measure({ node: "cache", field: "hitRatio" }),
      originOffload: engine.measure({ node: "cache", field: "originOffload" }),
      p95: engine.measure({ node: "cache", field: "p95" }),
      observed: engine.observeCacheItem("cache", "", 1),
    });

    const suffix = () => {
      engine.inject("source", 10, { type: "Page" });
      engine.step(400);
      return structuredClone(observe());
    };

    const expected = suffix();
    expect(expected.originFetches).toBeGreaterThan(0);
    expect(expected.itemFetches).toBeGreaterThanOrEqual(0);

    engine.restore(token);
    expect(suffix()).toEqual(expected);

    const queueDiagram = waitingFixture();
    queueDiagram.nodes[0].stencil = "kafka.topic";
    queueDiagram.edges[0].kind = "async";
    queueDiagram.edges[0].props = { travelMs: 10, group: "consumers" };
    engine.load(queueDiagram);
    engine.setNodeStatus("caller", "paused");
    engine.inject("source", 5);
    engine.step(50);
    expect(engine.measure({ node: "source", field: "lag", group: "consumers" })).toBeGreaterThan(0);
    expect(engine.measure({ node: "source", field: "lag" })).toBe(
      engine.measure({ node: "source", field: "lag", group: "consumers" }),
    );
  });
});
