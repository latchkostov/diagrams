// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { editorHarness } from "../../test/editorHarness";
import type { DiagramFile } from "../../model/types";
import * as toast from "../../interop/ui/toast";
import type { DiagramFlowEdge, FlowNode } from "../types";
import { LOCKED, lockEditor } from "./lock";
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
  "updateNode setNodeProps updateNodes setNodesProps updateAnnotations updateGroups updateEdge setEdgeProps updateMeta",
  "reverseEdge ungroup deleteGroupWithContents convertGroupToZone convertZoneToBoundary bringToFront sendToBack",
  "groupNodes copy cut",
  // The canvas's own: selection, camera, panels.
  "select clearSelection selectSimilar selectionTool openSelectionArea fitView zoomTo100 zoomToSelection startEditing",
  "beginNaming beginEdit endEdit doneNaming openInspector showShortcuts nameNew",
  // Only ever end a drag or a resize, which a summary doesn't start, or a text's own edit.
  "keepClear carryRoutes settleMembership settleBoundaryMembership adoptAfterResize keepTextClear",
]
  .join(" ")
  .split(" ");
/** Overridden one by one: work, but not for a place or a size. */
const PARTLY = ["updateGroup", "updateAnnotation", "updateEdges", "selectAll", "deleteElements", "applyDiagram"];

const setUp = (collapsed = ["core"]) => {
  const h = editorHarness(file);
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
    // A new command: does it put, move or connect something? Then it goes in lock.ts, else in WORKS above.
    expect(commands.filter((c) => !known.has(c)).join()).toBe("");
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
    expect(nodes().map((n) => n.id)).toEqual(["group:edge", "web", "cdn"]);
    expect(edges()).toEqual([]);
    expect(say).toHaveBeenCalledWith(
      "Deleted Core and its 2 components",
      expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
    );
  });

  it("deletes an open boundary as it always did: what's inside stays", () => {
    const { editor, nodes } = setUp();
    editor.deleteElements({ groupIds: ["edge"] });
    expect(nodes().map((n) => n.id)).toEqual(["group:core", "web", "api", "db", "cdn"]);
    expect(say).not.toHaveBeenCalled();
  });

  it("opens what an agent's edit touched, which works on the whole diagram", () => {
    const { editor, nodes, open } = setUp();
    const d = editor.getDiagram();
    editor.applyDiagram({ ...d, nodes: d.nodes.map((n) => (n.id === "db" ? { ...n, x: 760 } : n)) });
    expect(nodes().find((n) => n.id === "db")!.position.x).toBe(760);
    expect(open.mock.calls[0][0]).toContain("db");
  });

  it("selects what's drawn with Select all", () => {
    const { editor, nodes } = setUp();
    editor.selectAll();
    expect(nodes().flatMap((n) => (n.selected ? [n.id] : []))).toEqual(["group:core", "group:edge", "web", "cdn"]);
  });

  it("gives every command back afterwards", () => {
    const { editor, unlock, nodes } = setUp();
    unlock();
    editor.addNode("service.go", { x: 0, y: 600 });
    expect(nodes()).toHaveLength(7);
    expect(say).not.toHaveBeenCalled();
  });
});
