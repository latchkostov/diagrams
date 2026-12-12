// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { watchBadgeViewport } from "./badgeViewport";
import { suspendFrameCapture } from "../canvas/camera/frameCapture";
import * as semantics from "./badgeSemantics";
import type { LiveController } from "./controller";

it("refreshes every readout synchronously for nested captures, then resumes viewport filtering", () => {
  const root = document.createElement("div");
  root.innerHTML = '<div class="react-flow__viewport"></div>';
  const changed = vi.fn();
  const dispose = watchBadgeViewport(root.firstElementChild as HTMLElement, changed);
  const query = changed.mock.calls[0][0] as unknown;
  expect(query).toBeTypeOf("function");
  const viewport = root.firstElementChild!;
  const restore = suspendFrameCapture(viewport);
  expect(changed).toHaveBeenLastCalledWith(null);
  expect(changed).toHaveBeenCalledTimes(2);
  const nested = suspendFrameCapture(viewport);
  nested();
  expect(changed).toHaveBeenCalledTimes(2);
  restore();
  expect(changed).toHaveBeenLastCalledWith(query);
  dispose();
  suspendFrameCapture(viewport)();
  expect(changed).toHaveBeenCalledTimes(3);
});

it("does not publish a resume to an unmounted readout during capture cleanup", () => {
  const root = document.createElement("div");
  root.innerHTML = '<div class="react-flow__viewport"></div>';
  const changed = vi.fn();
  const dispose = watchBadgeViewport(root.firstElementChild as HTMLElement, changed);
  const restore = suspendFrameCapture(root.firstElementChild!);
  expect(changed).toHaveBeenCalledTimes(2);
  dispose();
  restore();
  expect(changed).toHaveBeenCalledTimes(2);
});

it("does no semantic DOM work for pans with unchanged membership, but refreshes entrants and publications", () => {
  const visits: string[][] = [];
  const refresh = vi.spyOn(semantics, "refresh").mockImplementation((badges) => {
    visits.push(Array.from(badges, (badge) => badge.dataset.testid!));
  });
  const layer = document.createElement("div");
  layer.innerHTML =
    '<div data-testid="node-badge-0"></div><div data-testid="node-badge-1"></div><div data-testid="node-badge-2"></div>';
  let geometryChanged = () => {};
  let published = () => {};
  const nodes = [0, 10000].map((x, i) => ({
    id: String(i),
    measured: { width: 220, height: 72 },
    internals: { positionAbsolute: { x, y: 0 } },
  }));
  let state = {
    nodes,
    nodeLookup: new Map(nodes.map((n) => [n.id, n])),
    transform: [0, 0, 1],
    width: 1000,
    height: 800,
  } as unknown as ReturnType<NonNullable<Parameters<typeof watchBadgeViewport>[3]>["getState"]>;
  const controller = {
    getState: () => ({}),
    currentDiagram: {},
    subscribe: (run: () => void) => {
      published = run;
      return () => {};
    },
  } as unknown as Pick<LiveController, "subscribe" | "getState" | "currentDiagram">;
  const dispose = watchBadgeViewport(layer, () => {}, controller, {
    getState: () => state,
    subscribe: (run) => {
      geometryChanged = run;
      return () => {};
    },
  });
  try {
    expect(refresh).toHaveBeenCalledTimes(1);
    for (const x of [10, 20, 30]) {
      state = { ...state, transform: [x, 0, 1] };
      geometryChanged();
    }
    expect(refresh).toHaveBeenCalledTimes(1);
    published();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(visits[1]).toEqual(["node-badge-1", "node-badge-2"]);
    state = { ...state, transform: [-10000, 0, 1] };
    geometryChanged();
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(visits[2]).toEqual(["node-badge-0", "node-badge-1"]);
    expect(refresh.mock.calls.at(-1)![2]).toEqual(new Set(["1"]));
  } finally {
    dispose();
    refresh.mockRestore();
  }
});
