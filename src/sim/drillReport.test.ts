import { beforeAll, describe, expect, it } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import { cacheAsideFixture } from "../lab/cacheAsideFixture";
import { createSimulationRun } from "./simulation";
import { loadScaling } from "./scalingBridge";

const diagram = (): DiagramFile => ({
  format: "diagrams/v2",
  title: "Shop",
  planning: { revision: "p3-w1" },
  nodes: [
    { id: "web", stencil: "client.browser", label: "Shop", x: 0, y: 0 },
    { id: "api", stencil: "generic.service", label: "Checkout", x: 200, y: 0 },
    { id: "pay", stencil: "generic.database", label: "Payments", x: 400, y: 0 },
  ],
  edges: [
    { id: "web-api", from: "web", to: "api", kind: "sync" },
    { id: "api-pay", from: "api", to: "pay", kind: "sync" },
  ],
});

const drill = (timeline: Simulation["timeline"], durationMs = 12_000): Simulation => ({
  id: "s",
  title: "Dependency outage",
  traffic: [{ id: "load", node: "web", shape: { kind: "constant", ratePerSec: 20, durationMs } }],
  timeline,
});

const outage: Simulation["timeline"] = [
  { atMs: 2000, action: { do: "fault", fault: { kind: "node", node: "pay", down: true }, drill: "dependency-outage" } },
  { atMs: 6000, action: { do: "fault", fault: { kind: "node", node: "pay", down: false } } },
];

const finish = (run: ReturnType<typeof createSimulationRun>) => {
  for (let guard = 0; !run.state().done && guard < 10_000; guard++) run.step(100);
  return run.state();
};

describe("drill report", () => {
  it("is absent from runs without fault steps", () => {
    expect(finish(createSimulationRun(diagram(), drill([]))).drills).toBeUndefined();
  });

  it("records a dependency outage window: its loss, affected callers and recovery", () => {
    const state = finish(createSimulationRun(diagram(), drill(outage)));
    expect(state.drills).toHaveLength(1);
    const [window] = state.drills!;
    expect(window).toMatchObject({
      fault: { kind: "node", node: "pay", down: true },
      drill: "dependency-outage",
      startMs: 2000,
      endMs: 6000,
      callers: ["api"],
    });
    expect(window.lost).toBeGreaterThan(0);
    expect(window.recoveredMs).toEqual(expect.any(Number));
    expect(window.recoveredMs).toBeGreaterThanOrEqual(0);
    expect(window.p95Before).toBeGreaterThan(0);
  });

  it("counts a run that drains and ends soon after the restore as recovered, not still losing", () => {
    const [window] = finish(createSimulationRun(diagram(), drill(outage, 6000))).drills!;
    expect(window.endMs).toBe(6000);
    expect(window.recoveredMs).toEqual(expect.any(Number));
  });

  it("names only the cut link's caller for a link fault", () => {
    const d = diagram();
    d.groups = [
      { id: "edge", label: "Edge", x: -40, y: -40, width: 160, height: 320 },
      { id: "core", label: "Core", x: 160, y: -40, width: 320, height: 320 },
    ];
    for (const n of d.nodes) n.group = n.id === "web" ? "edge" : "core";
    d.nodes.push({ id: "admin", stencil: "client.browser", label: "Admin", x: 0, y: 200, group: "edge" });
    d.edges.push({ id: "admin-api", from: "admin", to: "api", kind: "sync" });
    const run = createSimulationRun(
      d,
      drill([
        { atMs: 2000, action: { do: "fault", fault: { kind: "link", edge: "web-api", cut: true } } },
        { atMs: 6000, action: { do: "fault", fault: { kind: "link", edge: "web-api", cut: false } } },
      ]),
    );
    const [window] = finish(run).drills!;
    expect(window.callers).toEqual(["web"]);
  });

  it("keeps an unrestored outage open to the end and marks it unrecovered only when it was restored", () => {
    const state = finish(createSimulationRun(diagram(), drill(outage!.slice(0, 1))));
    const [window] = state.drills!;
    expect(window.endMs).toBeUndefined();
    expect(window.recoveredMs).toBeUndefined();
    expect(window.lost).toBeGreaterThan(0);
  });

  it("replays the same report after a checkpoint restore and is deterministic", () => {
    const a = createSimulationRun(diagram(), drill(outage));
    for (let i = 0; i < 40; i++) a.step(100);
    const mid = a.checkpoint();
    const first = finish(a).drills;
    a.restore(mid);
    expect(finish(a).drills).toEqual(first);
    expect(finish(createSimulationRun(diagram(), drill(outage))).drills).toEqual(first);
  });
});

describe("drill report: callers answering from a fallback", () => {
  const protectedShop = (caller: Record<string, unknown>) => {
    const d = diagram();
    d.planning!.revision = "p3-w2";
    d.edges[1].props = { caller };
    return d;
  };

  it("says who kept answering and how many requests, next to what was lost", () => {
    const [plain] = finish(createSimulationRun(protectedShop({}), drill(outage))).drills!;
    expect(plain).not.toHaveProperty("fallback");
    expect(plain.lost).toBeGreaterThan(70);
    const state = finish(createSimulationRun(protectedShop({ fallback: {} }), drill(outage)));
    const [window] = state.drills!;
    expect(window).toMatchObject({ lost: 0, recoveredMs: 0, callers: ["api"] });
    // Unanswered, each request counted as lost by the database, the service and the shop.
    expect(window.fallback).toEqual([{ node: "api", requests: plain.lost / 3 }]);
    expect(state.expectations).toEqual([]);
  });

  it("reads a fallback only the simulation turns on, and names a service that shares another's fetch", () => {
    const simulation = {
      ...drill(outage),
      setup: { edges: { [diagram().edges[1].id]: { caller: { fallback: {} } } } },
    };
    const [window] = finish(createSimulationRun(protectedShop({}), simulation)).drills!;
    expect(window).toMatchObject({ lost: 0, callers: ["api"] });
    expect(window.fallback).toEqual([{ node: "api", requests: expect.any(Number) as number }]);

    const shared = cacheAsideFixture();
    const cache = shared.nodes.find((n) => n.id === "cache")!;
    cache.props!.cache = { rules: [], default: { ttlMs: 500, keys: 1, coalesce: true } };
    const copy = (id: string, patch: object) => ({
      ...structuredClone(shared.edges.find((e) => e.id === id)!),
      ...patch,
    });
    const caller = shared.edges.find((e) => e.id === "fetch")!.props!.caller as object;
    Object.assign(caller, { fallback: {} });
    shared.nodes.push({ ...structuredClone(shared.nodes[1]), id: "other", label: "Search" });
    shared.edges.push(
      copy("input", { id: "input2", to: "other" }),
      copy("lookup", { id: "lookup2", from: "other" }),
      copy("fetch", {
        id: "fetch2",
        from: "other",
        props: { travelMs: 10, caller: { ...caller, onMiss: "lookup2" } },
      }),
    );
    const both = finish(
      createSimulationRun(shared, {
        id: "s",
        title: "s",
        seed: 7,
        durationMs: 6000,
        traffic: [{ id: "t", node: "source", shape: { kind: "constant", ratePerSec: 20, durationMs: 6000 } }],
        timeline: [{ atMs: 0, action: { do: "fault", fault: { kind: "node", node: "database", down: true } } }],
      }),
    );
    const degraded = (node: string) => Math.round(both.drills![0].fallback!.find((f) => f.node === node)!.requests);
    expect(degraded("service")).toBeGreaterThan(50);
    expect(degraded("other")).toBeGreaterThan(50);
    expect(both.drills![0].lost).toBe(0);
  });

  it("keeps counting while an open breaker outlasts the restore, without calling it a slow recovery", () => {
    const d = protectedShop({ fallback: {}, breaker: { minimumCalls: 5, openMs: 5000 } });
    const run = createSimulationRun(d, drill(outage, 16_000));
    const degraded: number[] = [];
    for (let guard = 0; !run.state().done && guard < 10_000; guard++) {
      run.step(100);
      degraded.push(run.engine.measure({ node: "api", field: "degraded" }) ?? 0);
    }
    const [window] = run.state().drills!;
    expect(window).toMatchObject({ lost: 0, recoveredMs: 0 });
    // The breaker opened at about 2.3 s and again after its test calls at 7.3 s, past the restore at 6 s.
    expect(window.fallback).toEqual([{ node: "api", requests: degraded.at(-1)! }]);
    expect(window.fallback![0].requests).toBeGreaterThan(degraded[59]);
  });

  it("replays the same fallback counts after a checkpoint taken inside the window, at any scale", () => {
    for (const scale of [1, 10]) {
      const run = createSimulationRun(protectedShop({ fallback: {}, breaker: { minimumCalls: 5 } }), {
        ...drill(outage),
        scale,
      });
      for (let i = 0; i < 35; i++) run.step(100);
      const checkpoint = run.checkpoint();
      const expected = finish(run).drills;
      run.restore(checkpoint);
      expect(finish(run).drills).toEqual(expected);
      expect(expected![0].fallback![0].requests).toBeGreaterThan(70);
    }
  });
});

describe("drill report: a deployment", () => {
  const release = (fault: object, more: Simulation["timeline"] = []) =>
    finish(
      createSimulationRun(
        diagram(),
        drill(
          [
            {
              atMs: 2000,
              action: { do: "fault", drill: "deployment", fault: { kind: "deploy", node: "api", ...fault } as never },
            },
            ...more!,
          ],
          25_000,
        ),
      ),
    ).drills!;
  beforeAll(() => loadScaling());

  it("ends by itself once the bad version is undone, and tells what met it", () => {
    const [window] = release({ strategy: "canary", rate: 0.5, rollbackAt: 5 });
    const { served, failed, failedAll, noticedMs, undoneMs, outMs } = window.deploy!;
    expect(window).toMatchObject({ drill: "deployment", startMs: 2000, endMs: undoneMs, callers: ["web"] });
    expect(noticedMs).toBe(undoneMs);
    expect(outMs).toBeUndefined();
    expect(served).toBeGreaterThan(failed);
    expect(failed).toBeGreaterThan(0);
    // Its own failures, each counted once; the messages lost across the diagram count the caller's too.
    expect(failedAll).toBe(failed);
    expect(window.lost).toBeGreaterThanOrEqual(failed);
  });

  it("counts what a gap refused beside what the new version failed", () => {
    const [window] = release({ strategy: "all-at-once", rate: 0.5, rollbackAt: 5 });
    expect(window.deploy!.failedAll).toBeGreaterThan(window.deploy!.failed + 20);
  });

  it("ends when a good version is out, and never while a bad one stays", () => {
    const [good] = release({ strategy: "blue-green" });
    expect(good.endMs).toBe(good.deploy!.outMs);
    expect(good.lost).toBe(0);
    const [bad] = release({ strategy: "blue-green", rate: 0.2 });
    expect(bad.endMs).toBeUndefined();
    expect(bad.deploy!.outMs).toEqual(expect.any(Number));
  });

  it("follows a rollback by hand to its end", () => {
    const undo = { do: "fault", fault: { kind: "deploy", node: "api", strategy: "undo" } } as const;
    const windows = release({ strategy: "blue-green", rate: 0.2 }, [{ atMs: 15_000, action: undo }]);
    expect(windows).toHaveLength(1);
    expect(windows[0].deploy!.noticedMs).toBeUndefined();
    expect(windows[0].endMs).toBe(windows[0].deploy!.undoneMs);
    expect(windows[0].endMs).toBeGreaterThanOrEqual(15_000);
  });
});
