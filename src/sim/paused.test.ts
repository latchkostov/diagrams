import fc from "fast-check";
import { expect, it } from "vitest";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import { fallbackFixture } from "../lab/fallbackFixture";
import { resourceLesson } from "../model/autoscalingLessons";
import type { DiagramFile } from "../model/types";
import { propertyRuns } from "../test/fastCheck";
import { createEngine } from "./engine";
import "./cache/cacheRuntime";
import { assertResilienceInvariants } from "./resilienceInvariants";
import { assertLedgerInvariants, assertOutcomeInvariants } from "./resourceInvariants";
import type { SimEngine } from "./types";

function start(d: DiagramFile, scale = 1) {
  const e = createEngine({
    scale,
    seed: 7,
    maxParticles: 0,
    verifyResilience: assertResilienceInvariants,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
  });
  const rates = { "": { rate: 5000, fetchMs: 100 } };
  e.load(d, { cache: rates, cache2: rates });
  return e;
}

function replay(e: SimEngine, node = "service") {
  const cp = e.checkpoint();
  const finish = () => {
    e.setNodeStatus(node, "up");
    e.step(3000);
    const result = e.snapshot();
    expect(result.inSystem).toBe(0);
    return result;
  };
  const result = finish();
  e.restore(cp);
  expect(finish()).toEqual(result);
  return result;
}

function shared(latencyMs: number) {
  const d = cacheAsideFixture();
  d.nodes[2].props = {
    latencyMs: 0,
    jitter: 0,
    cache: { rules: [], default: { ttlMs: 60000, keys: 1, coalesce: true } },
  };
  d.nodes[3].props!.latencyMs = latencyMs;
  return d;
}

const runs = { numRuns: propertyRuns(40) };
const scale = fc.constantFrom(1, 10);
const latency = fc.integer({ min: 120, max: 240 });

it("drop-oldest cannot narrow an attempt after its deadline reaches the paused caller", () => {
  fc.assert(
    fc.property(fc.integer({ min: 11, max: 19 }), fc.integer({ min: 50, max: 90 }), (limit, pause) => {
      const d = fallbackFixture({
        deadlineMs: 50,
        retry: { maxAttempts: 2, backoffMs: 100, strategy: "fixed", retryOn: ["timeout"] },
      });
      d.nodes[2].props = { concurrency: 10, jitter: 0, latencyMs: 500, queue: { limit, whenFull: "drop-oldest" } };
      const e = start(d, 10);
      e.inject("reviews", 1);
      e.step(10);
      e.inject("page", 1);
      e.step(20);
      e.setNodeStatus("page", "paused");
      e.step(pause);
      e.inject("reviews", 1);
      e.step(10);
      const s = replay(e, "page");
      expect(s.edges.call.calls).toMatchObject({ retried: 1, attempts: 2, timedOut: 2 });
      expect(s.nodes.page.processed).toBe(1);
    }),
    { ...runs, examples: [[15, 50]] },
  );
});

it("a held fill cannot complete a reader on an expired replica", () => {
  fc.assert(
    fc.property(latency, fc.integer({ min: 30, max: 50 }), (ms, gap) => {
      const d = shared(ms);
      Object.assign(d.nodes[1].props!, {
        replicas: 2,
        concurrency: 1,
        resources: {
          ...resourceLesson(),
          cpuMsPerMessage: 5,
          terminationGraceMs: 0,
          startup: { delayMs: 0, jitterFraction: 0 },
        },
      });
      const e = start(d);
      e.setFault({ kind: "purge", node: "cache", mode: "hard" });
      e.inject("source", 1);
      e.step(gap);
      e.inject("source", 1);
      e.step(50);
      expect(e.observeCacheItem("cache", "", 1)!.waiting).toBe(1);
      e.setNodeStatus("service", "paused");
      e.step(300);
      e.setNodeProps("service", { replicas: 1 });
      const s = replay(e);
      expect(s.nodes.service).toMatchObject({ processed: 1, failed: 1 });
    }),
    { ...runs, examples: [[150, 40]] },
  );
});

it("a waiting reader still owns its own held fill for a second cache", () => {
  fc.assert(
    fc.property(latency, scale, fc.integer({ min: 1, max: 3 }), latency, (ms, at, count, other) => {
      const d = shared(ms);
      d.nodes.push({ ...structuredClone(d.nodes[2]), id: "cache2" }, { ...structuredClone(d.nodes[3]), id: "db2" });
      d.nodes.at(-1)!.props!.latencyMs = other;
      d.edges.push(
        { ...d.edges[1], id: "lookup2", to: "cache2" },
        { ...d.edges[2], id: "fetch2", to: "db2", props: { caller: { wait: "blocking", onMiss: "lookup2" } } },
      );
      const e = start(d, at);
      for (const node of ["cache", "cache2"]) e.setFault({ kind: "purge", node, mode: "hard" });
      e.inject("source", 1);
      e.step(1000);
      e.setFault({ kind: "purge", node: "cache", mode: "hard" });
      e.inject("source", 1);
      e.step(40);
      e.setFault({ kind: "purge", node: "cache2", mode: "hard" });
      e.inject("source", count);
      e.step(40);
      e.setNodeStatus("service", "paused");
      e.step(400);
      const s = replay(e);
      for (const id of ["cache", "cache2"]) expect(s.nodes[id].cache).toMatchObject({ fills: 2, fetches: 2 });
      expect(s.nodes.service.processed).toBe(count + 2);
    }),
    { ...runs, examples: [[150, 1, 1, 150]] },
  );
});

it("a held failure denied retry budget and a delayed miss run in arrival order", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 100, max: 200 }),
      scale,
      fc.integer({ min: 1, max: 3 }),
      fc.boolean(),
      (ms, at, count, failureFirst) => {
        const d = shared(100);
        d.nodes[2].props!.latencyMs = ms;
        d.edges[2].props = {
          networkDelayMs: failureFirst ? 20 : 130,
          caller: {
            wait: "blocking",
            onMiss: "lookup",
            retry: {
              maxAttempts: 2,
              backoffMs: 100,
              strategy: "fixed",
              retryOn: ["transient"],
              budget: { percent: 0, minPerSec: 0 },
            },
          },
        };
        const e = start(d, at);
        e.setFault({ kind: "purge", node: "cache", mode: "hard" });
        e.setNodeStatus("database", "down");
        e.inject("service", count);
        e.step(20);
        e.setNodeProps("cache", { latencyMs: 0 });
        e.inject("service", 1);
        e.step(40);
        expect(e.snapshot().nodes.cache.cache!.fetches).toBe(1);
        e.setNodeStatus("service", "paused");
        e.step(600);
        e.setNodeStatus("database", "up");
        const s = replay(e);
        expect(s.nodes.service).toMatchObject({
          processed: failureFirst ? count : 0,
          failed: failureFirst ? 1 : count + 1,
        });
        expect(s.nodes.cache.cache).toMatchObject({ fills: failureFirst ? 1 : 0, fetches: failureFirst ? 2 : 1 });
        expect(s.edges.fetch.calls!.budgetDenied).toBeCloseTo(1 / at, 6);
      },
    ),
    {
      ...runs,
      examples: [
        [100, 1, 1, true],
        [100, 1, 1, false],
      ],
    },
  );
});
