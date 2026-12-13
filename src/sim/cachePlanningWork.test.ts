import { expect, it, vi } from "vitest";
import type { CachePolicy, CacheTable } from "../model/caching";
import { cacheFixture } from "../lab/cacheFixture";
import { analyzeCapacity } from "./capacity";
import * as math from "./cache/cacheMath";
import { GROWTH_FACTOR } from "../test/complexity";
import { LINEAR_LIMIT } from "../test/complexity";
import { opGrowth } from "../test/opCounter";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";

it("indexes shared-cache conditional references in linear work", () => {
  const prepare = (count: number) => {
    const d = cacheAsideFixture();
    d.nodes[0].props!.ratePerSec = 0;
    for (let i = 1; i < count; i++) {
      const id = `caller-${i}`;
      d.nodes.push({ ...d.nodes[1], id });
      d.edges.push(
        { ...d.edges[1], id: `lookup-${i}`, from: id },
        { ...d.edges[2], id: `fetch-${i}`, from: id, props: { caller: { onMiss: `lookup-${i}` } } },
      );
    }
    return () => expect(analyzeCapacity(d).converged).toBe(true);
  };
  expect(opGrowth(prepare(128), prepare(128 * GROWTH_FACTOR), LINEAR_LIMIT, ["src/sim/capacity.ts"])).toBeLessThan(
    LINEAR_LIMIT,
  );
});

it("unchanged cache inputs do not repeat popularity math as an unrelated path settles", () => {
  const measure = (length: number) => {
    const d = cacheFixture();
    appendUnrelatedChain(d, length);
    const spy = vi.spyOn(math, "cacheHitShare");
    try {
      const result = analyzeCapacity(d);
      return { calls: spy.mock.calls.length, hit: result.cacheDemand!.cache[""].hitRatio, converged: result.converged };
    } finally {
      spy.mockRestore();
    }
  };
  const short = measure(16),
    long = measure(16 * GROWTH_FACTOR);
  expect(short.converged && long.converged).toBe(true);
  expect(short.hit).toBe(long.hit);
  expect(long.calls).toBeLessThanOrEqual(short.calls * 2);
});

function appendUnrelatedChain(d: ReturnType<typeof cacheFixture>, length: number): void {
  d.nodes.push({
    id: "other",
    stencil: "client.browser",
    label: "Other readers",
    x: 0,
    y: 500,
    props: { ratePerSec: 10 },
  });
  for (let i = 0; i < length; i++) {
    d.nodes.push({ id: `stage-${i}`, stencil: "generic.service", label: `Stage ${i}`, x: (i + 1) * 300, y: 500 });
    d.edges.push({ id: `path-${i}`, from: i ? `stage-${i - 1}` : "other", to: `stage-${i}`, kind: "async" });
  }
}

it.each<{ label: string; policy: CachePolicy }>([
  { label: "coalesce", policy: { ttlMs: 1000, keys: 1000, popularity: "typical", coalesce: true } },
  {
    label: "coalesce + SWR",
    policy: { ttlMs: 5000, keys: 1000, popularity: "typical", coalesce: true, staleWhileRevalidateMs: 5000 },
  },
])(
  "unchanged coalesced cache inputs do not repeat fetch-share math as an unrelated path settles ($label)",
  ({ policy }) => {
    const build = (length: number) => {
      const d = cacheFixture();
      d.nodes[1].props!.cache = { rules: [], default: { ...policy } };
      appendUnrelatedChain(d, length);
      return d;
    };
    const prepare = (length: number) => {
      const d = build(length);
      return () => expect(analyzeCapacity(d).converged).toBe(true);
    };
    const measure = (length: number) => {
      const d = build(length);
      const spy = vi.spyOn(math, "cacheFetchShare");
      try {
        const result = analyzeCapacity(d);
        const item = result.cacheDemand!.cache[""];
        return {
          calls: spy.mock.calls.length,
          hit: item.hitRatio,
          fetchShare: item.fetchShare,
          fetchRate: result.connections.fetch,
          rate: item.rate,
          fetchMs: item.fetchMs,
          converged: result.converged,
        };
      } finally {
        spy.mockRestore();
      }
    };
    expect(opGrowth(prepare(16), prepare(16 * GROWTH_FACTOR), 2, ["src/sim/cache/cacheMath.ts"])).toBeLessThan(2);
    const short = measure(16),
      long = measure(16 * GROWTH_FACTOR);
    expect(short.converged && long.converged).toBe(true);
    expect(short.hit).toBe(long.hit);
    expect(short.fetchShare).toBe(long.fetchShare);
    expect(short.fetchRate).toBe(long.fetchRate);
    expect(long.fetchShare).toBe(math.cacheFetchShare(policy, long.rate, long.fetchMs, 256));
    expect(long.calls).toBeLessThanOrEqual(short.calls * 2);
  },
);

it.each(["__proto__", "constructor", "toString"])("treats cache rule id %s as an own demand entry", (id) => {
  const d = cacheFixture();
  const policy: CachePolicy = { ttlMs: 1000, keys: 20, popularity: "even", coalesce: true };
  d.planning!.requestRoutes = [{ id: "page", address: { method: "GET", path: "/page" } }];
  d.nodes[0].props!.trafficMix = { mode: "shares", entries: [{ routeId: "page", share: 1 }] };
  d.nodes[1].props!.cache = { rules: [{ id, match: { path: { kind: "exact", value: "/page" } }, policy }] };
  appendUnrelatedChain(d, 16);
  const demand = analyzeCapacity(d).cacheDemand!;
  expect(Object.getPrototypeOf(demand)).toBeNull();
  expect(Object.getPrototypeOf(demand.cache)).toBeNull();
  expect(Object.hasOwn(demand.cache, id)).toBe(true);
  const item = demand.cache[id];
  expect(Object.hasOwn(item, "fetchShare")).toBe(true);
  expect(item.fetchShare).toBe(math.cacheFetchShare(policy, item.rate, item.fetchMs, 20));
  expect(Object.hasOwn(Object.prototype, "fetchShare")).toBe(false);
});

it("fetch-share memoization invalidates when the shared tracking allocation changes", () => {
  const d = cacheFixture();
  const policy: CachePolicy = { ttlMs: 1000, keys: 20, popularity: "even", coalesce: true };
  d.nodes[1].props!.cache = { rules: [], default: policy };
  const paths = Array.from({ length: 16 }, (_, i) => `p-${i}`);
  d.planning!.requestRoutes = paths.map((id) => ({ id, address: { method: "GET", path: `/${id}` } }));
  const earlyCache: CacheTable = {
    rules: paths.map((id) => ({
      id,
      match: { path: { kind: "exact", value: `/${id}` } },
      policy: { ttlMs: 100, keys: 256 },
    })),
  };
  // Earlier in diagram.nodes so its 16 short-TTL rules consume all 4096 tracking slots on the second pass (while rate === 0),
  // then become tracking-ineligible once traffic arrives on the third pass — changing `cache`'s tracked budget from 0 to 20
  // while `cache`'s own rate and fetchMs stay identical.
  d.nodes.unshift(
    {
      id: "early-source",
      stencil: "client.browser",
      label: "Early readers",
      x: 0,
      y: 300,
      props: {
        ratePerSec: 200,
        trafficMix: { mode: "shares", entries: paths.map((routeId) => ({ routeId, share: 1 / paths.length })) },
      },
    },
    { id: "early-hop", stencil: "generic.service", label: "Hop", x: 160, y: 300, props: { latencyMs: 0, jitter: 0 } },
    {
      id: "early",
      stencil: "generic.cdn",
      label: "Early cache",
      x: 320,
      y: 300,
      props: { latencyMs: 0, jitter: 0, cache: earlyCache },
    },
  );
  d.edges.push(
    { id: "early-in", from: "early-source", to: "early-hop", kind: "sync" },
    { id: "early-mid", from: "early-hop", to: "early", kind: "sync" },
    { id: "early-fetch", from: "early", to: "origin", kind: "sync" },
  );
  appendUnrelatedChain(d, 64);

  const spy = vi.spyOn(math, "cacheFetchShare");
  let result: ReturnType<typeof analyzeCapacity>;
  let trackedCalls: (number | undefined)[];
  try {
    result = analyzeCapacity(d);
    trackedCalls = spy.mock.calls.map((call) => call[3]);
  } finally {
    spy.mockRestore();
  }
  const item = result.cacheDemand!.cache[""];
  expect(result.converged).toBe(true);
  expect(item.fetchShare).toBe(math.cacheFetchShare(policy, item.rate, item.fetchMs, 20));
  expect(item.fetchShare).toBeLessThan(1 - item.hitRatio);
  expect(trackedCalls).toEqual([0, 20]);
});
