import { watchCheckpoints } from "../test/checkpointProbe";
import { expect, it } from "vitest";
import { cacheRuntime } from "./cache/cacheRuntime";
import { cacheFixture } from "../lab/cacheFixture";
import { createEngine } from "./engine";
import { assertCacheInvariants } from "./cacheInvariants";

it.each([100, 990, 1000, 9990, 10_000, 10_250, 11_000, 11_750, 20_000])(
  "uses the retained bucket duration at %i ms, seed 7",
  (now) => {
    const cache = cacheRuntime.compile({ rules: [], default: { noStore: true } }, "cache", 7, 1, { value: 4096 });
    for (let at = 0; at < now; at += 10) cacheRuntime.lookup(cache, "Page", undefined, true, at, 1);
    const window = cacheRuntime.window(cache, now)!;
    const start = Math.max(0, Math.floor(now / 1000) - 9) * 1000;
    expect(window.requests).toBe((now - start) / 10);
    expect(window.seconds).toBeCloseTo((now - start) / 1000);
    expect(window.requests / window.seconds).toBeCloseTo(100);
    expect(cache.window!.buckets.length).toBe(40);
    expect(cacheRuntime.window(cache, now + 20_000)!.requests).toBe(0);
  },
);

it("counts only dispatched background refreshes as revalidations for a weighted statistical miss, seed 0", () => {
  const cache = cacheRuntime.compile(
    { rules: [], default: { ttlMs: 1000, staleWhileRevalidateMs: 1000, keys: 1_000_000, popularity: "even" } },
    "cache",
    0,
    1_000_000,
    { value: 4096 },
    { "": { rate: 1_000_000, fetchMs: 5000 } },
  );
  const lookup = cacheRuntime.lookup(cache, "Page", undefined, true, 100, 1_000_000);
  expect(lookup.outcome).toBe("miss");
  expect(lookup.revalidate).toBe(87_808);
  cacheRuntime.start(cache, lookup, 1_000_000);
  expect(cacheRuntime.read(cache).fetches).toBe(1_000_000);
  expect(cacheRuntime.read(cache).revalidations ?? 0).toBe(0);
  const refresh = { ...lookup, outcome: "stale" as const, fetching: undefined };
  cacheRuntime.start(cache, refresh, lookup.revalidate!);
  expect(cacheRuntime.read(cache)).toMatchObject({
    requests: 1_000_000,
    misses: 1_000_000,
    fetches: 1_087_808,
    revalidations: 87_808,
    rules: { "": { fetches: 1_087_808, revalidations: 87_808 } },
  });
});

it("replays a statistical miss and its separate weighted refresh without counting the miss twice, seed 0", () => {
  const d = cacheFixture();
  d.nodes[0].props!.ratePerSec = 1_000_000;
  d.nodes[1].props!.cache = {
    rules: [],
    default: { ttlMs: 1000, staleWhileRevalidateMs: 1000, keys: 1_000_000, popularity: "even" },
  };
  d.nodes[2].props!.latencyMs = 4990;
  const e = createEngine({ seed: 0, scale: 1_000_000, maxParticles: 0, messageBudget: { remaining: 24 } });
  e.load(d, { cache: { "": { rate: 1_000_000, fetchMs: 5000 } } });
  e.step(90);
  const before = e.checkpoint();
  const watch = watchCheckpoints(2);
  try {
    const dispatch = () => {
      e.inject("source", 1, { type: "Page" });
      e.step(20);
      return e.snapshot();
    };
    const dispatched = dispatch();
    const counts = dispatched.nodes.cache.cache!;
    expect(counts.misses).toBe(1_000_000);
    expect(counts.revalidations).toBe(87_808);
    expect(counts.fetches).toBe(counts.misses + counts.revalidations!);
    const pending = e.checkpoint();
    const node = watch.sources[0][0].get("cache")!;
    expect(node.cache!.flights!.size).toBe(1);
    expect(node.calls.size).toBe(2);
    assertCacheInvariants(node.cache!, false, node.calls.values());
    e.step(6000);
    const completed = e.snapshot();
    expect(completed.nodes.origin.processed * 1_000_000).toBe(counts.fetches);
    expect(completed.inSystem).toBe(0);
    e.restore(pending);
    e.step(6000);
    expect(e.snapshot()).toEqual(completed);
    e.restore(before);
    expect(dispatch()).toEqual(dispatched);
    e.step(6000);
    expect(e.snapshot()).toEqual(completed);
  } finally {
    watch.stop();
  }
});
