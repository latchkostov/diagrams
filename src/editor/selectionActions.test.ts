import { expect, it, vi } from "vitest";
import { ActionRegistry, builtinSections, type ActionContext, type MenuItem, type MenuNode } from "./actions";
import { selectionActions } from "./selectionActions";
import { builtinActions } from "./builtinActions";
import type { SummaryControl } from "./types";
import { surfaceCatalogs } from "../i18n/surfaces";
import { editorHarness } from "../test/editorHarness";
import type { DiagramFile } from "../model/types";

const row = (items: MenuNode[], id: string): MenuItem => {
  const item = items.find((item): item is MenuItem => item.type === "item" && item.id === id);
  if (!item) throw new Error(`Missing row: ${id}`);
  return item;
};

it("indexes endpoint labels with linear reads and labels only selected removal targets", async () => {
  await surfaceCatalogs(["selection"]);
  let reads = 0;
  const nodes = Array.from({ length: 80 }, (_, i) => ({
    get id() {
      reads++;
      return `n${i}`;
    },
    label: `Node ${i}`,
    stencil: "service.node",
    x: i * 300,
    y: 0,
  }));
  const labels = Array.from({ length: 160 }, () => vi.fn(() => ""));
  const diagram: DiagramFile = {
    format: "diagrams/v1",
    title: "Menu projection",
    nodes,
    edges: labels.map((label, i) => ({
      id: `e${i}`,
      from: "n78",
      to: "n79",
      get label() {
        return label();
      },
    })),
  };
  const editor = editorHarness(diagram).api;
  vi.spyOn(editor, "getDiagram").mockReturnValue(diagram);
  const registry = new ActionRegistry(builtinSections);
  registry.register(selectionActions());
  // Ctrl+K on the canvas: the empty canvas right-click leaves the Select tools to the palette and Inspector.
  const context: ActionContext = {
    target: "canvas",
    surface: "palette",
    editor,
    selection: { nodeIds: [], edgeIds: [], groupIds: [] },
  };
  reads = 0;
  for (const label of labels) label.mockClear();
  row(registry.build(context), "selection.select");
  expect(labels.every((label) => label.mock.calls.length === 0)).toBe(true);
  expect(reads).toBeLessThanOrEqual(nodes.length * 12);
  reads = 0;
  context.selection.edgeIds = diagram.edges.map((edge) => edge.id);
  const menu = row(registry.build(context), "selection.select");
  const removal = row(menu.children!, "selection.remove");
  expect(removal.children).toHaveLength(labels.length);
  expect(row(removal.children!, "remove-selection:edge:e159").label).toBe("Node 78 → Node 79");
  expect(labels.every((label) => label.mock.calls.length === 1)).toBe(true);
  expect(reads).toBeLessThanOrEqual(nodes.length * 12);
});

it("Select similar shares the registered node/edge eligibility and execution, excluding annotations", async () => {
  await surfaceCatalogs(["selection"]);
  const editor = editorHarness({
    format: "diagrams/v1",
    title: "Similar",
    nodes: [
      { id: "a", label: "A", stencil: "service.node", x: 0, y: 0 },
      { id: "b", label: "B", stencil: "service.node", x: 300, y: 0 },
    ],
    edges: [{ id: "ab", from: "a", to: "b" }],
    annotations: [{ id: "note", kind: "note", text: "Context", x: 0, y: 100, width: 160, height: 120 }],
  }).api;
  const run = vi.spyOn(editor, "selectSimilar").mockReturnValue(0);
  const registry = new ActionRegistry(builtinSections);
  registry.register(builtinActions());
  for (const [target, nodeId, edgeId, eligible] of [
    ["node", "a", undefined, true],
    ["edge", undefined, "ab", true],
    ["annotation", "note", undefined, false],
    ["node", "gone", undefined, false],
  ] as const) {
    const context: ActionContext = { target, nodeId, edgeId, editor, selection: editor.getSelection() };
    const menu = row(registry.build(context), "selection.select").children!;
    const similar = menu.find((item) => item.type === "item" && item.id === "item.select-similar");
    expect(!!similar).toBe(eligible);
    const palette = registry.build({ ...context, surface: "palette" });
    expect(palette.some((item) => item.type === "item" && item.id === "item.select-similar")).toBe(eligible);
    if (similar?.type === "item") {
      similar.run!();
      expect(run).toHaveBeenLastCalledWith({ nodeId, edgeId });
    }
  }
});

it("the empty canvas right-click keeps its row budget: Select is in Ctrl+K and the Inspector instead", () => {
  const editor = editorHarness({ format: "diagrams/v1", title: "Menus", nodes: [], edges: [] }).api;
  const registry = new ActionRegistry(builtinSections);
  registry.register(selectionActions());
  const selection = { nodeIds: [], edgeIds: [], groupIds: [] };
  const ids = (ctx: ActionContext) => registry.build(ctx).flatMap((n) => (n.type === "item" ? [n.id] : []));
  expect(ids({ target: "canvas", surface: "menu", editor, selection })).not.toContain("selection.select");
  expect(ids({ target: "canvas", editor, selection })).not.toContain("selection.select");
  expect(ids({ target: "canvas", surface: "palette", editor, selection })).toContain("selection.select");
  expect(ids({ target: "selection", surface: "inspector", editor, selection })).toContain("selection.select");
});

it("reads the document once per menu opening and rechecks it when a command runs", async () => {
  await surfaceCatalogs(["selection"]);
  await import("../live/cacheOriginMenu");
  const editor = editorHarness({
    format: "diagrams/v1",
    title: "Menu reads",
    planning: { revision: "p3-w3" },
    nodes: Array.from({ length: 3 }, (_, i) => ({
      id: "n" + i,
      label: "Node " + i,
      stencil: "generic.service",
      x: i * 300,
      y: 0,
    })),
    edges: [{ id: "e", from: "n0", to: "n1", kind: "sync" }],
  }).api;
  const read = vi.spyOn(editor, "getDiagram");
  const registry = new ActionRegistry(builtinSections);
  registry.register(builtinActions());
  const selection = { nodeIds: ["n0", "n1", "n2"], edgeIds: ["e"], groupIds: [] };
  const context: ActionContext = { target: "selection", editor, selection };
  for (const overrides of [
    { target: "node", nodeId: "n0" },
    { target: "edge", edgeId: "e" },
    { target: "edge", edgeId: "e", mode: "live" },
    { surface: "palette" },
    { surface: "inspector" },
  ] as const) {
    read.mockClear();
    registry.build({ ...context, ...overrides });
    expect.soft(read, JSON.stringify(overrides)).toHaveBeenCalledTimes(1);
  }
  read.mockClear();
  const menu = registry.build(context);
  expect.soft(read, "selection menu").toHaveBeenCalledTimes(1);
  expect(row(menu, "selection.tidy")).toBeDefined();
  const change = row(row(menu, "edge.relationship").children!, "relation:message");
  read.mockReturnValue({ format: "diagrams/v1", title: "Empty", nodes: [], edges: [] });
  const update = vi.spyOn(editor, "updateEdges");
  read.mockClear();
  change.run!();
  expect(read).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
  const reopened = registry.build(context);
  expect(reopened.some((item) => item.type === "item" && item.id === "selection.tidy")).toBe(false);
  expect.soft(read).toHaveBeenCalledTimes(2);
});

it("offers what's drawn while boundaries are collapsed: cards, and nothing that's inside one", async () => {
  await surfaceCatalogs(["selection"]);
  const editor = editorHarness({
    format: "diagrams/v1",
    title: "Cards",
    groups: [
      { id: "core", label: "Core", x: 0, y: 0, width: 600, height: 300 },
      { id: "open", label: "Open", x: 900, y: 0, width: 600, height: 300 },
    ],
    nodes: [
      { id: "a", label: "A", stencil: "service.node", x: 40, y: 40, group: "core" },
      { id: "b", label: "B", stencil: "service.node", x: 940, y: 40, group: "open" },
    ],
    edges: [],
  }).api;
  const registry = new ActionRegistry(builtinSections);
  registry.register(selectionActions());
  const tools = (inCard: string[]) => {
    const summary: Partial<SummaryControl> = {
      collapsed: new Set(inCard.length ? ["core"] : []),
      cardOf: (id) => (inCard.includes(id) ? "card" : undefined),
    };
    vi.spyOn(editor, "summary", "get").mockReturnValue(summary as SummaryControl);
    const menu = row(
      registry.build({
        target: "canvas",
        surface: "palette",
        editor,
        selection: { nodeIds: [], edgeIds: [], groupIds: [] },
      }),
      "selection.select",
    ).children!;
    const listed = row(menu, "selection.extend").children!.flatMap((i) =>
      i.type === "item" && i.id.startsWith("extend:node:") ? [i.label] : [],
    );
    return { listed, area: !row(menu, "selection.area").disabled };
  };
  expect(tools([])).toEqual({ listed: ["A", "B"], area: true });
  expect(tools(["a"])).toEqual({ listed: ["B", "Core"], area: true });
  // Nothing on screen to span an area between.
  expect(tools(["a", "b"])).toEqual({ listed: ["Core"], area: false });
});
