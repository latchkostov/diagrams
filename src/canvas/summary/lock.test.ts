// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { editorHarness } from "../../test/editorHarness";
import type { DiagramAnnotation, DiagramEdge, DiagramFile, DiagramGroup, DiagramNode } from "../../model/types";
import * as toast from "../../interop/ui/toast";
import type { DiagramFlowEdge, FlowNode } from "../types";
import { documentChanges, LOCKED, PATCHES, PLACES, lockEditor } from "./lock";
import { createProjection } from "./project";

const file: DiagramFile = {
  format: "diagrams/v1",
  title: "Orders",
  groups: [
    { id: "core", label: "Core", tone: "aws", x: 300, y: 0, width: 700, height: 300 },
    { id: "edge", label: "Edge", tone: "aws", x: 1400, y: 0, width: 400, height: 300 },
  ],
  nodes: [
    { id: "web", stencil: "client.web", label: "Web", x: 0, y: 100 },
    { id: "api", stencil: "service.node", label: "API", x: 340, y: 100, group: "core" },
    { id: "db", stencil: "postgres", label: "DB", x: 700, y: 100, group: "core" },
    { id: "cdn", stencil: "client.web", label: "CDN", x: 1440, y: 100, group: "edge" },
  ],
  annotations: [{ id: "note", kind: "note", text: "Later", x: 0, y: 600, width: 160, height: 120 }],
  edges: [
    { id: "w-a", from: "web", to: "api" },
    { id: "a-d", from: "api", to: "db" },
  ],
};

/** What works on the document as ever while something is collapsed, and shows. */
const WORKS = [
  "getDocumentVersion getDiagram getNode getEdge getGroup getAnnotation getSelection undoTarget hasClipboard isPrivate prefs setPref",
  "canUndo canRedo undo redo creating stencilAnchor summary asOne",
  // Names, settings and looks: the card, or what's drawn, changes.
  // Turning a connection round shows at once, on the line it's drawn as, and moves nothing (reverses below).
  "reverseEdge",
  "setNodeProps setNodesProps setEdgeProps updateMeta deleteGroupWithContents bringToFront sendToBack",
  "copy cut",
  // The canvas's own: selection, camera, panels.
  "select clearSelection selectSimilar selectionTool openSelectionArea fitView zoomTo100 zoomToSelection startEditing",
  "beginNaming beginEdit endEdit doneNaming openInspector showShortcuts nameNew",
  // Only ever end a drag or a resize, which a summary doesn't start, or a text's own edit.
  "keepClear carryRoutes settleMembership settleBoundaryMembership adoptAfterResize",
]
  .join(" ")
  .split(" ");
/** Overridden one by one: work, but not for a place, a size or a boundary to be in. */
const PARTLY = [...PATCHES, "keepTextClear", "ungroup", "selectAll", "deleteElements", "applyDiagram"];

const setUp = (collapsed = ["core"], d = file) => {
  const h = editorHarness(d);
  Object.assign(h.deps, { setEditing: vi.fn() });
  Object.assign(h.deps.history, {
    replace: (next: { nodes: FlowNode[]; edges: DiagramFlowEdge[] }) => {
      h.setNodes(next.nodes);
      h.setEdges(next.edges);
    },
  });
  const editor = h.api;
  const open = vi.fn();
  const expandAll = vi.fn();
  const project = createProjection();
  const unlock = lockEditor(editor, {
    summary: () => project(h.nodes(), h.edges(), new Set(collapsed))!,
    nodes: h.nodes,
    open,
    expandAll,
  });
  return { ...h, editor, open, expandAll, unlock };
};
const say = vi.spyOn(toast, "notify").mockImplementation(() => ({}) as never);
beforeEach(() => say.mockClear());

describe("the editor while something is collapsed", () => {
  it("has decided about every command it has", () => {
    const commands = Object.keys(editorHarness(file).api);
    const known = new Set<string>([...LOCKED, ...PARTLY, ...WORKS]);
    // A new command: does it put, move or connect something? Then it goes in lock.ts, else in WORKS above. One that
    // takes a patch goes in PATCHES there, whatever it's for: what the patch holds decides.
    expect(commands.filter((c) => !known.has(c)).join()).toBe("");
    expect(WORKS.filter((c) => /^update(?!Meta$)/.test(c)).join()).toBe("");
  });

  it("has decided about every field a patch can have", () => {
    // Complete by its type: a new field doesn't compile until it's here or in PLACES.
    type Field = keyof DiagramNode | keyof DiagramEdge | keyof DiagramGroup | keyof DiagramAnnotation;
    const looks: Record<Exclude<Field, (typeof PLACES)[number]>, true> = {
      ...{ id: true, label: true, sublabel: true, description: true, stencil: true, props: true, tone: true },
      ...{ kind: true, text: true, shape: true, color: true, textSize: true, borderRadius: true, collapsed: true },
      ...{ relation: true, relationOrigin: true },
    };
    expect(PLACES.filter((key) => key in looks)).toEqual([]);
  });

  describe.each(PATCHES)("%s", (name) => {
    const id = { Node: "web", Edge: "w-a", Group: "edge", Annotation: "note" }[
      /^update(\w+?)s?$/.exec(name)![1] as "Node" | "Edge" | "Group" | "Annotation"
    ];
    it.each(PLACES)("refuses %s, whatever else is in the patch", (place) => {
      const { editor, nodes, edges } = setUp();
      const [n, e] = [nodes(), edges()];
      const run = editor[name] as (ids: unknown, patch: object) => void;
      run(name.endsWith("s") ? [id] : id, { label: "Other", [place]: place === "group" ? "core" : 40 });
      expect(nodes()).toBe(n);
      expect(edges()).toBe(e);
      expect(say).toHaveBeenCalledWith("Expand all to move, add or connect things", expect.anything());
    });
  });

  it("keeps a component out of a collapsed boundary it isn't drawn in, and still renames it", () => {
    const { editor, nodes } = setUp();
    editor.updateNode("web", { group: "core" });
    editor.updateNodes(["web", "cdn"], { group: "core" });
    editor.updateGroup("edge", { group: "core" });
    expect(say).toHaveBeenCalledTimes(3);
    expect(nodes().filter((n) => n.data.group === "core")).toHaveLength(2);
    editor.updateNode("web", { label: "Shop" });
    expect(nodes().find((n) => n.id === "web")!.data).toMatchObject({ label: "Shop" });
    expect(say).toHaveBeenCalledTimes(3);
  });

  it("never refuses words: a note may grow with them, and nothing else about its place changes", () => {
    const { editor, nodes } = setUp();
    editor.updateAnnotation("note", { text: "Much longer", height: 300 });
    expect(nodes().find((n) => n.id === "note")).toMatchObject({ height: 300, data: { text: "Much longer" } });
    expect(say).not.toHaveBeenCalled();
    editor.updateAnnotation("note", { text: "Elsewhere", y: 0 });
    editor.updateAnnotation("note", { height: 500 });
    expect(say).toHaveBeenCalledTimes(2);
    expect(nodes().find((n) => n.id === "note")).toMatchObject({ height: 300, position: { x: 0, y: 600 } });
  });

  it("leaves a text where it is after an edit, though it lies over something in the summary", () => {
    const d = { ...file, annotations: [{ ...file.annotations![0], kind: "text" as const, x: 340, y: 20 }] };
    // It grew downwards, over API.
    const before = { x: 340, y: 20, width: 160, height: 40 };
    const { editor, nodes, unlock } = setUp(["core"], d);
    expect(editor.keepTextClear("note", before)).toBeNull();
    expect(nodes().find((n) => n.id === "note")!.position).toEqual({ x: 340, y: 20 });
    expect(say).not.toHaveBeenCalled();
    unlock();
    expect(editor.keepTextClear("note", before)).toBe("node");
  });

  it("reverses a connection to a card, with its sides and bends as they are once expanded", () => {
    const bends = [
      { x: 250, y: 60 },
      { x: 300, y: 90 },
    ];
    const edge = {
      id: "w-a",
      from: "web",
      to: "api",
      sourceSide: "top",
      targetSide: "left",
      waypoints: bends,
    } as const;
    const { editor, unlock } = setUp(["core"], { ...file, edges: [{ ...edge, waypoints: [...bends] }] });
    editor.reverseEdge("w-a");
    unlock();
    expect(editor.getEdge("w-a")).toMatchObject({
      ...{ from: "api", to: "web", sourceSide: "left", targetSide: "top" },
      waypoints: [bends[1], bends[0]],
    });
    expect(say).not.toHaveBeenCalled();
  });

  it("keeps places and sizes computed for the summary out of the document", () => {
    const { nodes, edges } = setUp();
    const project = createProjection();
    const summary = project(nodes(), edges(), new Set(["core"]))!;
    const drawn = (id: string) => summary.nodes.find((n) => n.id === id)!;
    const own = (id: string) => nodes().find((n) => n.id === id)!;
    expect(drawn("cdn").position).not.toEqual(own("cdn").position);
    const run = (...changes: Parameters<typeof documentChanges>[0]) => documentChanges(changes, summary, nodes());
    // As React Flow's updateNode sends it: the drawn node, changed.
    const grown = { ...drawn("cdn"), height: 300 } as FlowNode;
    expect(run({ type: "replace", id: "cdn", item: grown })).toEqual([
      { type: "replace", id: "cdn", item: { ...grown, position: own("cdn").position } },
    ]);
    const edge = own("group:edge");
    expect(run({ type: "replace", id: "group:edge", item: drawn("group:edge") })).toEqual([
      { type: "replace", id: "group:edge", item: expect.objectContaining({ position: edge.position, width: 400 }) },
    ]);
    expect(run({ type: "replace", id: "group:core", item: drawn("group:core") })).toEqual([]);
    expect(run({ type: "position", id: "web", position: { x: 1, y: 1 } })).toEqual([]);
    expect(run({ type: "select", id: "web", selected: true })).toHaveLength(1);
  });

  it("removes an open boundary, never one drawn as a card: what it holds would spill out", () => {
    const { editor, nodes } = setUp();
    editor.ungroup("core");
    expect(say).toHaveBeenCalledOnce();
    editor.ungroup("edge");
    expect(
      nodes()
        .filter((n) => n.type === "boundary")
        .map((n) => n.id),
    ).toEqual(["group:core"]);
    expect(say).toHaveBeenCalledOnce();
  });

  it.each(LOCKED)("%s changes nothing, and says why", (name) => {
    const { editor, nodes, edges } = setUp();
    const [n, e] = [nodes(), edges()];
    (editor[name] as (...args: unknown[]) => unknown)("service.go", { x: 0, y: 0 });
    expect(nodes()).toBe(n);
    expect(edges()).toBe(e);
    expect(say).toHaveBeenCalledWith("Expand all to move, add or connect things", expect.anything());
  });

  it("refuses a size or a place typed in Properties, and still renames", () => {
    const { editor, nodes } = setUp();
    editor.updateGroup("edge", { width: 900 });
    expect(say).toHaveBeenCalledOnce();
    editor.updateGroup("edge", { label: "CDN edge" });
    expect(nodes().find((n) => n.id === "group:edge")).toMatchObject({ width: 400, data: { label: "CDN edge" } });
    expect(say).toHaveBeenCalledOnce();
  });

  it("deletes a card with everything in it, and says how much", () => {
    const { editor, nodes, edges } = setUp();
    editor.deleteElements({ groupIds: ["core"] });
    expect(nodes().map((n) => n.id)).toEqual(["group:edge", "web", "cdn", "note"]);
    expect(edges()).toEqual([]);
    expect(say).toHaveBeenCalledWith(
      "Deleted Core and its 2 components",
      expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
    );
  });

  it("deletes an open boundary as it always did: what's inside stays", () => {
    const { editor, nodes } = setUp();
    editor.deleteElements({ groupIds: ["edge"] });
    expect(nodes().map((n) => n.id)).toEqual(["group:core", "web", "api", "db", "cdn", "note"]);
    expect(say).not.toHaveBeenCalled();
  });

  it("opens what an agent's edit touched, which works on the whole diagram", () => {
    const { editor, nodes, open } = setUp();
    const d = editor.getDiagram();
    editor.applyDiagram({ ...d, nodes: d.nodes.map((n) => (n.id === "db" ? { ...n, x: 760 } : n)) });
    expect(nodes().find((n) => n.id === "db")!.position.x).toBe(760);
    expect(open).toHaveBeenCalledExactlyOnceWith(["db"], []);
  });

  it("opens where an agent only took something away, as far as that's still there", () => {
    const { editor, open } = setUp();
    const d = editor.getDiagram();
    editor.applyDiagram({ ...d, edges: d.edges.filter((e) => e.id !== "a-d") });
    expect(open).toHaveBeenLastCalledWith([], ["core", "core"]);
    editor.applyDiagram({ ...d, nodes: d.nodes.filter((n) => n.id !== "db"), edges: [d.edges[0]] });
    expect(open).toHaveBeenLastCalledWith([], ["core"]);
  });

  it("opens the boundary around one an agent took away with what was in it", () => {
    const d: DiagramFile = {
      ...file,
      groups: [...file.groups!, { id: "data", label: "Data", group: "core", x: 660, y: 40, width: 300, height: 200 }],
      nodes: file.nodes.map((n) => (n.id === "db" ? { ...n, group: "data" } : n)),
    };
    const { editor, open } = setUp(["core", "data"], d);
    const next = editor.getDiagram();
    editor.applyDiagram({
      ...next,
      groups: next.groups!.filter((g) => g.id !== "data"),
      nodes: next.nodes.filter((n) => n.id !== "db"),
      edges: [next.edges[0]],
    });
    expect(new Set(open.mock.calls[0][1])).toEqual(new Set(["core"]));
  });

  it("selects what's drawn with Select all", () => {
    const { editor, nodes } = setUp();
    editor.selectAll();
    expect(nodes().flatMap((n) => (n.selected ? [n.id] : []))).toEqual([
      "group:core",
      "group:edge",
      "web",
      "cdn",
      "note",
    ]);
  });

  it("gives every command back afterwards", () => {
    const { editor, unlock, nodes } = setUp();
    unlock();
    editor.addNode("service.go", { x: 0, y: 600 });
    expect(nodes()).toHaveLength(8);
    expect(say).not.toHaveBeenCalled();
  });
});
