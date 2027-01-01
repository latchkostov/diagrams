import { expect, it, vi } from "vitest";
import example from "../examples/cache-stampede.json";
import type { DiagramFile } from "../model/types";
import type { CacheTable } from "../model/caching";
import { cacheLadder, confirmedCacheFix, cacheRecovers, type CacheFixEvidence } from "./cacheFixPlan";
import { oneFetchPerItem } from "../sim/cachePresets";
import { createSimulationRun } from "../sim/simulation";
import { realSnapshot } from "../sim/units";
import { TroubleWatcher } from "./observedTrouble";
import * as headless from "../sim/headless";
import "../sim/cache/cacheRuntime";
import { staleCalloutFixture } from "../lab/cachePurgeFixture";
import aside from "../../tests/parity/corpus/w3-cache-aside.diagram.json";

it("verifies against a cache-aside origin and keeps refused replay evidence inconclusive", () => {
  const diagram = structuredClone(aside) as DiagramFile;
  const simulation = { ...diagram.simulations![0], timeline: [], durationMs: 20000 };
  const spy = vi.spyOn(headless, "createHeadlessRun").mockImplementation(() => {
    throw new Error("refused");
  });
  try {
    const result = confirmedCacheFix({
      context: { revision: 0, origin: { diagram, simulation, initialTraffic: false }, controls: [] },
      node: "cache",
      rule: "",
      time: 6000,
    });
    expect(spy).toHaveBeenCalledOnce();
    expect(result).toBeUndefined();
  } finally {
    spy.mockRestore();
  }
});

const context = (seed = 7) => {
  const diagram = structuredClone(example) as DiagramFile;
  const simulation = { ...diagram.simulations![0], seed };
  return { revision: 0, origin: { diagram, simulation, initialTraffic: false }, controls: [] };
};

it("each ladder edit equals the inspector preset and the saved comparison; freshness stays fixed", () => {
  const d = example as DiagramFile,
    table = d.nodes[1].props!.cache as CacheTable;
  const steps = cacheLadder(table, "launch");
  expect(steps.map((s) => s.step)).toEqual(["coalesce", "stale"]);
  expect(steps[0].cache.rules[0].policy).toEqual(oneFetchPerItem(table.rules[0].policy));
  expect(steps[0].cache).toEqual(d.simulations![1].setup!.props!.cdn.cache);
  expect(cacheLadder(steps[0].cache, "launch").map((s) => s.step)).toEqual(["stale"]);
  expect(cacheLadder(steps[1].cache, "launch")).toEqual([]);
  expect(cacheLadder(table, "launch", 300)[1].cache.rules[0].policy).toEqual({
    ...table.rules[0].policy,
    coalesce: true,
    staleWhileRevalidateMs: 2000,
  });
  expect(cacheLadder(table, "missing")).toEqual([]);
  expect(cacheLadder({ rules: [], default: { noStore: true } }, "")).toEqual([]);
});

it.each([
  [1, ""],
  [7, ""],
  [17, ""],
  [42, ""],
  [99, ""],
  [7, ", beside something it only depends on"],
])(
  "confirms one fetch per item first with the same seed %s%s",
  (seed, dependsOn) => {
    const proven = vi.fn();
    const c = context(seed);
    const { nodes, edges } = c.origin.diagram;
    if (dependsOn) {
      nodes.push({ id: "vault", stencil: "azure.key-vault", label: "Vault", x: 0, y: 0 });
      edges.unshift({ id: "reads", from: "cdn", to: "vault", kind: "sync", relation: "secret" });
    }
    const run = createSimulationRun(c.origin.diagram, c.origin.simulation, { maxParticles: 0 });
    const watcher = new TroubleWatcher();
    const expiries = new Set<number>();
    let result: ReturnType<typeof confirmedCacheFix>;
    while (run.state().time < 18000) {
      run.step(10);
      if (watcher.observe(realSnapshot(run.engine.snapshot()), c.origin.diagram)[0]?.kind === "cache-stampede") {
        const expiry = run.engine.snapshot().nodes.cdn.cacheDetails!.herd!.expiredAt;
        if (expiries.has(expiry)) continue;
        expiries.add(expiry);
        result = confirmedCacheFix({ context: c, node: "cdn", rule: "launch", time: run.state().time, proven });
        if (result) break;
      }
    }
    expect(result!).toMatchObject({ kind: "cache", step: "coalesce" });
    expect(proven).toHaveBeenCalledOnce();
    // Judged by what happens where the cache fetches from, which has work waiting.
    expect(proven.mock.calls[0][1].maxBacklog).toBeGreaterThan(0);
  },
  20_000,
);

it("requires two observed expiries and every recovery band, not one lucky sample", () => {
  const before: CacheFixEvidence = {
    preBacklog: 2,
    preP95: 250,
    threads: 4,
    maxFetches: 60,
    maxBacklog: 100,
    maxP95: 2000,
    expiries: 3,
    herd: true,
  };
  const after = { ...before, maxFetches: 1, maxBacklog: 6, maxP95: 300, expiries: 2 };
  expect(cacheRecovers(before, after)).toBe(true);
  for (const patch of [{ maxFetches: 2 }, { maxBacklog: 7 }, { maxP95: 301 }, { expiries: 1 }])
    expect(cacheRecovers(before, { ...after, ...patch })).toBe(false);
  expect(cacheRecovers({ ...before, herd: false }, after)).toBe(false);
});

it.each([1, 7, 17, 42, 99])(
  "proves stale serving when coalescing still leaves shoppers waiting at expiry (seed %s)",
  (seed) => {
    const c = context(seed);
    c.origin.diagram = staleCalloutFixture(seed);
    c.origin.simulation = { ...c.origin.diagram.simulations![0], seed };
    const proven = vi.fn();
    const run = createSimulationRun(c.origin.diagram, c.origin.simulation, { maxParticles: 0 });
    const watcher = new TroubleWatcher();
    while (run.state().time < 18000) {
      run.step(10);
      if (watcher.observe(realSnapshot(run.engine.snapshot()), c.origin.diagram)[0]?.kind === "cache-stampede") break;
    }
    const result = confirmedCacheFix({ context: c, node: "cdn", rule: "launch", time: run.state().time, proven });
    expect(result).toMatchObject({
      step: "stale",
      cache: {
        rules: [{ policy: { coalesce: true, staleWhileRevalidateMs: expect.any(Number) } }, { id: "products" }],
      },
    });
    expect(proven).toHaveBeenCalledOnce();
  },
);

it("verifies the requested item independently of another overlapping item's display summary", () => {
  const create = headless.createHeadlessRun;
  const spy = vi.spyOn(headless, "createHeadlessRun").mockImplementation((...args) => {
    const run = create(...args);
    const snapshot = run.engine.snapshot;
    run.engine.snapshot = () => {
      const s = snapshot();
      const details = s.nodes.cdn.cacheDetails;
      if (details?.herd) details.herd = { ...details.herd, rule: "products", item: 2 };
      return s;
    };
    return run;
  });
  try {
    const proven = vi.fn();
    expect(confirmedCacheFix({ context: context(), node: "cdn", rule: "launch", time: 6000, proven })).toMatchObject({
      kind: "cache",
      rule: "launch",
      step: "coalesce",
    });
    expect(proven).toHaveBeenCalledOnce();
    expect(proven.mock.calls[0][1]).toMatchObject({ maxFetches: 1 });
    expect(proven.mock.calls[0][1].expiries).toBeGreaterThanOrEqual(2);
  } finally {
    spy.mockRestore();
  }
});

it("offers no unconfirmed fix for refused, incomplete, over-budget or too-short replays", () => {
  const c = context();
  expect(
    confirmedCacheFix({
      context: c,
      node: "cdn",
      rule: "launch",
      time: 6000,
      budget: { work: 0, messages: { remaining: 100000 } },
    }),
  ).toBeUndefined();
  expect(
    confirmedCacheFix({
      context: c,
      node: "cdn",
      rule: "launch",
      time: 6000,
      budget: { work: 2000000, messages: { remaining: 0 } },
    }),
  ).toBeUndefined();
  // Nine seconds hold one expiry after the first herd that can be judged, not two.
  const short = context();
  short.origin.simulation.durationMs = 9000;
  expect(confirmedCacheFix({ context: short, node: "cdn", rule: "launch", time: 6000 })).toBeUndefined();
  const spy = vi.spyOn(headless, "createHeadlessRun").mockImplementation(() => {
    throw new Error("refused");
  });
  try {
    expect(confirmedCacheFix({ context: c, node: "cdn", rule: "launch", time: 6000 })).toBeUndefined();
  } finally {
    spy.mockRestore();
  }
});

it("detects a herd and its rising origin ahead of thread trouble; a held herd is quiet", () => {
  const c = context(),
    run = createSimulationRun(c.origin.diagram, c.origin.simulation, { maxParticles: 0 });
  const watcher = new TroubleWatcher();
  let seen = false;
  for (let tick = 0; tick < 1800; tick++) {
    run.step(10);
    const trouble = watcher.observe(realSnapshot(run.engine.snapshot()), c.origin.diagram);
    if (trouble[0]?.kind === "cache-stampede") {
      seen = true;
      break;
    }
  }
  expect(seen).toBe(true);
  const fixed = c.origin.diagram.simulations![1];
  const second = createSimulationRun(c.origin.diagram, fixed, { maxParticles: 0 });
  watcher.reset();
  for (let tick = 0; tick < 1000; tick++) {
    second.step(10);
    expect(
      watcher
        .observe(realSnapshot(second.engine.snapshot()), c.origin.diagram)
        .some((t) => t.kind === "cache-stampede"),
    ).toBe(false);
  }
});
