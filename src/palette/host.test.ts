import { describe, expect, it, vi } from "vitest";
import { placeNextTo } from "./canvasHost";
import { paletteHost, publish, type CanvasHost } from "./host";

const box = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });

describe("placeNextTo", () => {
  it("goes one gap to the right (LR), vertically centred on the source", () => {
    const at = placeNextTo(box(0, 0), { width: 100, height: 50 }, [box(0, 0)]);
    expect(at.x).toBeGreaterThan(100 + 50); // centre beyond the source's right edge
    expect(at.y).toBe(25);
  });

  it("steps down past nodes already there", () => {
    const blocker = box(180, 0);
    const at = placeNextTo(box(0, 0), { width: 100, height: 50 }, [box(0, 0), blocker]);
    expect(at.y - 25).toBeGreaterThanOrEqual(50);
  });

  it("goes below for top-to-bottom diagrams", () => {
    const at = placeNextTo(box(0, 0), { width: 100, height: 50 }, [box(0, 0)], "TB");
    expect(at.x).toBe(50);
    expect(at.y).toBeGreaterThan(50);
  });
});

describe("paletteHost", () => {
  it("does not switch simulations while the live session is guarded", () => {
    paletteHost.reset();
    const run = vi.fn();
    const off = publish("session", { run, disabledHint: "Exit slow motion (Esc) first" });
    expect(paletteHost.runSimulation("peak")).toBe(false);
    expect(run).not.toHaveBeenCalled();
    off();
  });
  it("goes live for a simulation without toggling live view off when it's already on", () => {
    paletteHost.reset();
    // Live view is on but its session (a separate chunk) hasn't published itself yet.
    const live = { toggle: vi.fn(), goLive: vi.fn() };
    const offLive = publish("live", live);
    expect(paletteHost.runSimulation("peak")).toBe(true);
    expect(live.goLive).toHaveBeenCalledTimes(1);
    expect(live.toggle).not.toHaveBeenCalled();
    expect(paletteHost.get().pendingRun).toEqual({ documentId: undefined, simulationId: "peak" });
    offLive();
  });
  it("can't run a simulation without a live view", () => {
    paletteHost.reset();
    expect(paletteHost.runSimulation("peak")).toBe(false);
    expect(paletteHost.get().pendingRun).toBeNull();
  });
});

it("a newer gallery request supersedes a palette run during session loading", () => {
  paletteHost.reset();
  const goLive = vi.fn();
  publish("live", { toggle: vi.fn(), goLive });
  expect(paletteHost.runSimulation("palette-run")).toBe(true);
  expect(paletteHost.runSimulation("gallery-run")).toBe(true);
  const run = vi.fn();
  publish("session", { run });
  expect(run.mock.calls).toEqual([["gallery-run", undefined]]);
  expect(paletteHost.get().pendingRun).toBeNull();
});
it("a cancelled run cannot execute when its target publishes", () => {
  paletteHost.reset();
  paletteHost.runSimulation("gallery-run", "example:target");
  paletteHost.cancelRun();
  const run = vi.fn();
  publish("canvas", { documentId: "example:target", live: false } as CanvasHost);
  publish("live", { toggle: vi.fn(), goLive: vi.fn() });
  paletteHost.activateRun();
  publish("session", { run });
  expect(paletteHost.get().pendingRun).toBeNull();
  expect(run).not.toHaveBeenCalled();
});

it("host publications never activate Live; the matching owner activates once", () => {
  paletteHost.reset();
  paletteHost.runSimulation("peak", "example:target");
  const canvas = { documentId: "example:target", live: false } as CanvasHost;
  const goLive = vi.fn();
  publish("canvas", canvas);
  publish("live", { toggle: vi.fn(), goLive });
  expect(goLive).not.toHaveBeenCalled();
  paletteHost.activateRun();
  publish("canvas", { ...canvas, live: true });
  paletteHost.activateRun();
  expect(goLive).toHaveBeenCalledTimes(1);
  paletteHost.cancelRun();
  publish("canvas", canvas);
  paletteHost.activateRun();
  const run = vi.fn();
  publish("session", { run });
  expect(run).not.toHaveBeenCalled();
});

it("hands the session a simulation that isn't in the document", () => {
  paletteHost.reset();
  const goLive = vi.fn();
  publish("live", { toggle: vi.fn(), goLive });
  const draft = { id: "outage-api", title: "API down", traffic: [] };
  expect(paletteHost.runSimulation(draft.id, undefined, draft)).toBe(true);
  expect(goLive).toHaveBeenCalledTimes(1);
  const run = vi.fn();
  publish("session", { run });
  expect(run.mock.calls).toEqual([["outage-api", draft]]);
});
