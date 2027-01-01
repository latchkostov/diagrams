import { watchCheckpoints } from "../test/checkpointProbe";
import { describe, expect, it } from "vitest";
import type { CacheTable } from "../model/caching";
import type { DiagramFile } from "../model/types";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import { cacheFixture } from "../lab/cacheFixture";
import { fallbackFixture } from "../lab/fallbackFixture";
import { createEngine } from "./engine";
import "./cache/cacheRuntime";
import { assertResilienceInvariants } from "./resilienceInvariants";
import { assertLedgerInvariants, assertOutcomeInvariants } from "./resourceInvariants";
import type { EdgeSimProps, NodeSimProps, SimEngine } from "./types";
import { realSnapshot } from "./units";

type Caller = NonNullable<EdgeSimProps["caller"]>;
const start = (d: DiagramFile, scale = 1, rates?: Parameters<SimEngine["load"]>[1]) => {
  const e = createEngine({
    seed: 7,
    scale,
    maxParticles: 0,
    traceHistory: 50,
    verifyResilience: assertResilienceInvariants,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
  });
  e.load(d, rates);
  return e;
};
const read = (e: SimEngine) => realSnapshot(e.snapshot());
const node = (d: DiagramFile, id: string) => d.nodes.find((n) => n.id === id)!;
const props = (d: DiagramFile, id: string) => node(d, id).props as NodeSimProps;
const callerOf = (d: DiagramFile, id: string) =>
  (d.edges.find((e) => e.id === id)!.props as unknown as { caller: Caller }).caller;
const call = (e: SimEngine, id = "call") => read(e).edges[id].calls!;
const dropped = (e: SimEngine) =>
  Object.fromEntries(
    Object.values(read(e).nodes)
      .filter((n) => n.dropped)
      .map((n) => [n.id, n.dropped]),
  );
/** The fixture's page also calls Prices, without a fallback. */
const withPrices = (d = fallbackFixture()) => {
  d.nodes.push({ ...structuredClone(node(d, "reviews")), id: "price", label: "Prices" });
  d.edges.push({ id: "price-call", from: "page", to: "price", kind: "sync", props: { travelMs: 10 } });
  return d;
};

describe("work dropped below a fallback is lost only when its caller's own work fails", () => {
  it("drops that come after the caller timed out, answered and moved on", () => {
    const d = fallbackFixture({ deadlineMs: 50 });
    Object.assign(props(d, "reviews"), { latencyMs: 200, failureRate: 1 });
    const e = start(d);
    e.inject("source", 10);
    e.step(100);
    expect(read(e).nodes.source).toMatchObject({ processed: 10, degraded: 10 });
    e.step(1000);
    expect(read(e).nodes.reviews.failed).toBe(10);
    expect([e.lostTotal(), dropped(e)]).toEqual([0, {}]);
  });

  it("a caller that fails for another reason answers for nothing", () => {
    const e = start(withPrices());
    e.setNodeStatus("reviews", "down");
    e.setNodeStatus("price", "down");
    e.inject("source", 10);
    e.step(1000);
    expect(read(e).nodes.page).toMatchObject({ processed: 0, failed: 10 });
    expect(dropped(e)).toEqual({ reviews: 10, price: 10, page: 10, source: 10 });
    expect(e.lostTotal()).toBe(40);
  });

  it("and neither does one that goes down after its fallbacks answered", () => {
    const e = start(fallbackFixture({ wait: "non-blocking", replyMs: 400 }));
    e.setNodeStatus("reviews", "down");
    e.inject("source", 10);
    e.step(150);
    expect(read(e).edges.call.calls!.fallback).toBe(10);
    e.setNodeStatus("page", "down");
    e.step(1000);
    expect(read(e).nodes.page).toMatchObject({ processed: 0, failed: 10 });
    expect(dropped(e)).toEqual({ reviews: 10, page: 10, source: 10 });
  });

  it("a failed caller's own caller can still answer for all of it", () => {
    const d = withPrices();
    d.edges[0].props = { travelMs: 10, caller: { fallback: {} } };
    const e = start(d);
    e.setNodeStatus("reviews", "down");
    e.setNodeStatus("price", "down");
    e.inject("source", 10);
    e.step(1000);
    expect(read(e).nodes.source).toMatchObject({ processed: 10, degraded: 10 });
    expect([e.lostTotal(), dropped(e)]).toEqual([0, {}]);
  });

  it("an attempt that failed before a successful retry lost nothing either", () => {
    const d = fallbackFixture({
      retry: { maxAttempts: 3, backoffMs: 200, strategy: "fixed", jitter: 0, retryOn: ["transient"] },
    });
    const e = start(d);
    e.setNodeStatus("reviews", "down");
    e.inject("source", 10);
    e.step(150);
    // Undecided while the page still works on it: neither lost nor made good yet.
    expect(e.lostTotal()).toBe(0);
    e.setNodeStatus("reviews", "up");
    e.step(1000);
    expect(read(e).edges.call.calls).toMatchObject({ succeeded: 10, fallback: 0 });
    expect(e.lostTotal()).toBe(0);
  });

  it("work handed on without waiting is nobody's to answer for", () => {
    const d = fallbackFixture();
    d.nodes.push({ id: "audit", stencil: "generic.service", label: "Audit", x: 900, y: 100, props: {} });
    d.edges.push({ id: "log", from: "reviews", to: "audit", kind: "async", props: { travelMs: 10 } });
    const e = start(d);
    e.setNodeStatus("audit", "down");
    e.inject("source", 10);
    e.step(1000);
    expect(read(e).nodes.source).toMatchObject({ processed: 10 });
    expect(dropped(e)).toEqual({ audit: 10 });
  });

  it("traffic sent straight to the dependency is lost, beside answered pages", () => {
    const d = fallbackFixture();
    d.edges.push({ id: "direct", from: "source", to: "reviews", kind: "sync", props: { travelMs: 10 } });
    const e = start(d);
    e.setNodeStatus("reviews", "down");
    e.inject("source", 30);
    e.step(1000);
    expect(dropped(e)).toEqual({ reviews: 30, source: 30 });
  });

  it("a consumer's redelivered message loses what its failed deliveries dropped, not what its last one did", () => {
    const d = withPrices();
    node(d, "source").stencil = "generic.queue";
    d.edges[0] = { id: "visit", from: "source", to: "page", props: { travelMs: 10 } };
    const e = start(d);
    e.setNodeStatus("reviews", "down");
    e.setNodeStatus("price", "down");
    e.inject("source", 1);
    e.step(65);
    e.setNodeStatus("price", "up");
    e.step(3000);
    const s = read(e);
    expect(s.nodes.page.processed).toBe(1);
    expect(s.nodes.reviews.failed).toBe(s.nodes.page.failed + 1);
    expect(s.nodes.reviews.dropped).toBe(s.nodes.page.failed);
  });
});

describe("a fetch several readers share is lost unless every reader was answered", () => {
  const readThrough = () => {
    const d = cacheFixture();
    (props(d, "cache").cache as CacheTable) = { rules: [], default: { ttlMs: 60000, keys: 1, coalesce: true } };
    const origin = d.edges[1].to;
    const page = { id: "page", stencil: "generic.service", label: "Page", x: 100, y: 0, props: { latencyMs: 10 } };
    d.nodes.push(page);
    d.edges[0].to = "page";
    d.edges.push({
      id: "read",
      from: "page",
      to: "cache",
      kind: "sync",
      props: { travelMs: 10, caller: { fallback: {} } },
    });
    return { d, origin };
  };
  it.each([1, 10])("read-through, scale %i", (scale) => {
    const { d, origin } = readThrough();
    const e = start(d, scale);
    e.setNodeStatus(origin, "down");
    e.inject("source", 5);
    e.step(2000);
    expect(read(e).nodes.source).toMatchObject({ processed: 5 * scale, degraded: 5 * scale });
    expect([e.lostTotal(), dropped(e)]).toEqual([0, {}]);
  });
  it("read-through with one kind of reader left unanswered", () => {
    const { d, origin } = readThrough();
    d.nodes.push({ ...structuredClone(node(d, "page")), id: "other", label: "Other" });
    d.edges.push({ ...structuredClone(d.edges[0]), id: "input2", to: "other" });
    d.edges.push({ id: "read2", from: "other", to: "cache", kind: "sync", props: { travelMs: 10 } });
    const e = start(d);
    e.setNodeStatus(origin, "down");
    e.inject("source", 5);
    e.step(2000);
    // The five pages answered; the other five, and the fetches they shared, are lost.
    expect(read(e).nodes.page).toMatchObject({ processed: 5, degraded: 5 });
    const { [origin]: fetches, ...rest } = dropped(e);
    expect(fetches).toBe(read(e).edges.fetch.calls!.failed);
    expect(rest).toEqual({ cache: 5, other: 5, source: 5 });
  });

  const twoReaders = (mine: Caller, theirs: Caller) => {
    const d = cacheAsideFixture();
    (props(d, "cache").cache as CacheTable).default = { ttlMs: 60000, keys: 1, coalesce: true };
    Object.assign(callerOf(d, "fetch"), mine);
    d.nodes.push({ ...structuredClone(node(d, "service")), id: "other", label: "Search" });
    d.edges.push(
      { ...structuredClone(d.edges[0]), id: "input2", to: "other" },
      { ...structuredClone(d.edges[1]), id: "lookup2", from: "other" },
      {
        ...structuredClone(d.edges[2]),
        id: "fetch2",
        from: "other",
        props: { travelMs: 10, caller: { wait: "blocking", onMiss: "lookup2", ...theirs } },
      },
    );
    return d;
  };
  it("a shared reader releases its thread while a non-blocking sibling is still running", () => {
    const d = twoReaders({}, {});
    d.nodes.push({ ...structuredClone(node(d, "database")), id: "slow", props: { latencyMs: 500, jitter: 0 } });
    d.edges.push({
      id: "sibling",
      from: "other",
      to: "slow",
      kind: "sync",
      props: { caller: { wait: "non-blocking" } },
    });
    const e = start(d);
    e.inject("source", 1);
    e.step(60);
    expect(e.observeCacheItem("cache", "", 1)?.waiting).toBe(1);
    e.step(150);
    expect(e.snapshot().nodes.other.processed).toBe(0);
    expect(e.threadUsage("other")!.waiting).toBe(0);
    e.step(1000);
    expect(read(e).nodes.other.processed).toBe(1);
    expect(read(e).inSystem).toBe(0);
  });

  it.each([1, 10])("a shared reader times out independently without a second origin call, scale %i", (scale) => {
    const d = twoReaders(
      {},
      {
        deadlineMs: 50,
        poolConnections: 1,
        breaker: {},
        retry: { maxAttempts: 2, strategy: "fixed", backoffMs: 10, retryOn: ["timeout"] },
        fallback: { latencyMs: 30 },
      },
    );
    props(d, "database").latencyMs = 300;
    const e = start(d, scale, { cache: { "": { rate: 5000, fetchMs: 300 } } });
    e.setFault({ kind: "purge", node: "cache", mode: "hard" });
    e.inject("source", 3);
    e.step(60);
    const cp = e.checkpoint();
    const finish = () => {
      e.step(50);
      expect(e.observeCacheItem("cache", "", 1)?.waiting).toBe(3 * scale - 1);
      expect(read(e).edges.fetch2.calls).toMatchObject({ held: 3 * scale, inFlight: 0 });
      e.step(50);
      expect(read(e).nodes.other).toMatchObject({ processed: 3 * scale, degraded: 3 * scale });
      expect(e.fallbackCalls("other")).toBe(3); // Sampled dots.
      expect(e.threadUsage("other")!.waiting).toBe(0);
      expect(read(e).nodes.service.processed).toBe(0);
      e.step(500);
      return read(e);
    };
    const s = finish();
    expect(s.inSystem).toBe(0);
    expect(s.nodes.cache.cache).toMatchObject({ fills: 1, fetches: 1 });
    expect(s.edges.fetch2.calls).toMatchObject({ attempts: 0, failed: 0, retried: 0, fallback: 0, held: 0, late: 0 });
    expect(s.nodes.source).toMatchObject({ processed: 3 * scale, degraded: 3 * scale });
    expect(e.lostTotal()).toBe(0);
    e.restore(cp);
    expect(finish()).toEqual(s);
  });

  it("the fetch owner can retry after readers on the same connection have timed out", () => {
    const d = cacheAsideFixture();
    (props(d, "cache").cache as CacheTable).default!.coalesce = true;
    Object.assign(callerOf(d, "fetch"), {
      deadlineMs: 50,
      retry: { maxAttempts: 2, strategy: "fixed", backoffMs: 100, retryOn: ["timeout"] },
    });
    const e = start(d);
    e.inject("source", 3);
    e.step(150);
    expect(read(e).nodes.service.failed).toBe(2);
    expect(e.observeCacheItem("cache", "", 1)?.waiting).toBe(0);
    e.setNodeProps("database", { latencyMs: 10 });
    e.step(500);
    expect(read(e).inSystem).toBe(0);
    expect(read(e).nodes.service).toMatchObject({ failed: 2, processed: 1 });
    expect(call(e, "fetch")).toMatchObject({ requests: 1, retried: 1, timedOut: 1, late: 1, succeeded: 1 });
    expect(read(e).nodes.cache.cache!.fills).toBe(1);
  });

  it("only the remaining origin of a shared reader takes the fill while its sibling falls back", () => {
    const d = twoReaders({}, { deadlineMs: 50, fallback: { latencyMs: 200 } });
    d.edges.push({
      ...d.edges.at(-1)!,
      id: "third",
      props: { caller: { wait: "blocking", onMiss: "lookup2", deadlineMs: 200 } },
    });
    const e = start(d);
    e.inject("source", 1);
    e.step(200);
    expect(read(e).nodes.other.processed).toBe(0);
    expect(read(e).nodes.service.processed).toBe(1);
    e.step(200);
    expect(read(e).nodes.other).toMatchObject({ processed: 1, degraded: 1 });
    expect(read(e).inSystem).toBe(0);
    expect(e.lostTotal()).toBe(0);
  });

  it.each(["up", "down"] as const)("a paused owner can only fill and release readers on resume (%s)", (status) => {
    const d = twoReaders({}, { fallback: {} });
    props(d, "database").latencyMs = 200;
    const e = start(d);
    e.inject("source", 1);
    e.step(60);
    e.setNodeStatus("service", "paused");
    e.step(300);
    expect(read(e).nodes.cache.cache!.fills).toBe(0);
    expect(read(e).nodes.other.processed).toBe(0);
    const cp = e.checkpoint();
    const finish = () => {
      e.setNodeStatus("service", status);
      e.step(500);
      return read(e);
    };
    const s = finish();
    expect(s.nodes.cache.cache!.fills).toBe(status === "up" ? 1 : 0);
    expect(s.nodes.service.failed).toBe(status === "up" ? 0 : 1);
    expect(s.nodes.other.processed).toBe(1);
    expect(s.nodes.other.degraded ?? 0).toBe(status === "up" ? 0 : 1);
    expect(s.inSystem).toBe(0);
    e.restore(cp);
    expect(finish()).toEqual(s);
  });

  it("a stale refresh cannot fill from a reply received while the cache is paused and then lost", () => {
    const d = cacheAsideFixture();
    Object.assign((props(d, "cache").cache as CacheTable).default!, { coalesce: true, staleWhileRevalidateMs: 1000 });
    const e = start(d);
    e.inject("source", 1);
    e.step(1500);
    e.inject("source", 1);
    e.step(60);
    e.setNodeStatus("cache", "paused");
    e.step(300);
    e.setNodeStatus("cache", "down");
    e.step(500);
    expect(read(e).nodes.cache.cache).toMatchObject({ fills: 1, revalidations: 1 });
    expect(read(e).inSystem).toBe(0);
  });

  it("the herd summary tracks readers joining and leaving the shared fetch", () => {
    const d = twoReaders({}, { deadlineMs: 50 });
    props(d, "database").latencyMs = 300;
    const e = start(d);
    e.inject("service", 30);
    e.step(60);
    const waiting = () => read(e).nodes.cache.cacheDetails!.herd!.waiting;
    expect(waiting()).toBe(29);
    e.inject("other", 30);
    e.step(60);
    expect(waiting()).toBe(59);
    e.step(50);
    expect(waiting()).toBe(e.observeCacheItem("cache", "", 1)!.waiting);
    expect(waiting()).toBe(29);
  });

  it("a shared reader ignores the owner's timeout when its own deadline wins the same tick", () => {
    const e = start(twoReaders({ deadlineMs: 50 }, { deadlineMs: 50, fallback: { latencyMs: 300 } }));
    e.inject("source", 1);
    e.step(150);
    const watch = watchCheckpoints();
    try {
      e.checkpoint();
      const [call] = watch.sources[0][0].get("other")!.calls.values();
      expect(call.work.timeoutOrigin).toBeUndefined();
      expect(call.work.failureCode).toBeUndefined();
    } finally {
      watch.stop();
    }
    e.step(500);
    expect(read(e).nodes.other.degraded).toBe(1);
  });

  it.each([false, true])("a read-through reader on an aside lease keeps its deadline (fallback %s)", (fallback) => {
    const d = cacheAsideFixture();
    (props(d, "cache").cache as CacheTable).default!.coalesce = true;
    props(d, "database").latencyMs = 300;
    d.nodes.push({ ...node(d, "source"), id: "direct" });
    d.edges.push(
      { id: "read", from: "direct", to: "cache", kind: "sync" },
      {
        id: "origin",
        from: "cache",
        to: "database",
        kind: "sync",
        props: { caller: { deadlineMs: 50, ...(fallback && { fallback: {} }) } },
      },
    );
    const e = start(d);
    e.inject("service", 1);
    e.step(60);
    e.inject("direct", 1);
    e.step(150);
    expect(read(e).nodes.direct).toMatchObject({ processed: fallback ? 1 : 0, failed: fallback ? 0 : 1 });
    expect(read(e).nodes.direct.degraded ?? 0).toBe(fallback ? 1 : 0);
    expect(e.observeCacheItem("cache", "", 1)!.waiting).toBe(0);
    e.step(500);
    const s = read(e);
    expect(s.nodes.cache.cache).toMatchObject({ requests: 2, misses: 1, coalesced: 1, fetches: 1, fills: 1 });
    expect(s.edges.origin.delivered).toBe(0);
    expect(s.inSystem).toBe(0);
  });

  it.each([true, false])("a scale edit during a lookup reclassifies only the counted misses (aside %s)", (aside) => {
    const d = aside ? cacheAsideFixture() : cacheFixture();
    (props(d, "cache").cache as CacheTable).default = { ttlMs: 1000, keys: 1, coalesce: true };
    props(d, "cache").latencyMs = 100;
    const e = start(d);
    e.inject(aside ? "service" : "source", 2);
    e.step(60);
    expect(e.snapshot().nodes.cache.cache!.misses).toBe(2);
    e.setScale(10);
    e.step(100);
    expect(e.snapshot().nodes.cache.cache).toMatchObject({ requests: 2, misses: 1, coalesced: 1 });
    expect(e.observeCacheItem("cache", "", 1)!.waiting).toBe(aside ? 1 : 2);
    e.step(500);
    expect(e.snapshot().inSystem).toBe(0);
  });

  it("a paused caller waits to start an origin fetch after a miss", () => {
    const d = cacheAsideFixture();
    Object.assign(callerOf(d, "fetch"), { deadlineMs: 200 });
    const e = start(d);
    e.inject("service", 1);
    e.step(20);
    e.setNodeStatus("service", "paused");
    e.step(300);
    expect(read(e).edges.fetch.delivered).toBe(0);
    expect(read(e).nodes.cache.cache!.fetches).toBe(0);
    e.restore(e.checkpoint());
    e.setNodeStatus("service", "up");
    e.step(500);
    expect(read(e).nodes.service.processed).toBe(1);
    expect(read(e).inSystem).toBe(0);
  });

  it("a non-blocking cache hit on resume accounts for its sibling's partial fallback", () => {
    const d = cacheAsideFixture();
    props(d, "cache").latencyMs = 500;
    (props(d, "cache").cache as CacheTable).default!.ttlMs = 60000;
    const policy = { wait: "non-blocking", replyMs: 20 };
    for (const id of ["lookup", "fetch"]) Object.assign(callerOf(d, id), policy);
    d.nodes.push({
      ...node(d, "service"),
      id: "backend",
      props: { jitter: 0, concurrency: 1, latencyMs: 100, queue: { limit: 4 } },
    });
    d.edges.push({
      id: "side",
      from: "service",
      to: "backend",
      kind: "sync",
      props: { networkDelayMs: 50, caller: { ...policy, fallback: {} } },
    });
    const e = start(d, 10, { cache: { "": { rate: 1000, fetchMs: 100 } } });
    e.inject("source", 1);
    e.step(3000);
    e.inject("source", 2);
    e.step(20);
    e.setNodeStatus("service", "paused");
    e.step(3000);
    expect(call(e, "side").failed).toBeGreaterThan(0);
    e.setNodeStatus("service", "up");
    e.step(3000);
    expect(call(e, "side").fallback).toBeCloseTo(call(e, "side").failed, 6);
    expect(read(e).nodes.service.degraded).toBeCloseTo(call(e, "side").failed, 6);
    expect(read(e).inSystem).toBe(0);
  });

  it("a delayed miss starts its fetch clock and window on resume", () => {
    const d = cacheAsideFixture();
    props(d, "database").latencyMs = 80; // Plus one tick from resume to dispatch.
    const e = start(d);
    e.inject("source", 1);
    e.step(20);
    e.setNodeStatus("service", "paused");
    e.step(12000);
    e.setNodeStatus("service", "up");
    e.step(500);
    expect.soft(read(e).nodes.cache.cacheDetails!.window).toMatchObject({ requests: 0, fetches: 1 });
    const watch = watchCheckpoints();
    try {
      e.checkpoint();
      const { count, sum } = watch.sources[0][0].get("cache")!.cache!.rules[0].fetchMs;
      expect(sum / count).toBe(90);
    } finally {
      watch.stop();
    }
  });

  it("resume retires a failed fetch before an older call acts on its delayed miss", () => {
    const d = cacheAsideFixture();
    (props(d, "cache").cache as CacheTable).default!.coalesce = true;
    props(d, "cache").latencyMs = 250;
    props(d, "database").latencyMs = 100;
    Object.assign(callerOf(d, "fetch"), { deadlineMs: 150 });
    const e = start(d);
    e.inject("source", 1);
    e.step(30);
    e.setNodeProps("cache", { latencyMs: 10 });
    e.setNodeStatus("database", "paused");
    e.inject("source", 1);
    e.step(50);
    expect(read(e).nodes.cache.cache!.fetches).toBe(1);
    e.setNodeStatus("service", "paused");
    e.step(400);
    e.setNodeStatus("database", "up");
    e.step(200);
    e.setNodeStatus("service", "up");
    e.step(500);
    expect(read(e).nodes.cache.cache).toMatchObject({ fetches: 2, fills: 1 });
    expect(read(e).nodes.service).toMatchObject({ processed: 1, failed: 1 });
    expect(read(e).inSystem).toBe(0);
  });

  it("an unshared read-through fetch releases its original size after scale drops", () => {
    const d = cacheFixture();
    (props(d, "cache").cache as CacheTable).default = { ttlMs: 1000, keys: 1 };
    const e = start(d, 10, { cache: { "": { rate: 5000, fetchMs: 100 } } });
    e.setFault({ kind: "purge", node: "cache", mode: "hard" });
    e.inject("source", 1);
    e.step(20);
    expect(e.observeCacheItem("cache", "", 1)!.fetches).toBe(10);
    e.setScale(1);
    e.step(500);
    expect(e.observeCacheItem("cache", "", 1)!.fetches).toBe(0);
    expect(read(e).inSystem).toBe(0);
  });

  it("cache-aside, two services", () => {
    const run = (mine: Caller, theirs: Caller) => {
      const e = start(twoReaders(mine, theirs));
      e.setNodeStatus("database", "down");
      e.inject("source", 30);
      e.step(3000);
      expect(read(e).inSystem).toBe(0);
      return e;
    };
    const both = run({ fallback: {} }, { fallback: {} });
    expect([both.lostTotal(), dropped(both)]).toEqual([0, {}]);
    // The service that only shared the fetch answered its own requests, and is credited with that.
    expect(read(both).nodes.other).toMatchObject({ processed: 30, degraded: 30 });
    expect(both.fallbackCalls("other")).toBe(30);
    expect(read(both).edges.fetch2.calls).toMatchObject({ failed: 0, fallback: 0 });
    const one = run({ fallback: {} }, {});
    expect(dropped(one)).toMatchObject({ database: 1, other: 30 });
    expect(dropped(one).service).toBeUndefined();
  });

  it("a blocking service waiting on another's fetch holds nothing, so going down releases nothing", () => {
    // No fallback anywhere: the held gauge went to -1 here before.
    const e = start(twoReaders({}, {}));
    e.inject("source", 1);
    e.step(100);
    expect(read(e).edges.fetch.calls!.held).toBe(1);
    e.setNodeStatus("other", "down");
    e.step(10);
    expect(read(e).edges.fetch2.calls!.held).toBe(0);
    expect(read(e).nodes.other.threads!.waitingOn).toEqual([]);
    e.step(2000);
    expect(read(e).edges.fetch.calls!.held).toBe(0);
  });
});

describe("a paused caller", () => {
  it.each([1, 10])("a blocking reply needs a live caller to complete, scale %i", (scale) => {
    const d = fallbackFixture({ wait: "blocking", poolConnections: 30, deadlineMs: 500 });
    delete callerOf(d, "call").fallback;
    props(d, "reviews").latencyMs = 300;
    const e = start(d, scale);
    e.inject("source", 3);
    e.step(100);
    e.setNodeStatus("page", "paused");
    e.step(600);
    expect(read(e).nodes.reviews.processed).toBe(3 * scale);
    expect(read(e).nodes.page.processed).toBe(0);
    const cp = e.checkpoint();
    const finish = (status: "up" | "down") => {
      e.setNodeStatus("page", status);
      e.step(1000);
      const s = read(e);
      const processed = status === "up" ? 3 * scale : 0;
      const failed = 3 * scale - processed;
      expect(s.nodes.page).toMatchObject({ processed, failed });
      expect(s.nodes.source).toMatchObject({ processed, failed });
      expect(call(e)).toMatchObject({ failed: 0, timedOut: 0, held: 0, inFlight: 0 });
      expect(e.threadUsage("page")!.waiting).toBe(0);
      expect(s.inSystem).toBe(0);
      return s;
    };
    const down = finish("down");
    e.restore(cp);
    finish("up");
    e.restore(cp);
    expect(finish("down")).toEqual(down);
  });

  it("a paused cache that goes down cannot fill or answer its parked readers", () => {
    const d = cacheFixture();
    (props(d, "cache").cache as CacheTable).default = { ttlMs: 1000, keys: 1, coalesce: true };
    props(d, "origin").latencyMs = 300;
    const e = start(d);
    e.inject("source", 3);
    e.step(100);
    e.setNodeStatus("cache", "paused");
    e.step(500);
    expect(read(e).nodes.origin.processed).toBe(1);
    e.setNodeStatus("cache", "down");
    e.step(1000);
    const s = read(e);
    expect(s.nodes.cache.cache!.fills).toBe(0);
    expect(s.nodes.source).toMatchObject({ processed: 0, failed: 3 });
    expect(s.inSystem).toBe(0);
  });

  it("answers nothing until it resumes, and never once it goes down", () => {
    for (const status of ["up", "down"] as const) {
      const e = start(fallbackFixture({ wait: "blocking", fallback: { latencyMs: 300 } }));
      e.setNodeStatus("reviews", "down");
      e.inject("source", 3);
      e.step(150);
      e.setNodeStatus("page", "paused");
      e.step(1000);
      expect(read(e).edges.call.calls).toMatchObject({ failed: 3, fallback: 0 });
      const cp = e.checkpoint();
      for (let replay = 0; replay < 2; replay++) {
        e.setNodeStatus("page", status);
        e.step(1000);
        const answered = status === "up" ? 3 : 0;
        expect(read(e).edges.call.calls).toMatchObject({ fallback: answered, held: 0 });
        expect(read(e).nodes.page).toMatchObject({ processed: answered, failed: 3 - answered });
        expect(e.lostTotal()).toBe(answered ? 0 : 9);
        e.restore(cp);
      }
    }
  });
});

describe("a reader that is itself working for the shared fetch has no say in what the fetch lost", () => {
  const caller = { deadlineMs: 100 };
  /** The origin reads the item back through the same cache, and so waits for its own fetch until it times out. */
  const readThrough = (outer: Caller, back: Caller) => {
    const d = cacheFixture();
    (props(d, "cache").cache as CacheTable) = { rules: [], default: { ttlMs: 60000, keys: 1, coalesce: true } };
    Object.assign(node(d, "origin"), { stencil: "generic.service", props: { latencyMs: 10, jitter: 0 } });
    d.edges[0].props = { travelMs: 10, caller: { ...caller, ...outer } };
    d.edges[1].props = { travelMs: 10, caller };
    d.edges.push({
      id: "back",
      from: "origin",
      to: "cache",
      kind: "sync",
      props: { travelMs: 10, caller: { ...caller, ...back } },
    });
    return d;
  };
  const aside = (outer: Caller, back: Caller) => {
    const d = cacheAsideFixture();
    (props(d, "cache").cache as CacheTable).default = { ttlMs: 60000, keys: 1, coalesce: true };
    Object.assign(callerOf(d, "fetch"), caller, outer);
    Object.assign(node(d, "database"), { stencil: "generic.service", props: { latencyMs: 10, jitter: 0 } });
    d.nodes.push({ id: "store", stencil: "generic.database", label: "Store", x: 900, y: 220, props: {} });
    d.edges.push(
      { id: "db-lookup", from: "database", to: "cache", kind: "sync", props: { travelMs: 10, caller } },
      {
        id: "db-fetch",
        from: "database",
        to: "store",
        kind: "sync",
        props: { travelMs: 10, caller: { ...caller, onMiss: "db-lookup", ...back } },
      },
    );
    return d;
  };
  it("breaks a cache-aside cycle at the inner reader's deadline even when the owner waits forever", () => {
    const d = aside({}, { deadlineMs: 50 });
    delete callerOf(d, "fetch").deadlineMs;
    const e = start(d);
    e.inject("source", 1);
    e.step(500);
    const s = read(e);
    expect(s.inSystem).toBe(0);
    expect(s.nodes.database).toMatchObject({ failed: 1, processed: 0 });
    expect(s.nodes.cache.cache).toMatchObject({ fills: 0, fetches: 1 });
    expect(s.edges["db-fetch"].delivered).toBe(0);
    expect(s.nodes.source.failed).toBe(1);
  });

  for (const [name, build, origin] of [
    ["read-through", readThrough, "origin"],
    ["cache-aside", aside, "database"],
  ] as const)
    it.each([
      [{ fallback: {} }, {}],
      [{ fallback: {} }, { fallback: { latencyMs: 0 } }],
      [{}, { fallback: { latencyMs: 0 } }],
    ] as [Caller, Caller][])(`${name}: %j outside, %j inside`, (outer, back) => {
      const e = start(build(outer, back));
      e.inject("source", 1);
      e.step(2000);
      const s = read(e);
      expect(s.inSystem).toBe(0);
      // The reader outside decides: its fallback answered for everything, or nobody did.
      const answered = "fallback" in outer;
      expect(s.nodes.source.processed).toBe(answered ? 1 : 0);
      if (answered) expect(dropped(e)).toEqual({});
      else expect(e.lostTotal()).toBeGreaterThan(0);
      // With a fallback of its own the origin finishes late, so it dropped nothing itself.
      expect(s.nodes[origin].dropped).toBe(answered || "fallback" in back ? 0 : 1);
    });
});

describe("work a broker accepted has left its caller", () => {
  const published = (kind: "async" | "sync", dlq?: "async" | "sync" | "built-in") => {
    const d = fallbackFixture();
    Object.assign(node(d, "reviews"), {
      stencil: "generic.queue",
      props: { maxDeliveryCount: 2, ...(dlq === "built-in" ? { deadLetter: "built-in" } : {}) },
    });
    d.nodes.push({
      id: "worker",
      stencil: "generic.service",
      label: "Worker",
      x: 900,
      y: 180,
      props: { failureRate: 1, latencyMs: 10, jitter: 0, retryBackoffMs: 100 },
    });
    d.edges.push({ id: "deliver", from: "reviews", to: "worker", kind, props: { travelMs: 10 } });
    if (dlq && dlq !== "built-in") {
      d.nodes.push({ id: "dlq", stencil: "generic.queue", label: "DLQ", x: 900, y: 400, props: {} });
      d.edges.push({ id: "dead", from: "reviews", to: "dlq", kind: dlq, props: { travelMs: 10, dlq: true } });
    }
    return d;
  };
  it.each(["async", "sync"] as const)("delivered over a connection drawn %s", (kind) => {
    const e = start(published(kind));
    e.inject("source", 5);
    e.step(3000);
    expect(read(e).nodes.page).toMatchObject({ processed: 5 });
    expect(read(e).nodes.page.degraded ?? 0).toBe(0);
    expect([e.lostTotal(), dropped(e)]).toEqual([5, { reviews: 5 }]);
  });
  it.each(["async", "sync"] as const)("a dead-letter connection drawn %s whose queue is down", (kind) => {
    const e = start(published("async", kind));
    e.setNodeStatus("dlq", "down");
    e.inject("source", 5);
    e.step(3000);
    expect(dropped(e)).toEqual({ dlq: 5 });
  });
  it("but what the broker never accepted is still the caller's to answer for", () => {
    const e = start(published("async"));
    e.setNodeStatus("reviews", "down");
    e.inject("source", 5);
    e.step(3000);
    expect(read(e).nodes.page).toMatchObject({ processed: 5, degraded: 5 });
    expect(dropped(e)).toEqual({});
  });
});

describe("a shared fetch with several requests is answered connection by connection", () => {
  const retry = { maxAttempts: 3, backoffMs: 100, strategy: "fixed", retryOn: ["transient"] } as Caller["retry"];
  const twoOrigins = (first: Caller, second: Caller) => {
    const d = cacheAsideFixture();
    (props(d, "cache").cache as CacheTable).default = { ttlMs: 60000, keys: 1, coalesce: true };
    Object.assign(callerOf(d, "fetch"), first);
    d.nodes.push({ ...structuredClone(node(d, "database")), id: "db2", label: "Prices" });
    d.edges.push({
      id: "fetch2",
      from: "service",
      to: "db2",
      kind: "sync",
      props: { travelMs: 10, caller: { wait: "blocking", onMiss: "lookup", ...second } },
    });
    return d;
  };
  const retried = (d: DiagramFile, readers = 1) => {
    const e = start(d);
    e.setNodeStatus("db2", "down");
    e.inject("source", readers);
    e.step(80);
    e.setNodeStatus("db2", "up");
    e.step(2000);
    expect(read(e).nodes.source).toMatchObject({ processed: readers });
    expect(read(e).nodes.source.degraded ?? 0).toBe(0);
    return dropped(e);
  };
  it.each([1, 3])("a retried drop below the one without a fallback is lost (%i readers)", (readers) => {
    expect(retried(twoOrigins({ fallback: {} }, { retry }), readers)).toEqual({ db2: 1 });
    expect(retried(twoOrigins({}, { retry, fallback: {} }), readers)).toEqual({});
  });
  it("another service answers only if all of its own connections have a fallback", () => {
    for (const other of [true, false]) {
      const d = twoOrigins({ fallback: {} }, { retry, fallback: {} });
      d.nodes.push({ ...structuredClone(node(d, "service")), id: "other", label: "Search" });
      d.edges.push(
        { ...structuredClone(d.edges[0]), id: "input2", to: "other" },
        { ...structuredClone(d.edges[1]), id: "lookup2", from: "other" },
      );
      for (const [id, fallback] of [
        ["other-fetch", true],
        ["other-fetch2", other],
      ] as const)
        d.edges.push({
          id,
          from: "other",
          to: id === "other-fetch" ? "database" : "db2",
          kind: "sync",
          props: { travelMs: 10, caller: { onMiss: "lookup2", ...(fallback ? { fallback: {} } : {}) } },
        });
      const e = start(d);
      e.setNodeStatus("db2", "down");
      e.inject("source", 1);
      e.step(80);
      e.setNodeStatus("db2", "up");
      e.step(2000);
      expect(read(e).nodes.other.processed).toBe(1);
      expect(dropped(e)).toEqual(other ? {} : { db2: 1 });
    }
  });
});

describe("a refused part is answered only by a caller that is there to answer", () => {
  const shedding = () => {
    const d = fallbackFixture({ wait: "blocking" });
    Object.assign(props(d, "reviews"), { concurrency: 1, latencyMs: 400, queue: { limit: 4 } });
    // The refusal comes back while the caller is already paused.
    d.edges[1].props!.networkDelayMs = 50;
    return d;
  };
  it("a paused caller answers it when it resumes, and never once it goes down", () => {
    for (const status of ["up", "down"] as const) {
      const e = start(shedding(), 10);
      e.inject("source", 2);
      e.step(20);
      expect(call(e).requests).toBe(20);
      e.setNodeStatus("page", "paused");
      e.step(200);
      const refused = call(e).failed;
      expect(refused).toBeGreaterThan(0);
      expect(refused).toBeLessThan(20);
      expect(call(e)).toMatchObject({ fallback: 0 });
      expect(call(e).unanswered ?? 0).toBe(0);
      const cp = e.checkpoint();
      for (let replay = 0; replay < 2; replay++) {
        e.setNodeStatus("page", status);
        if (status === "up") expect(call(e).fallback).toBeCloseTo(refused, 6);
        e.step(20000);
        expect(read(e).inSystem).toBe(0);
        expect(call(e).fallback).toBeCloseTo(status === "up" ? refused : 0, 6);
        expect(e.fallbackCalls("page") * 10).toBeCloseTo(call(e).fallback!, 6);
        expect(read(e).nodes.page.processed).toBeCloseTo(status === "up" ? 20 : 0, 6);
        e.restore(cp);
      }
    }
  });
  it("going down after the kept part replied leaves the refused part unanswered too", () => {
    const shed = fallbackFixture({ wait: "blocking" });
    Object.assign(props(shed, "reviews"), { concurrency: 1, latencyMs: 100, queue: { limit: 4 } });
    shed.edges[1].props!.networkDelayMs = 50;
    const e = start(shed, 10);
    e.inject("source", 2);
    e.step(20);
    e.setNodeStatus("page", "paused");
    e.step(3000);
    expect(call(e)).toMatchObject({ failed: 6, fallback: 0 });
    e.setNodeStatus("page", "down");
    e.step(2000);
    expect(read(e).nodes.page).toMatchObject({ processed: 0, failed: 20 });
    expect(read(e).nodes.page.degraded ?? 0).toBe(0);
    expect(call(e)).toMatchObject({ failed: 6, fallback: 0, unanswered: 6 });
    expect(read(e).inSystem).toBe(0);
  });
  it("going down cancels a paused retry before it can probe a half-open breaker", () => {
    for (const wait of ["blocking", "non-blocking"] as const) {
      const d = fallbackFixture({
        wait,
        retry: { maxAttempts: 2, backoffMs: 200, strategy: "fixed", jitter: 0, retryOn: ["transient"] },
        breaker: { minimumCalls: 1, openMs: 100, halfOpenCalls: 5 },
      });
      const e = start(d, 50);
      e.setNodeStatus("reviews", "down");
      e.inject("source", 1);
      e.step(50);
      e.setNodeStatus("page", "paused");
      e.setNodeStatus("reviews", "up");
      e.step(3000);
      expect(call(e)).toMatchObject({ failed: 50, backingOff: 50, fallback: 0 });
      e.setNodeStatus("page", "down");
      e.step(2000);
      expect(read(e).nodes.page).toMatchObject({ processed: 0, failed: 50 });
      expect(read(e).nodes.page.degraded ?? 0).toBe(0);
      expect(call(e).fallback).toBe(0);
      expect(call(e)).toMatchObject({ failed: 50, backingOff: 0 });
      expect(call(e).unanswered ?? 0).toBe(0);
      expect(read(e).inSystem).toBe(0);
    }
  });
  it("a background refresh has no reader, so nobody answers its refused part", () => {
    const d = cacheFixture();
    (props(d, "cache").cache as CacheTable) = {
      rules: [],
      default: { ttlMs: 200, keys: 1000, popularity: "typical", staleWhileRevalidateMs: 60000 },
    };
    Object.assign(node(d, "origin"), { stencil: "generic.service" });
    Object.assign(props(d, "origin"), { concurrency: 1, latencyMs: 300, queue: { limit: 1 } });
    d.edges[1].props = { travelMs: 10, caller: { fallback: {} } };
    const e = start(d, 10);
    e.setTraffic(true);
    e.step(3000);
    e.setTraffic(false);
    e.step(60000);
    const c = call(e, "fetch");
    expect(c.unanswered).toBeGreaterThan(0);
    // Only misses have a reader to answer.
    expect(e.fallbackCalls("cache") * 10).toBeCloseTo(c.fallback!, 6);
    expect(c.fallback).toBeLessThanOrEqual(read(e).nodes.cache.cache!.misses);
  });
});
