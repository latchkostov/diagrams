import type { ReactFlowInstance } from "@xyflow/react";
import { expect, it, vi } from "vitest";
import { toFlow } from "../canvas/convert";
import type { DiagramFlowEdge, FlowNode } from "../canvas/types";
import { createEditor, type EditorDeps } from "./useEditor";

const scene = () =>
  toFlow({
    format: "diagrams/v1",
    title: "Lookup",
    nodes: [{ id: "a", label: "Alpha", stencil: "service.go", x: 1.8, y: -2.4, group: "outer" }],
    edges: [{ id: "edge", from: "a", to: "box", sourceSide: "bottom", waypoints: [{ x: 30, y: 40 }] }],
    groups: [
      { id: "outer", label: "Outer", x: 0, y: 0, width: 520, height: 320 },
      { id: "inner", label: "Inner", group: "outer", x: 10, y: 12, width: 240, height: 200 },
    ],
    annotations: [
      { id: "box", kind: "shape", shape: "rect", text: "Box", group: "outer", x: 33.6, y: 72, width: 45, height: 50 },
    ],
    layerOrder: ["box", "a"],
  });

function harness(flow: ReturnType<typeof toFlow>) {
  const committed = {
    getNodes: vi.fn(() => flow.nodes),
    getEdges: vi.fn(() => flow.edges),
  };
  const rf = { getNodes: () => [], getEdges: () => [] } as unknown as ReactFlowInstance<FlowNode, DiagramFlowEdge>;
  const deps = { meta: flow.meta } as EditorDeps;
  return { ...createEditor(rf, deps, committed), committed, deps, rf };
}

it("matches saved values and drops stale parent references without changing canvas data", () => {
  const flow = scene();
  const { api } = harness(flow);
  const box = flow.nodes.find((n) => n.id === "box")!;
  box.width = undefined;
  box.measured = { width: 91.6 };
  const check = () => {
    const d = api.getDiagram();
    expect(api.getNode("a")).toStrictEqual(d.nodes[0]);
    expect(api.getGroup("inner")).toStrictEqual(d.groups?.find((g) => g.id === "inner"));
    expect(api.getAnnotation("box")).toStrictEqual(d.annotations?.[0]);
    expect(api.getEdge("edge")).toStrictEqual(d.edges[0]);
  };
  check();
  expect(api.getAnnotation("box")?.width).toBe(92);
  expect(api.getNode("box")).toBeUndefined();
  expect(api.getAnnotation("a")).toBeUndefined();
  expect(api.getGroup("group:inner")).toBeUndefined();
  expect(api.getEdge("missing")).toBeUndefined();
  const before = flow.nodes;
  flow.nodes = before.filter((n) => n.id !== "group:outer");
  check();
  expect(api.getGroup("outer")).toBeUndefined();
  expect(api.getNode("a")?.group).toBeUndefined();
  expect(box.data.group).toBe("outer");
  flow.nodes = before;
  check();
});

it("observes same-ID replacements from the committed store and returns fresh records", () => {
  const flow = scene();
  const { api, rf, deps, updateDeps } = harness(flow);
  api.getNode("a")!.label = "Edited copy";
  api.getEdge("edge")!.label = "Edited copy";
  expect(api.getNode("a")?.label).toBe("Alpha");
  expect(api.getEdge("edge")?.label).toBeUndefined();
  const next = scene();
  const node = next.nodes.find((n) => n.type === "diagram")!;
  node.position = { x: 321, y: 123 };
  next.edges[0].target = "new";
  updateDeps(rf, deps, { getNodes: () => next.nodes, getEdges: () => next.edges });
  expect(api.getNode("a")?.x).toBe(321);
  expect(api.getEdge("edge")?.to).toBe("new");
});

it("reads only requested records and indexes each committed collection at most once", () => {
  let positions = 0,
    sources = 0,
    ids = 0;
  const flow = toFlow({
    format: "diagrams/v1",
    title: "Many cards",
    nodes: Array.from({ length: 1500 }, (_, i) => ({ id: String(i), stencil: "service.go", label: "A", x: i, y: 0 })),
    edges: Array.from({ length: 1499 }, (_, i) => ({ id: "e" + i, from: String(i), to: String(i + 1) })),
  });
  function countReads<T extends object>(item: T, key: keyof T, count: () => void) {
    const value = item[key];
    Object.defineProperty(item, key, {
      get: () => {
        count();
        return value;
      },
    });
  }
  for (const n of flow.nodes) {
    countReads(n, "id", () => ids++);
    countReads(n, "position", () => positions++);
  }
  for (const edge of flow.edges) {
    countReads(edge, "id", () => ids++);
    countReads(edge, "source", () => sources++);
  }
  const { api, committed } = harness(flow);
  for (let i = 0; i < 100; i++) expect(api.getNode(String(1499 - i))?.x).toBe(1499 - i);
  const edgesReadForNodes = committed.getEdges.mock.calls.length;
  committed.getNodes.mockClear();
  for (let i = 0; i < 100; i++) expect(api.getEdge("e" + (1498 - i))?.from).toBe(String(1498 - i));
  expect(edgesReadForNodes).toBe(0);
  expect(committed.getNodes).not.toHaveBeenCalled();
  // Read each ID once to index its array, then at most once per requested projection.
  expect(ids).toBeLessThanOrEqual(flow.nodes.length + flow.edges.length + 200);
  expect(positions).toBeLessThanOrEqual(200);
  expect(sources).toBeLessThanOrEqual(100);
});
