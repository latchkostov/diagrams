import { describe, expect, it } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import { createSimulationRun } from "./simulation";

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
    expect(window.callers).not.toContain("admin");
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
