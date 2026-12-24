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
const start = (d: DiagramFile, scale = 1) => {
  const e = createEngine({
    seed: 7,
    scale,
    maxParticles: 0,
    traceHistory: 50,
    verifyResilience: assertResilienceInvariants,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
  });
  e.load(d);
  return e;
};
const read = (e: SimEngine) => realSnapshot(e.snapshot());
const node = (d: DiagramFile, id: string) => d.nodes.find((n) => n.id === id)!;
const props = (d: DiagramFile, id: string) => node(d, id).props as NodeSimProps;
const callerOf = (d: DiagramFile, id: string) =>
  (d.edges.find((e) => e.id === id)!.props as unknown as { caller: Caller }).caller;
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
