import { expect, it, describe } from "vitest";
import { callerSchema } from "../model/admissionSchema";
import type { CacheTable } from "../model/caching";
import { resourceLesson } from "../model/autoscalingLessons";
import { checkJsonSchema } from "../model/jsonSchema";
import type { DiagramFile } from "../model/types";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import { cacheFixture } from "../lab/cacheFixture";
import { fallbackFixture } from "../lab/fallbackFixture";
import { cohortArrivals, drive, sameArrivals } from "../test/scaleEquivalence";
import { createEngine } from "./engine";
import "./cache/cacheRuntime";
import { fallbackCovers, fallbackDelay } from "./fallback";
import { assertResilienceInvariants } from "./resilienceInvariants";
import { assertLedgerInvariants, assertOutcomeInvariants } from "./resourceInvariants";
import type { OutcomeKind } from "./retryPolicy";
import type { EdgeSimProps, NodeSimProps, SimEngine } from "./types";
import { realSnapshot } from "./units";
import { analyzeCapacity } from "./capacity";

type Caller = NonNullable<EdgeSimProps["caller"]>;
const start = (d: DiagramFile, scale = 1, seed = 7) => {
  const e = createEngine({
    seed,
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
const call = (e: SimEngine, id = "call") => read(e).edges[id].calls!;
const props = (d: DiagramFile, id: string) => d.nodes.find((n) => n.id === id)!.props as NodeSimProps;
const callerOf = (d: DiagramFile, id: string) =>
  (d.edges.find((e) => e.id === id)!.props as unknown as EdgeSimProps & { caller: Caller }).caller;

it("accepts an empty fallback, a time and an explicit off, and refuses anything else", () => {
  for (const fallback of [{}, { latencyMs: 0 }, { latencyMs: 50 }, null])
    expect(() => checkJsonSchema({ fallback }, callerSchema)).not.toThrow();
  for (const fallback of [true, { latencyMs: -1 }, { on: ["timeout"] }])
    expect(() => checkJsonSchema({ fallback }, callerSchema)).toThrow();
  expect([undefined, 0, 5, 10, 11].map((latencyMs) => fallbackDelay({ latencyMs }))).toEqual([10, 0, 10, 10, 20]);
});

it("covers failures, throttling, timeouts and an open breaker, never a mistake in the diagram", () => {
  const covered: Record<OutcomeKind, boolean> = {
    success: false,
    error: true,
    "callee-down": true,
    "upstream-timeout": true,
    shed: true,
    quota: true,
    deadline: true,
    "breaker-open": true,
    "no-route": false,
    "call-limit": false,
    "invalid-admission": false,
  };
  for (const [cause, expected] of Object.entries(covered))
    expect(fallbackCovers(cause as OutcomeKind), cause).toBe(expected);
});

it("keeps the caller answering while its dependency is down, and counts what that cost", () => {
  const e = start(fallbackFixture());
  e.setNodeStatus("reviews", "down");
  e.inject("source", 10);
  e.step(500);
  const s = read(e);
  expect(s.inSystem).toBe(0);
  expect(s.nodes.page).toMatchObject({ processed: 10, failed: 0, dropped: 0, degraded: 10 });
  expect(s.nodes.source).toMatchObject({ processed: 10, failed: 0, dropped: 0, degraded: 10 });
  expect(s.nodes.reviews.degraded).toBeUndefined();
  // The attempts still failed; the answer is counted beside them, never as a reply from the dependency.
  expect(s.edges.call.calls).toMatchObject({ requests: 10, attempts: 10, failed: 10, succeeded: 0, fallback: 10 });
  expect(s.edges.call.calls).toMatchObject({ windowFallback: 10, windowSucceeded: 0 });
  expect(e.measure({ node: "source", field: "degraded" })).toBe(10);
  expect(e.fallbackCalls("page")).toBe(10);
  expect(e.fallbackCalls("source")).toBe(0);
  expect(s.events.find((event) => event.kind === "fallback")?.text).toMatch(
    /^Product page fallback .* \(Reviews: it is down\)$/,
  );
  const steps = e.tracer.get(e.tracer.recent()[0].rootId)!.steps;
  expect(steps.filter((step) => step.kind === "fallback")).toEqual([
    expect.objectContaining({ node: "page", edge: "call", reason: "callee-down" }),
  ]);
});

it("is healthy again, and says so, once the dependency is back", () => {
  const e = start(fallbackFixture());
  e.setNodeStatus("reviews", "down");
  e.inject("source", 4);
  e.step(500);
  e.setNodeStatus("reviews", "up");
  e.inject("source", 6);
  e.step(500);
  expect(read(e).nodes.source).toMatchObject({ processed: 10, degraded: 4 });
  expect(call(e)).toMatchObject({ succeeded: 6, fallback: 4 });
});

describe("what it answers", () => {
  const cases: [string, OutcomeKind, (d: DiagramFile) => void, number?][] = [
    ["errors", "error", (d) => (props(d, "reviews").failureRate = 1)],
    ["timeouts", "deadline", (d) => (callerOf(d, "call").deadlineMs = 20)],
    [
      "shed work",
      "shed",
      (d) => Object.assign(props(d, "reviews"), { concurrency: 1, latencyMs: 400, queue: { limit: 1 } }),
      8,
    ],
    [
      "throttling",
      "quota",
      (d) => {
        d.nodes[2].stencil = "generic.external-api";
        d.nodes[2].props = { jitter: 0, api: { latencyMs: 400, maxInFlight: 2 } };
      },
      8,
    ],
  ];
  it.each(cases)("%s", (_, cause, edit, expected = 10) => {
    const d = fallbackFixture();
    edit(d);
    const e = start(d);
    e.inject("source", 10);
    e.step(3000);
    expect(read(e).nodes.source).toMatchObject({ processed: 10, degraded: expected, failed: 0 });
    expect(call(e).fallback).toBe(expected);
    const reasons = e.tracer.recent().flatMap((t) =>
      e.tracer
        .get(t.rootId)!
        .steps.filter((s) => s.kind === "fallback")
        .map((s) => s.reason),
    );
    expect(new Set(reasons)).toEqual(new Set([cause]));
  });

  it("a propagated timeout further down, but not a request with no route", () => {
    for (const routed of [false, true]) {
      const d = fallbackFixture();
      d.nodes.push({
        id: "store",
        stencil: "generic.service",
        label: "Store",
        x: 900,
        y: 100,
        props: { latencyMs: 500 },
      });
      d.edges.push({ id: "read", from: "reviews", to: "store", kind: "sync", props: { caller: { deadlineMs: 50 } } });
      if (routed) {
        d.nodes[2].stencil = "kong";
        d.planning!.revision = "p4";
        d.planning!.requestRoutes = [{ id: "reviews", address: { method: "GET", path: "/reviews" } }];
        d.edges[1].props!.requestRouteId = "reviews";
        d.nodes[2].props = {
          routeTable: {
            rules: [
              { id: "r", match: { path: { kind: "exact", value: "/else" } }, targets: [{ edgeId: "read", weight: 1 }] },
            ],
          },
        };
      }
      const e = start(d);
      e.inject("source", 5);
      e.step(2000);
      const s = read(e);
      if (routed) {
        expect(s.nodes.reviews.rejected).toBe(5);
        expect(s.nodes.page).toMatchObject({ failed: 5, processed: 0 });
        expect(s.nodes.page.degraded).toBeUndefined();
        expect(call(e).fallback).toBe(0);
      } else expect(s.nodes.page).toMatchObject({ processed: 5, degraded: 5, failed: 0 });
    }
  });

  it("nothing when requests go round in a circle past the call limit", () => {
    const d = fallbackFixture();
    d.edges.push({ id: "back", from: "reviews", to: "page", kind: "sync", props: { caller: { fallback: {} } } });
    const e = start(d);
    e.inject("source", 1);
    e.step(3000);
    const s = read(e);
    expect(s.events.some((event) => event.text.includes("call depth limit"))).toBe(true);
    expect(s.nodes.source.processed).toBe(0);
    expect(call(e).fallback).toBe(0);
    expect(s.edges.back.calls!.fallback).toBe(0);
  });
});

it("stays dormant before p3-w2, byte for byte", () => {
  const run = (fallback: boolean) => {
    const d = fallbackFixture();
    d.planning!.revision = "p3-w1";
    if (!fallback) delete callerOf(d, "call").fallback;
    const e = start(d);
    e.setNodeStatus("reviews", "down");
    e.inject("source", 10);
    e.step(1000);
    return e.snapshot();
  };
  expect(run(true)).toEqual(run(false));
  expect(run(true).nodes.page.failed).toBe(10);
});

it("changes nothing in a run whose calls all succeed", () => {
  const run = (fallback: boolean) => {
    const d = fallbackFixture({ breaker: {} });
    if (!fallback) delete callerOf(d, "call").fallback;
    const e = start(d);
    e.setTraffic(true);
    e.step(3000);
    const s = e.snapshot();
    delete s.edges.call.calls!.fallback;
    delete s.edges.call.calls!.windowFallback;
    return s;
  };
  expect(run(true)).toEqual(run(false));
});

it("answers only after the retries are used up, or the budget is spent", () => {
  const retry = {
    maxAttempts: 3,
    backoffMs: 100,
    strategy: "fixed" as const,
    jitter: 0,
    retryOn: ["transient" as const],
  };
  const e = start(fallbackFixture({ retry }));
  e.setNodeStatus("reviews", "down");
  e.inject("source", 1);
  e.step(180);
  expect(call(e)).toMatchObject({ backingOff: 1, fallback: 0 });
  e.step(1000);
  expect(call(e)).toMatchObject({ requests: 1, attempts: 3, retried: 2, failed: 3, fallback: 1 });
  const capped = start(fallbackFixture({ retry: { ...retry, budget: { percent: 1, minPerSec: 0 } } }));
  capped.setNodeStatus("reviews", "down");
  capped.inject("source", 5);
  capped.step(1000);
  expect(call(capped)).toMatchObject({ budgetDenied: 5, retried: 0, fallback: 5 });
  // What isn't retried is answered at once.
  const other = start(fallbackFixture({ retry: { ...retry, retryOn: ["timeout"] } }));
  other.setNodeStatus("reviews", "down");
  other.inject("source", 5);
  other.step(1000);
  expect(call(other)).toMatchObject({ retried: 0, fallback: 5 });
});

it("keeps feeding the breaker, and answers what the open breaker refuses without waiting for the timeout", () => {
  const e = start(fallbackFixture({ deadlineMs: 500, breaker: { minimumCalls: 5, openMs: 60000 } }));
  props(fallbackFixture(), "reviews");
  e.setNodeProps("reviews", { latencyMs: 5000 });
  e.inject("source", 5);
  e.step(600);
  expect(read(e).edges.call.breaker!.state).toBe("open");
  expect(call(e)).toMatchObject({ timedOut: 5, shortCircuited: 0, fallback: 5 });
  e.inject("source", 7);
  e.step(100);
  // 60 ms for the whole page: no wait on the reviews. The time the first five spent waiting stays spent.
  expect(call(e)).toMatchObject({ timedOut: 5, shortCircuited: 7, fallback: 12 });
  expect(read(e).nodes.source).toMatchObject({ processed: 12, degraded: 12 });
});

it("answers the part a half-open breaker refuses at its real size, whatever its test calls do", () => {
  for (const recovered of [true, false]) {
    const e = start(fallbackFixture({ breaker: { minimumCalls: 1, openMs: 500, halfOpenCalls: 3 } }), 10);
    e.setNodeStatus("reviews", "down");
    e.inject("source", 1);
    e.step(300);
    expect(call(e)).toMatchObject({ failed: 10, fallback: 10 });
    if (recovered) e.setNodeStatus("reviews", "up");
    e.step(400);
    e.inject("source", 1);
    e.step(60);
    // Seven of the second ten are refused now; three are test calls.
    expect(call(e).shortCircuited).toBe(7);
    e.step(500);
    expect(call(e)).toMatchObject({ fallback: recovered ? 17 : 20, succeeded: recovered ? 3 : 0 });
    expect(read(e).nodes.page).toMatchObject({ processed: 20, degraded: recovered ? 17 : 20 });
    expect(read(e).nodes.source).toMatchObject({ processed: 20, degraded: recovered ? 17 : 20 });
  }
});

it("answers the part of a cohort its callee sheds, at its real size", () => {
  const d = fallbackFixture();
  Object.assign(props(d, "reviews"), { concurrency: 2, latencyMs: 50, queue: { limit: 4 } });
  const e = start(d, 10);
  e.setNodeStatus("reviews", "paused");
  e.inject("source", 1);
  e.step(200);
  expect(read(e).nodes.reviews.shed).toBe(6);
  expect(call(e)).toMatchObject({ failed: 6, fallback: 6 });
  e.setNodeStatus("reviews", "up");
  e.step(1000);
  expect(read(e).nodes.source).toMatchObject({ processed: 10, degraded: 6, failed: 0 });
});

it.each([2, 10, 50])("counts the same real requests at scale %i as at scale 1", (scale) => {
  const d = fallbackFixture({ deadlineMs: 100, breaker: { minimumCalls: 20, openMs: 1000, halfOpenCalls: 5 } });
  props(d, "source").ratePerSec = 0;
  const cohorts = cohortArrivals(scale, 200, 8000);
  const real = sameArrivals(cohorts, scale);
  const script = (e: SimEngine, time: number) => {
    if (time === 2000) e.setNodeStatus("reviews", "down");
    if (time === 5000) e.setNodeStatus("reviews", "up");
  };
  const one = realSnapshot(drive(d, 1, real, 7, { script, resilience: true }));
  const sampled = realSnapshot(drive(d, scale, cohorts, 7, { script, resilience: true }));
  expect(one.edges.call.calls!.fallback).toBeGreaterThan(500);
  for (const [a, b] of [
    [one.edges.call.calls!.fallback!, sampled.edges.call.calls!.fallback!],
    [one.nodes.page.degraded!, sampled.nodes.page.degraded!],
    [one.nodes.source.degraded!, sampled.nodes.source.degraded!],
    [one.edges.call.calls!.succeeded!, sampled.edges.call.calls!.succeeded!],
  ])
    expect(Math.abs(a - b), `${a} against ${b}`).toBeLessThanOrEqual(2 * scale + 0.02 * a);
  expect(sampled.nodes.page.failed).toBe(0);
});

it("a caller with several calls is degraded once when one of them falls back, and still fails with an unprotected one", () => {
  const d = fallbackFixture();
  d.nodes.push({ ...structuredClone(d.nodes[2]), id: "price", label: "Prices" });
  d.edges.push({ id: "price-call", from: "page", to: "price", kind: "sync", props: { travelMs: 10 } });
  d.nodes.push({ ...structuredClone(d.nodes[2]), id: "related", label: "Related" });
  d.edges.push({ ...structuredClone(d.edges[1]), id: "related-call", to: "related" });
  const e = start(d);
  e.setNodeStatus("reviews", "down");
  e.setNodeStatus("related", "down");
  e.inject("source", 5);
  e.step(500);
  expect(read(e).nodes.page).toMatchObject({ processed: 5, degraded: 5 });
  expect(e.fallbackCalls("page")).toBe(10);
  // The unprotected call fails the page while its other branches' fallbacks are still answering.
  e.setNodeStatus("price", "down");
  e.inject("source", 5);
  e.step(500);
  expect(read(e).nodes.page).toMatchObject({ processed: 5, degraded: 5, failed: 5 });
  expect(read(e).inSystem).toBe(0);
});

it("holds a blocking caller's thread for the timeout and the fallback, and frees a non-blocking one", () => {
  for (const wait of ["blocking", "non-blocking"] as const) {
    const d = fallbackFixture({ wait, deadlineMs: 200, fallback: { latencyMs: 100 } });
    Object.assign(props(d, "page"), { concurrency: 2, latencyMs: 0 });
    props(d, "reviews").latencyMs = 5000;
    const e = start(d);
    e.inject("source", 2);
    e.step(250);
    // The timeout has passed and the fallback is on its way.
    expect(call(e)).toMatchObject({ timedOut: 2, fallback: 0, held: wait === "blocking" ? 2 : 0 });
    expect(e.threadUsage("page")!.waiting).toBe(wait === "blocking" ? 2 : 0);
    e.step(150);
    expect(call(e)).toMatchObject({ fallback: 2, held: 0 });
    expect(e.threadUsage("page")).toEqual({ working: 0, waiting: 0 });
  }
});

it("planning's thread hold matches playback: the time already spent stays spent", () => {
  const d = fallbackFixture({ wait: "blocking", deadlineMs: 200, fallback: { latencyMs: 100 } });
  props(d, "reviews").latencyMs = 5000;
  const hold = (diagram: DiagramFile) => analyzeCapacity(diagram).nodes.page.waits!.threadHoldMs;
  expect(hold(d)).toBe(310);
  Object.assign(props(d, "page"), { concurrency: 1 });
  const e = start(d);
  e.inject("source", 10);
  e.step(3000);
  // One thread at 310 ms each, a tick of turnaround aside.
  expect(Math.abs(read(e).nodes.page.processed - 3000 / 310)).toBeLessThanOrEqual(1);
  // A failing call without its own fallback ends the join early; with one, the slowest sibling still counts.
  const slow = structuredClone(d);
  slow.nodes.push({ ...slow.nodes[2], id: "price", label: "Prices", props: { latencyMs: 400, jitter: 0 } });
  slow.edges.push({ id: "price-call", from: "page", to: "price", kind: "sync", props: { travelMs: 10 } });
  expect(hold(slow)).toBe(410);
  delete callerOf(slow, "call").fallback;
  expect(hold(slow)).toBe(210);
  // Partial failures cost their share of the fallback's time, after every retry.
  const partial = fallbackFixture({
    wait: "blocking",
    fallback: { latencyMs: 100 },
    retry: { maxAttempts: 2, backoffMs: 0, strategy: "fixed", retryOn: ["transient"] },
  });
  props(partial, "reviews").failureRate = 0.5;
  const once = structuredClone(partial);
  delete callerOf(once, "call").fallback;
  expect(hold(partial) - hold(once)).toBeCloseTo(25, 6);
});

it("a late reply after the fallback answered is late, not a second answer", () => {
  const d = fallbackFixture({ deadlineMs: 100, fallback: { latencyMs: 200 } });
  props(d, "reviews").latencyMs = 150;
  const e = start(d);
  e.inject("source", 3);
  e.step(250);
  // The reply lands while the fallback is still on its way: the caller has moved on.
  expect(call(e)).toMatchObject({ timedOut: 3, late: 3, fallback: 0 });
  e.step(1000);
  expect(call(e)).toMatchObject({ late: 3, fallback: 3, succeeded: 0 });
  expect(read(e).nodes.source).toMatchObject({ processed: 3, degraded: 3 });
  callerOf(d, "call").fallback = { latencyMs: 0 };
  const after = start(d);
  after.inject("source", 3);
  after.step(1000);
  expect(call(after)).toMatchObject({ late: 3, fallback: 3, succeeded: 0 });
});

describe("a caller interrupted during the fallback's time", () => {
  const waiting = (edit: (d: DiagramFile) => void = () => {}) => {
    const d = fallbackFixture({ wait: "blocking", fallback: { latencyMs: 300 } });
    edit(d);
    const e = start(d);
    e.setNodeStatus("reviews", "down");
    e.inject("source", 3);
    e.step(150);
    expect(call(e)).toMatchObject({ failed: 3, fallback: 0 });
    return e;
  };
  it("goes down: the answer is never given or counted", () => {
    const e = waiting();
    e.setNodeStatus("page", "down");
    e.step(1000);
    expect(call(e)).toMatchObject({ fallback: 0, held: 0 });
    expect(read(e).nodes.page).toMatchObject({ failed: 3, processed: 0 });
    expect(read(e).inSystem).toBe(0);
  });
  it("is paused: the answer waits for it, once", () => {
    const e = waiting();
    e.setNodeStatus("page", "paused");
    e.step(1000);
    expect(read(e).nodes.source.processed).toBe(0);
    expect(call(e).fallback).toBe(3);
    e.setNodeStatus("page", "up");
    e.step(500);
    expect(read(e).nodes.source).toMatchObject({ processed: 3, degraded: 3 });
    expect(call(e).fallback).toBe(3);
  });
  it("drains: a replica past its grace period gives no answer, one within it does", () => {
    for (const graceMs of [50, 5000]) {
      const e = waiting((d) => {
        Object.assign(props(d, "page"), {
          replicas: 3,
          concurrency: 1,
          resources: {
            ...resourceLesson(),
            cpuMsPerMessage: 0,
            startup: { delayMs: 0, jitterFraction: 0 },
            terminationGraceMs: graceMs,
          },
        });
      });
      e.setNodeProps("page", { replicas: 1 });
      e.step(2000);
      const s = read(e);
      expect(s.inSystem).toBe(0);
      expect(s.nodes.page.processed + s.nodes.page.failed).toBe(3);
      expect(call(e).fallback).toBe(s.nodes.page.processed);
      if (graceMs === 5000) expect(s.nodes.page.processed).toBe(3);
      else expect(s.nodes.page.failed).toBe(2);
    }
  });
});

it("replays exactly from checkpoints taken during the outage, the fallback's time and the recovery", () => {
  const d = fallbackFixture({
    deadlineMs: 60,
    fallback: { latencyMs: 40 },
    breaker: { minimumCalls: 5, openMs: 300, halfOpenCalls: 4 },
    retry: { maxAttempts: 2, backoffMs: 50, strategy: "fixed", jitter: 1, retryOn: ["timeout", "transient"] },
  });
  const e = start(d, 7);
  e.setTraffic(true);
  const tokens: [number, ReturnType<SimEngine["checkpoint"]>][] = [];
  const play = (from: number, take: boolean) => {
    for (let time = from; time < 3000; time += 10) {
      if (time === 500) e.setNodeStatus("reviews", "down");
      if (time === 1800) e.setNodeStatus("reviews", "up");
      if (take && time % 370 === 0) tokens.push([time, e.checkpoint()]);
      e.step(10);
    }
    return e.snapshot();
  };
  const expected = play(0, true);
  expect(expected.nodes.source.degraded).toBeGreaterThan(5);
  for (const [time, token] of tokens) {
    e.restore(token);
    expect(play(time, false)).toEqual(expected);
  }
});

describe("caches never keep a fallback's answer", () => {
  const asideFixture = (coalesce: boolean) => {
    const d = cacheAsideFixture();
    (props(d, "cache").cache as CacheTable).default = { ttlMs: 60000, keys: 1, coalesce };
    callerOf(d, "fetch").fallback = {};
    return d;
  };
  it.each([
    [false, 1],
    [true, 1],
    [true, 10],
  ])("cache-aside (one fetch per item: %s, scale %i)", (coalesce, scale) => {
    const e = start(asideFixture(coalesce), scale);
    e.setNodeStatus("database", "down");
    e.inject("source", 5);
    e.step(1000);
    const s = read(e);
    expect(s.inSystem).toBe(0);
    // Every reader is answered: the one that fetched and those waiting on its fetch, each from the caller's fallback.
    expect(s.nodes.service).toMatchObject({ processed: 5 * scale, degraded: 5 * scale, failed: 0 });
    expect(s.nodes.cache.cache).toMatchObject({ fills: 0, hits: 0 });
    // A shared fetch is one call on the connection, however many requests it answers.
    // (Sampled cohorts without planned traffic follow the statistical items, which share no fetches.)
    expect(call(e, "fetch").fallback).toBe(coalesce && scale === 1 ? 1 : 5 * scale);
    expect(call(e, "fetch").held).toBe(0);
    e.setNodeStatus("database", "up");
    e.inject("source", 1);
    e.step(1000);
    e.inject("source", 1);
    e.step(1000);
    expect(read(e).nodes.cache.cache).toMatchObject({ hits: scale, ...(scale === 1 ? { fills: 1 } : {}) });
    expect(read(e).nodes.service.degraded).toBe(5 * scale);
  });
  it("readers waiting on another service's fetch use their own fallback, or fail without one", () => {
    const d = asideFixture(true);
    d.nodes.push({ ...structuredClone(d.nodes[1]), id: "other", label: "Search" });
    d.edges.push(
      { ...structuredClone(d.edges[0]), id: "input2", to: "other" },
      { ...structuredClone(d.edges[1]), id: "lookup2", from: "other" },
      {
        ...structuredClone(d.edges[2]),
        id: "fetch2",
        from: "other",
        props: { travelMs: 10, caller: { wait: "blocking", onMiss: "lookup2" } },
      },
    );
    const e = start(d);
    e.setNodeStatus("database", "down");
    e.inject("source", 4);
    e.step(1000);
    const s = read(e);
    expect(s.inSystem).toBe(0);
    expect(s.nodes.service).toMatchObject({ processed: 4, degraded: 4, failed: 0 });
    expect(s.nodes.other).toMatchObject({ processed: 0, failed: 4 });
    expect(s.nodes.cache.cache!.fills).toBe(0);
  });
  it("one of a miss's two origins falling back leaves the item unfilled for every reader", () => {
    const d = asideFixture(true);
    d.nodes.push({
      ...structuredClone(d.nodes[3]),
      id: "images",
      label: "Images",
      props: { latencyMs: 300, jitter: 0 },
    });
    d.edges.push({ ...structuredClone(d.edges[2]), id: "fetch-images", to: "images" });
    delete callerOf(d, "fetch-images").fallback;
    const e = start(d);
    e.setNodeStatus("database", "down");
    e.inject("source", 5);
    e.step(2000);
    const s = read(e);
    expect(s.inSystem).toBe(0);
    expect(s.nodes.service).toMatchObject({ processed: 5, degraded: 5, failed: 0 });
    expect(s.nodes.cache.cache).toMatchObject({ fills: 0, hits: 0 });
    expect(call(e, "fetch").fallback).toBe(1);
    expect(call(e, "fetch-images").succeeded ?? 1).toBe(1);
  });
  it("a failed lookup with a fallback has its answer, so the origin isn't asked", () => {
    const d = asideFixture(false);
    callerOf(d, "lookup").fallback = {};
    const e = start(d);
    e.setNodeStatus("cache", "down");
    e.inject("source", 5);
    e.step(1000);
    expect(read(e).nodes.service).toMatchObject({ processed: 5, degraded: 5 });
    expect(read(e).edges.fetch.delivered).toBe(0);
    expect(read(e).inSystem).toBe(0);
  });
  it.each([1, 10])(
    "read-through: every parked reader is answered, and the next one fetches again (scale %i)",
    (scale) => {
      const d = cacheFixture();
      d.nodes[1].props!.cache = { rules: [], default: { ttlMs: 60000, keys: 1, coalesce: true } };
      d.edges[1].props = { ...d.edges[1].props, caller: { fallback: {} } };
      const origin = d.edges[1].to;
      const e = start(d, scale);
      e.setNodeStatus(origin, "down");
      e.inject("source", 5);
      e.step(1500);
      let s = read(e);
      expect(s.inSystem).toBe(0);
      expect(s.nodes.source).toMatchObject({ processed: 5 * scale, degraded: 5 * scale, failed: 0 });
      expect(s.nodes.cache.cache).toMatchObject({ fills: 0, hits: 0 });
      e.setNodeStatus(origin, "up");
      e.inject("source", 1);
      e.step(1500);
      e.inject("source", 1);
      e.step(1500);
      s = read(e);
      expect(s.nodes.cache.cache).toMatchObject({ hits: scale, ...(scale === 1 ? { fills: 1 } : {}) });
      expect(s.nodes.source.degraded).toBe(5 * scale);
    },
  );
  it("a cache in front doesn't store the page its origin answered from a fallback", () => {
    const d = fallbackFixture();
    d.nodes.push({
      id: "cdn",
      stencil: "generic.cdn",
      label: "CDN",
      x: 150,
      y: 100,
      props: { cache: { rules: [], default: { ttlMs: 60000, keys: 1 } } },
    });
    d.edges[0].to = "cdn";
    d.edges.push({ id: "origin", from: "cdn", to: "page", kind: "sync", props: { travelMs: 10 } });
    const e = start(d);
    e.setNodeStatus("reviews", "down");
    e.inject("source", 1);
    e.step(1000);
    e.inject("source", 1);
    e.step(1000);
    expect(read(e).nodes.cdn.cache).toMatchObject({ fills: 0, hits: 0 });
    expect(read(e).nodes.source).toMatchObject({ processed: 2, degraded: 2 });
    e.setNodeStatus("reviews", "up");
    e.inject("source", 1);
    e.step(1000);
    e.inject("source", 1);
    e.step(1000);
    expect(read(e).nodes.cdn.cache).toMatchObject({ fills: 1, hits: 1 });
    expect(read(e).nodes.source).toMatchObject({ processed: 4, degraded: 2 });
  });
  it("a background refresh has nobody to answer: it fails, and the old item stays until it expires", () => {
    const d = asideFixture(false);
    (props(d, "cache").cache as CacheTable).default = { ttlMs: 1000, keys: 1, staleWhileRevalidateMs: 60000 };
    const e = start(d);
    e.inject("source", 1);
    e.step(1500);
    e.setNodeStatus("database", "down");
    e.inject("source", 1);
    e.step(1000);
    expect(read(e).nodes.cache.cache).toMatchObject({ staleHits: 1, fills: 1 });
    expect(call(e, "fetch").fallback).toBe(0);
    expect(read(e).nodes.service.degraded).toBeUndefined();
    expect(read(e).inSystem).toBe(0);
  });
});

it("counts nothing as lost that a fallback answered, however deep it was dropped", () => {
  const run = (shallow: boolean, deep: boolean) => {
    const d = fallbackFixture();
    if (!shallow) delete callerOf(d, "call").fallback;
    d.nodes.push({ ...structuredClone(d.nodes[2]), id: "store", label: "Store" });
    d.edges.push({
      ...structuredClone(d.edges[1]),
      id: "read",
      from: "reviews",
      to: "store",
      props: { travelMs: 10, caller: {} },
    });
    if (deep) callerOf(d, "read").fallback = {};
    const e = start(d);
    e.setNodeStatus("store", "down");
    e.inject("source", 10);
    e.step(2000);
    return { lost: e.lostTotal(), dropped: Object.values(read(e).nodes).reduce((sum, n) => sum + n.dropped, 0) };
  };
  // Each hop of an unanswered chain drops its message; the nodes' own counters keep every one of them.
  expect(run(false, false)).toEqual({ lost: 40, dropped: 40 });
  expect(run(true, false)).toEqual({ lost: 0, dropped: 20 });
  expect(run(false, true)).toEqual({ lost: 0, dropped: 10 });
  expect(run(true, true)).toEqual({ lost: 0, dropped: 10 });
});

it("makes a loss good once when a caller times out and answers before the fallback below it does", () => {
  const d = fallbackFixture({ deadlineMs: 50, fallback: { latencyMs: 0 } });
  d.nodes.push({ ...structuredClone(d.nodes[2]), id: "store", label: "Store" });
  d.edges.push({
    ...structuredClone(d.edges[1]),
    id: "read",
    from: "reviews",
    to: "store",
    props: { travelMs: 10, caller: { fallback: { latencyMs: 300 } } },
  });
  const e = start(d);
  e.setNodeStatus("store", "down");
  e.inject("source", 10);
  e.step(200);
  expect(read(e).nodes.source).toMatchObject({ processed: 10, degraded: 10 });
  expect(e.lostTotal()).toBe(0);
  e.step(2000);
  expect(call(e, "read").fallback).toBe(10);
  expect(e.lostTotal()).toBe(0);
});

it("a queue's consumer that falls back finishes the message: no retry, no dead letter", () => {
  const d = fallbackFixture();
  d.nodes[0].stencil = "generic.queue";
  d.edges[0] = { id: "visit", from: "source", to: "page", props: { travelMs: 10 } };
  const e = start(d);
  e.setNodeStatus("reviews", "down");
  e.inject("source", 5);
  e.step(2000);
  expect(read(e).nodes.page).toMatchObject({ processed: 5, degraded: 5, failed: 0 });
  expect(read(e).nodes.source).toMatchObject({ dropped: 0, deadLettered: 0 });
  expect(read(e).inSystem).toBe(0);
});
