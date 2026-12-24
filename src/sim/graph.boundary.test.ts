import { describe, expect, it } from "vitest";
import { autoscalingFixture } from "../lab/autoscalingFixture";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import { cacheFixture } from "../lab/cacheFixture";
import { deliveryPolicyFixture } from "../lab/deliveryPolicyFixture";
import { breakerFixture, resilienceFixture, sheddingFixture } from "../lab/resilienceFixture";
import { routingFixture, routingOverlapFixture } from "../lab/routingFixture";
import { waitingFixture } from "../lab/waitingFixture";
import type { CacheTable } from "../model/caching";
import type { DiagramFile } from "../model/types";
import type { RouteTable } from "../model/requestRouting";
import { cacheRuntime } from "./cache/cacheRuntime";
import { createEngine, randomDraws, seedEngine } from "./engine";
import { assertLedgerInvariants, assertResourceInvariants } from "./resourceInvariants";
import type { SimEngine } from "./types";

const load = (engine: SimEngine, diagram: DiagramFile) => engine.load(diagram, cacheRuntime.plan(diagram));

/** Plays ordinary traffic and returns everything the graph's counters and settings can change. */
function play(engine: SimEngine, ms = 1500) {
  engine.setTraffic(true);
  const frames = [];
  for (let at = 0; at < ms; at += 250) {
    engine.step(250);
    frames.push(structuredClone(engine.frame()));
  }
  return { frames, snapshot: structuredClone(engine.snapshot()), draws: randomDraws(engine) };
}

/** A cache keeps its worst herd as a record across resets, so a replay may already show it. */
const withoutHerd = (run: ReturnType<typeof play>) =>
  JSON.parse(JSON.stringify(run, (key, value) => (key === "peakHerd" ? undefined : value)));

/** Three healthy targets and no route table: the gateway keeps a round-robin position. */
function turnsFixture(): DiagramFile {
  const diagram = routingFixture();
  delete diagram.nodes[1].props!.routeTable;
  return diagram;
}

const fixtures: [string, () => DiagramFile][] = [
  ["routes and mixes", () => routingFixture()],
  ["filters and a down node", routingOverlapFixture],
  ["a gateway taking turns", turnsFixture],
  ["retries", resilienceFixture],
  ["breakers", breakerFixture],
  ["bounded queues", sheddingFixture],
  ["broker groups and dead letters", deliveryPolicyFixture],
  ["fleets", autoscalingFixture],
  ["read-through caches", cacheFixture],
  ["cache-aside", cacheAsideFixture],
];

describe("graph module boundary", () => {
  it.each(fixtures)("reset empties every counter of a used graph: %s", (_, fixture) => {
    const used = createEngine({ seed: 5 });
    load(used, fixture());
    const first = play(used);
    expect(Object.values(first.snapshot.nodes).some((node) => node.processed > 0)).toBe(true);
    used.reset();
    expect(withoutHerd(play(used))).toEqual(withoutHerd(first));
  });

  it.each(fixtures)("loading over another diagram leaves none of its settings behind: %s", (_, fixture) => {
    const fresh = createEngine({ seed: 5 });
    load(fresh, fixture());
    const reused = createEngine({ seed: 5 });
    for (const previous of [breakerFixture, cacheAsideFixture, () => routingFixture()]) {
      load(reused, previous());
      play(reused, 250);
    }
    load(reused, fixture());
    expect(play(reused)).toEqual(play(fresh));
  });

  it("compiles route edits against the live clock and restored admission", () => {
    const table = (edgeId: string, amount: number): RouteTable => ({
      rules: [
        {
          id: "all",
          match: { path: { kind: "prefix", value: "/" } },
          targets: [{ edgeId, weight: 1 }],
          quotas: [{ id: "q", unit: "requests", amount, windowMs: 1000, algorithm: "token-bucket" }],
        },
      ],
    });
    const engine = createEngine({ seed: 3 });
    load(engine, routingFixture({ table: table("kong-orders", 5) }));
    engine.inject("app", 5, { routeId: "orders-post" });
    engine.step(800);
    expect(engine.snapshot().nodes.orders.processed).toBe(5);
    const token = engine.checkpoint();
    const suffix = () => {
      engine.setNodeProps("kong", { routeTable: table("kong-search", 10) });
      engine.inject("app", 20, { routeId: "orders-post" });
      engine.step(100);
      return structuredClone(engine.snapshot());
    };
    const expected = suffix();
    // The empty bucket refilled at its old rate until the edit: about 4 of 5, not 8 of 10.
    expect(expected.nodes.search.processed).toBe(4);
    expect(expected.nodes.kong.rejected).toBe(16);
    for (let replay = 0; replay < 2; replay++) {
      engine.restore(token);
      expect(suffix()).toEqual(expected);
    }
  });

  it("starts classifying outcomes when a cache edit first makes an edge retry", () => {
    const diagram = cacheFixture();
    // A store calls its origin only while it caches, so the edit makes the edge a call.
    diagram.nodes[1].stencil = "generic.cache";
    const settings = diagram.nodes[1].props!.cache as CacheTable;
    delete diagram.nodes[1].props!.cache;
    diagram.nodes[2].stencil = "generic.service";
    diagram.nodes[2].props!.failureRate = 1;
    diagram.edges[1].props!.caller = {
      retry: { maxAttempts: 2, backoffMs: 20, strategy: "fixed", retryOn: ["transient"] },
    };
    const engine = createEngine({ seed: 3 });
    load(engine, diagram);
    engine.setTraffic(true);
    engine.step(500);
    expect(engine.measure({ node: "cache", field: "retried" })).toBe(0);
    const token = engine.checkpoint();
    const suffix = () => {
      engine.setNodeProps("cache", { cache: settings });
      return play(engine);
    };
    const expected = suffix();
    expect(engine.measure({ node: "cache", field: "retried" })).toBeGreaterThan(0);
    engine.restore(token);
    expect(suffix()).toEqual(expected);
  });

  // Pools, retries, a breaker and a traffic mix together, through a live scale recount and a mix edit.
  it("keeps scale recounts, mix edits and the retry cap notice consistent across restore and reset", () => {
    const diagram = waitingFixture();
    diagram.planning = {
      revision: "p3-w2",
      requestRoutes: [
        { id: "fast", address: { method: "GET", path: "/fast" } },
        { id: "slow", address: { method: "POST", path: "/slow" } },
      ],
    };
    const mix = (fast: number, slow: number) => ({
      mode: "shares" as const,
      entries: [
        { routeId: "fast", share: fast },
        { routeId: "slow", share: slow },
      ],
    });
    diagram.nodes[0].props = { ratePerSec: 20, trafficMix: mix(0.6, 0.4) };
    diagram.edges[1].props = {
      travelMs: 30,
      networkDelayMs: 20,
      caller: {
        wait: "blocking",
        deadlineMs: 50,
        poolConnections: 1,
        retry: { maxAttempts: 12, backoffMs: 10, strategy: "fixed", retryOn: ["timeout", "transient"] },
        breaker: { minimumCalls: 2, openMs: 200 },
      },
    };
    const engine = createEngine({
      seed: 19,
      scale: 2,
      verifyLedger: assertLedgerInvariants,
      verifyResources: assertResourceInvariants,
    });
    const capped = () => engine.snapshot().events.filter((e) => e.text.includes("Retries capped at 10")).length;
    engine.load(diagram);
    expect(capped()).toBe(1);
    engine.inject("source", 6);
    engine.step(40);
    const token = engine.checkpoint();
    const suffix = () => {
      engine.setScale(4);
      engine.setNodeProps("source", { trafficMix: mix(0, 1) });
      engine.inject("source", 4);
      return play(engine, 500);
    };
    const expected = suffix();
    expect(expected.snapshot.routes!.fast.sent).toBeGreaterThan(0);
    expect(expected.snapshot.routes!.slow.sent).toBeGreaterThan(0);
    for (let replay = 0; replay < 2; replay++) {
      engine.restore(token);
      expect(suffix()).toEqual(expected);
    }
    engine.reset();
    expect(capped()).toBe(1);
    expect(engine.snapshot()).toMatchObject({ time: 0, inSystem: 0, nodes: { caller: { processed: 0 } } });
    expect(engine.snapshot().routes!.fast).toEqual({ sent: 0, rejected: 0, completed: 0 });

    // Injections take turns through the mix, and the last run stops with the pool in use: neither may carry over.
    engine.setNodeProps("source", { trafficMix: mix(0.6, 0.4) });
    const rerun = () => {
      engine.reset();
      engine.inject("source", 1);
      return play(engine, 500);
    };
    const first = rerun();
    expect(rerun()).toEqual(first);
  });

  it("reconfigures one cache in place across restore", () => {
    const engine = createEngine({ seed: 13, scale: 2 });
    load(engine, cacheFixture());
    engine.setTraffic(true);
    engine.step(100);
    const token = engine.checkpoint();
    const suffix = () => {
      engine.setNodeProps("cache", { cache: { rules: [], default: { ttlMs: 100, keys: 20, popularity: "even" } } });
      return play(engine);
    };
    const unedited = play(engine);
    engine.restore(token);
    const expected = suffix();
    expect(expected).not.toEqual(unedited);
    engine.restore(token);
    expect(suffix()).toEqual(expected);
  });

  it("compiles caches with the current seed and scale", () => {
    const run = (prepare: (engine: SimEngine) => void, seed: number, scale: number) => {
      const engine = createEngine({ seed, scale });
      const diagram = cacheFixture();
      diagram.nodes[1].props!.cache = { rules: [], default: { ttlMs: 1000, keys: 200, popularity: "typical" } };
      load(engine, diagram);
      prepare(engine);
      return play(engine);
    };
    const fresh = run(() => {}, 9, 4);
    expect(run(() => {}, 2, 4)).not.toEqual(fresh);
    expect(run(() => {}, 9, 1)).not.toEqual(fresh);
    expect(run((engine) => engine.setScale(4), 9, 1)).toEqual(fresh);
    const reseeded = run(
      (engine) => {
        seedEngine(engine, 9);
        engine.reset();
      },
      2,
      4,
    );
    expect(reseeded).toEqual(fresh);
  });
});
