// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { InternalNode, ReactFlowState, NodeChange } from "@xyflow/react";
import { toFlow } from "./convert";
import type { FlowNode, DiagramFlowEdge } from "./types";
import type { GuidesCode } from "./guidesCode";
import { useSmartGuides } from "./useSmartGuides";

/** The guides' download, held: `arrive` and `fail` settle every request so far. */
const download = vi.hoisted(() => {
  let code: unknown;
  let waiting: { resolve: (code: unknown) => void; reject: (error: Error) => void }[] = [];
  return {
    requests: () => waiting.length,
    code: () => code,
    load: () => new Promise((resolve, reject) => waiting.push({ resolve, reject })),
    async arrive() {
      code = await import("./guideLines");
      for (const request of waiting.splice(0)) request.resolve(code);
    },
    fail() {
      for (const request of waiting.splice(0)) request.reject(new Error("offline"));
    },
    reset() {
      code = undefined;
      waiting = [];
    },
  };
});
vi.mock("./guidesCode", () => ({
  guidesCode: () => download.code() as GuidesCode | undefined,
  loadGuidesCode: () => download.load() as Promise<GuidesCode>,
}));
beforeEach(() => download.reset());

/** Two boundaries, one in the other, with a card inside, and a zone that stays put; `root` is dragged. */
async function dragging(
  run: (drag: {
    start: () => void;
    move: (x: number, dragging?: boolean) => NodeChange<FlowNode>[];
    check: (changes: NodeChange<FlowNode>[], x: number) => void;
    applied: ReturnType<typeof vi.fn<(changes: NodeChange<FlowNode>[]) => void>>;
    layer: SVGSVGElement;
    state: ReactFlowState<FlowNode, DiagramFlowEdge>;
  }) => Promise<void>,
) {
  vi.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  const nodes = toFlow({
    format: "diagrams/v1",
    title: "Drag session",
    edges: [],
    groups: [
      { id: "root", label: "Root", x: 0, y: 0, width: 400, height: 300 },
      { id: "inner", label: "Inner", group: "root", x: 83, y: 60, width: 300, height: 200 },
    ],
    nodes: [{ id: "member", group: "inner", stencil: "service.node", label: "Member", x: 113, y: 120 }],
    annotations: [{ id: "zone", kind: "zone", text: "Stationary", x: 800, y: 0, width: 400, height: 300 }],
  }).nodes;
  const state = {
    nodes,
    width: 2000,
    height: 2000,
    transform: [0, 0, 1],
    snapToGrid: true,
    nodeLookup: new Map(
      nodes.map((n) => [
        n.id,
        {
          ...n,
          measured: { width: n.width ?? 220, height: n.height ?? 72 },
          internals: { positionAbsolute: n.position, z: 0, userNode: n },
        } as InternalNode<FlowNode>,
      ]),
    ),
  } as ReactFlowState<FlowNode, DiagramFlowEdge>;
  const store = { getState: () => state };
  const applied = vi.fn<(changes: NodeChange<FlowNode>[]) => void>();
  const layer = { current: document.createElementNS("http://www.w3.org/2000/svg", "svg") };
  let guides!: ReturnType<typeof useSmartGuides>;
  function Harness() {
    guides = useSmartGuides({ store, snap: true, guides: true, layer, apply: applied });
    return null;
  }
  const move = (x: number, dragging = true) =>
    guides.filter([{ id: "group:root", type: "position", position: { x, y: 500 }, dragging }]);
  const check = (changes: NodeChange<FlowNode>[], x: number) => {
    const positions = changes.flatMap((c) => (c.type === "position" ? [[c.id, c.position] as const] : []));
    expect(new Map(positions)).toEqual(
      new Map([
        ["group:root", { x, y: 500 }],
        ["group:inner", { x: x + 83, y: 560 }],
        ["member", { x: x + 113, y: 620 }],
      ]),
    );
  };
  try {
    await act(() => root.render(<Harness />));
    const start = () => guides.start({}, [nodes.find((n) => n.id === "group:root")!], null);
    await run({ start, move, check, applied, layer: layer.current, state });
  } finally {
    await act(() => root.unmount());
    vi.useRealTimers();
  }
}

it("boundary guides exclude moving descendants throughout a drag", () =>
  dragging(async ({ start, move, check, layer, state }) => {
    await download.arrive();
    start();
    check(move(84), 80); // Past the child's old edge at 83: it must not attract its parent.
    check(move(114), 110); // Nor may the member's old edge at 113.
    check(move(804), 800); // The stationary zone is a valid external target.
    expect(layer.dataset.lines).toBe("1");
    check(move(804, false), 800);
    expect(state.snapToGrid).toBe(true);
    expect(layer.hasAttribute("data-on")).toBe(false);
  }));

it("a drag before the guides' code is here snaps to the grid, and they join it when it arrives", () =>
  dragging(async ({ start, move, check, applied, layer }) => {
    start();
    expect(download.requests()).toBe(1);
    check(move(796), 800);
    // Members follow, and nothing is drawn yet.
    expect(layer.childElementCount).toBe(0);
    await download.arrive();
    await vi.advanceTimersByTimeAsync(0);
    expect(layer.dataset.lines).toBe("1");
    // It was there already: nothing moves under the pointer.
    expect(applied).not.toHaveBeenCalled();
    check(move(796, false), 800);
    expect(layer.dataset.lines).toBe("0");
  }));

it("guides that arrive after the drag draw nothing", () =>
  dragging(async ({ start, move, check, applied, layer }) => {
    start();
    check(move(796), 800);
    check(move(796, false), 800);
    await download.arrive();
    await vi.advanceTimersByTimeAsync(0);
    expect(layer.childElementCount).toBe(0);
    expect(applied).not.toHaveBeenCalled();
  }));

it("a failed download leaves the grid, and the next drag asks again", () =>
  dragging(async ({ start, move, check, layer }) => {
    start();
    download.fail();
    await vi.advanceTimersByTimeAsync(0);
    check(move(796), 800);
    check(move(796, false), 800);
    expect(layer.childElementCount).toBe(0);
    start();
    expect(download.requests()).toBe(1);
    await download.arrive();
    await vi.advanceTimersByTimeAsync(0);
    check(move(804), 800);
    expect(layer.dataset.lines).toBe("1");
  }));
