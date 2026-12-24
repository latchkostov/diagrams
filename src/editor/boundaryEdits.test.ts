import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ReactFlowInstance } from "@xyflow/react";
import { toFlow } from "../canvas/convert";
import type { AnnotationFlowNode, DiagramFlowEdge, FlowNode, GroupFlowNode } from "../canvas/types";
import { toast } from "../interop/ui/toastRuntime";
import { ANNOTATION_LIMITS } from "../model/annotations";
import type { DiagramFile } from "../model/types";
import { editorHarness } from "../test/editorHarness";
import {
  boundaryNode,
  boundaryToZone,
  dissolveBoundary,
  groupRects,
  membersAfterResize,
  namedBy,
  patchBoundary,
  regroupBoundaries,
  settleInto,
  wrapInBoundary,
  zoneToBoundary,
} from "./boundaryEdits";
import { createEditor, type EditorDeps } from "./useEditor";

const SIZE = { width: 100, height: 50 };
/** An outer boundary around an inner one with a card, a free card and a zone. */
const file = (): DiagramFile => ({
  format: "diagrams/v1",
  title: "Boundaries",
  groups: [
    { id: "outer", label: "Outer", tone: "aws", x: 0, y: 0, width: 800, height: 600 },
    { id: "inner", label: "Inner", group: "outer", x: 100, y: 100, width: 300, height: 200 },
  ],
  nodes: [
    { id: "card", stencil: "service.go", label: "Card", group: "inner", x: 150, y: 150 },
    { id: "free", stencil: "service.go", label: "Free", x: 1000, y: 100 },
  ],
  annotations: [{ id: "zone", kind: "zone", text: "Area", color: "green", x: 950, y: 50, width: 300, height: 200 }],
  edges: [],
});
const scene = () => toFlow(file()).nodes;
const at = (ns: readonly FlowNode[], id: string) => ns.find((n) => n.id === id)!;
const members = (ns: readonly FlowNode[]) => Object.fromEntries(ns.map((n) => [n.id, n.data.group]));
const selected = (ns: readonly FlowNode[]) => ns.filter((n) => n.selected).map((n) => n.id);

describe("settleInto", () => {
  it("joins the boundary around the centre and grows it, leaving everything else as it was", () => {
    const ns = scene().map((n) => (n.id === "free" ? { ...n, position: { x: 330, y: 200 } } : n));
    const { nodes, left } = settleInto(ns, new Set(["free"]), SIZE);
    expect(at(nodes, "free").data.group).toBe("inner");
    expect(at(nodes, "group:inner").width).toBeGreaterThan(300);
    expect(left.size).toBe(0);
    for (const id of ["group:outer", "card", "zone"]) expect(at(nodes, id)).toBe(at(ns, id));
  });

  it("says which members a boundary lost, and returns the same array when nothing changes", () => {
    const ns = scene();
    expect(settleInto(ns, new Set(["card"]), SIZE).nodes).toBe(ns);
    expect(settleInto(ns, new Set(["missing"]), SIZE).nodes).toBe(ns);
    const out = ns.map((n) => (n.id === "card" ? { ...n, position: { x: 2000, y: 2000 } } : n));
    const r = settleInto(out, new Set(["card"]), SIZE);
    expect(at(r.nodes, "card").data.group).toBeUndefined();
    expect([...r.left]).toEqual([["inner", ["card"]]]);
  });
});

describe("patchBoundary", () => {
  it("settles its members on a resize in place, not on a move, unless told", () => {
    const resize = { width: 40, height: 40 };
    const group = (patch: Parameters<typeof patchBoundary>[2], adopt?: boolean) =>
      at(patchBoundary(scene(), "inner", patch, adopt, SIZE), "card").data.group;
    expect(group(resize)).toBe("outer");
    expect(group(resize, false)).toBe("inner");
    expect(group({ x: 500, y: 300 })).toBe("inner");
    expect(group({ x: 500, y: 300, ...resize })).toBe("inner");
    expect(group({ x: 500, y: 300 }, true)).toBe("outer");
  });

  it("uses its new size before React Flow measures it", () => {
    const ns = scene().map((n) => (n.id === "group:inner" ? { ...n, measured: { width: 300, height: 200 } } : n));
    const next = patchBoundary(ns, "inner", { width: 40, height: 40 }, undefined, SIZE);
    expect(groupRects(next).find((g) => g.id === "inner")).toMatchObject({ width: 40, height: 40 });
    expect(membersAfterResize(next, "outer", SIZE)).toMatchObject({ adopted: [], released: [] });
  });

  it("clears a tone, a parent and a radius that are given as nothing, and leaves the ones not given", () => {
    const patched = (patch: Parameters<typeof patchBoundary>[2]) =>
      boundaryNode(patchBoundary(scene(), "outer", patch, false, SIZE), "outer")!.data;
    expect(patched({ tone: undefined }).tone).toBe("neutral");
    expect(patched({ label: "New" })).toMatchObject({ label: "New", tone: "aws" });
    const inner = patchBoundary(scene(), "inner", { group: "" }, false, SIZE);
    expect(boundaryNode(inner, "inner")!.data.group).toBeUndefined();
    const round = patchBoundary(scene(), "outer", { borderRadius: 12 }, false, SIZE);
    const radius = (patch: Parameters<typeof patchBoundary>[2]) =>
      boundaryNode(patchBoundary(round, "outer", patch, false, SIZE), "outer")!.data.borderRadius;
    expect(radius({ label: "New" })).toBe(12);
    expect(radius({ borderRadius: undefined })).toBeUndefined();
  });
});

describe("wrapping, dissolving and dropping", () => {
  it("wraps by either id of a boundary, keeps what is in it, and selects only the new one", () => {
    const ns = scene().map((n) => ({ ...n, selected: true }));
    const bounds = { x: 80, y: 80, width: 400, height: 300 };
    for (const id of ["inner", "group:inner"]) {
      const next = wrapInBoundary(ns, namedBy([id, "card"]), bounds, "wrap", "neutral")(ns);
      expect(next[0].id).toBe("group:wrap");
      expect(members(next)).toMatchObject({ "group:wrap": "outer", "group:inner": "wrap", card: "inner" });
      expect(selected(next)).toEqual(["group:wrap"]);
    }
  });

  it("gives a dissolved boundary's members to its parent", () => {
    const next = dissolveBoundary(scene(), "inner", "outer");
    expect(boundaryNode(next, "inner")).toBeUndefined();
    expect(members(next)).toMatchObject({ card: "outer", "group:outer": undefined });
  });

  it("puts a dropped boundary in the one now around it, with its members still inside", () => {
    const ns = scene().map((n) => (n.id === "group:inner" ? { ...n, position: { x: 2000, y: 0 } } : n));
    expect(members(regroupBoundaries(ns, ["inner"])(ns))).toMatchObject({ "group:inner": undefined, card: "inner" });
  });
});

describe("boundary and zone conversion", () => {
  it("turns each into the other in place, moving members out or in", () => {
    const ns = scene();
    const toZone = boundaryToZone(ns, boundaryNode(ns, "outer")!, "z");
    if (typeof toZone === "string") throw new Error(toZone);
    const zoned = toZone(ns);
    expect(zoned[0]).toMatchObject({ id: "z", position: { x: 0, y: 0 }, width: 800, height: 600 });
    expect((zoned[0] as AnnotationFlowNode).data).toMatchObject({ kind: "zone", text: "Outer", color: "yellow" });
    expect(members(zoned)).toMatchObject({ "group:inner": undefined, card: "inner" });

    const bounded = zoneToBoundary(ns, at(ns, "zone") as AnnotationFlowNode, "b")(ns);
    expect((bounded[0] as GroupFlowNode).data).toMatchObject({ groupId: "b", label: "Area", tone: "gcp" });
    expect(bounded.some((n) => n.id === "zone")).toBe(false);
    expect(members(bounded)).toMatchObject({ free: "b", card: "inner", "group:inner": "outer" });
    expect(selected(bounded)).toEqual(["group:b"]);
  });

  it("rounds the zone a boundary becomes", () => {
    const ns = scene();
    const outer = { ...boundaryNode(ns, "outer")!, position: { x: 10.6, y: 20.4 }, width: 300.6, height: 200.4 };
    const toZone = boundaryToZone(ns, outer, "z");
    if (typeof toZone === "string") throw new Error(toZone);
    expect(toZone(ns)[0]).toMatchObject({ position: { x: 11, y: 20 }, width: 301, height: 200 });
  });

  it("says why a boundary can't become a zone", () => {
    const ns = scene();
    const outer = boundaryNode(ns, "outer")!;
    const refusal = (n: GroupFlowNode, all: FlowNode[] = ns) => boundaryToZone(all, n, "z");
    const zone = at(ns, "zone");
    const reasons = [
      refusal({ ...outer, data: { ...outer.data, label: "x".repeat(ANNOTATION_LIMITS.maxAnnotationText + 1) } }),
      refusal(outer, Array<FlowNode>(ANNOTATION_LIMITS.maxAnnotations).fill(zone)),
      refusal({ ...outer, position: { x: Infinity, y: 0 } }),
    ];
    for (const reason of reasons) expect(typeof reason).toBe("string");
    expect(new Set(reasons).size).toBe(3);
  });
});

describe("the editor around them", () => {
  it("commits nothing for a refused conversion", () => {
    const d = file();
    d.groups![0].label = "x".repeat(ANNOTATION_LIMITS.maxAnnotationText + 1);
    const { api, nodes } = editorHarness(d);
    const before = nodes();
    const { revision } = api.getDocumentVersion();
    toast.dismiss();
    expect(api.convertGroupToZone("outer")).toBeNull();
    expect(toast.current?.kind).toBe("error");
    expect(nodes()).toBe(before);
    expect(api.getDocumentVersion().revision).toBe(revision);
  });

  it("applies a plan to edits React has not committed yet, and commits each change once", () => {
    // React Flow's store stays at the first render, as it does until its passive effect runs.
    const flow = toFlow(file());
    const setNodes = vi.fn<(ns: FlowNode[]) => void>();
    const hint = vi.fn();
    const rf = {
      getNodes: () => flow.nodes,
      getEdges: () => [],
      getNode: (id: string) => at(flow.nodes, id),
    } as unknown as ReactFlowInstance<FlowNode, DiagramFlowEdge>;
    const deps = {
      meta: flow.meta,
      nodeSize: SIZE,
      history: { hint },
      setNodes,
      setEdges: vi.fn(),
    } as unknown as EditorDeps;
    const { api } = createEditor(rf, deps);
    api.updateNode("free", { label: "Renamed" });
    const id = api.convertZoneToBoundary("zone", { merge: "convert" });
    expect(setNodes).toHaveBeenCalledTimes(2);
    expect(hint.mock.calls).toEqual([[undefined], ["convert"]]);
    expect(at(setNodes.mock.lastCall![0], "free").data).toMatchObject({ label: "Renamed", group: id });
  });

  it("reads the card size when it settles, not when the editor was made", () => {
    const d = file();
    d.nodes[1] = { ...d.nodes[1], x: 390, y: 150 };
    const editor = editorHarness(d);
    const rf = { getNodes: editor.nodes, getEdges: editor.edges } as never;
    const settle = (width: number) => {
      editor.updateDeps(rf, { ...editor.deps, nodeSize: { width, height: 50 } });
      editor.api.settleMembership(["free"]);
      editor.updateDeps(rf, editor.deps);
      return editor.api.getNode("free")!.group;
    };
    // Its centre is just inside the inner boundary when small, and past its edge when wide.
    expect(settle(10)).toBe("inner");
    expect(settle(700)).toBe("outer");
  });
});

it("keeps the extracted modules free of React, toasts and the editor that commits their results", () => {
  for (const name of ["arrangeNodes", "boundaryEdits", "createNodes", "elementPatches", "edgeEdits"]) {
    const source = readFileSync(`src/editor/${name}.ts`, "utf8");
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    expect(
      imports.filter((from) => /^react|@xyflow|toast|useEditor|useHistory/.test(from)),
      name,
    ).toEqual([]);
  }
});
