import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { DiagramAnnotation } from "../model/types";
import { ActionRegistry, builtinSections, copyMenu, menuDiagram, type ActionContext, type MenuNode } from "./actions";
import type { EditorApi } from "./types";

// Keep the real logger: incomplete fixtures must fail instead of hiding broken menu predicates.
beforeEach(() => {
  vi.spyOn(console, "error");
});
afterEach(() => {
  try {
    expect(console.error).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

const ctx = (target: ActionContext["target"]): ActionContext => ({
  target,
  selection: { nodeIds: [], edgeIds: [], groupIds: [] },
  editor: {
    getDiagram: () => ({ format: "diagrams/v1", title: "Test", nodes: [], edges: [] }),
    getEdge: () => undefined,
    getNode: () => undefined,
    hasClipboard: () => false,
    canUndo: () => false,
    canRedo: () => false,
    prefs: { snap: true, grid: true, minimap: false, inspector: true },
  } as unknown as EditorApi,
});
const ids = (items: MenuNode[]) =>
  items.map((i) => (i.type === "item" ? i.id : i.type === "header" ? `[${i.label}]` : "---"));

it("keeps every caching-capable stencil's menus within twelve actions, with Copy for AI and Comment", async () => {
  const { commentsPanel } = await import("../canvas/comments/panel");
  commentsPanel.sync(true, "test", true);
  onTestFinished(() => commentsPanel.sync(false));
  const { builtinActions } = await import("./builtinActions");
  const { stencils } = await import("../stencils/registry");
  const { cacheCapable } = await import("../model/caching");
  const registry = new ActionRegistry(builtinSections);
  registry.register([
    ...builtinActions(),
    {
      id: "item.copy-for-ai",
      section: "clipboard",
      targets: ["node"],
      label: "Copy for AI",
      menuGroup: copyMenu,
      modes: ["edit", "live"],
    },
  ]);
  const counts: Record<string, number> = {};
  for (const stencil of stencils.filter((s) => cacheCapable(s.id, s.simRole))) {
    const context = ctx("node");
    const node = { id: "n", label: "Cache", stencil: stencil.id, x: 0, y: 0 };
    context.nodeId = node.id;
    context.selection.nodeIds = [node.id];
    context.editor.getNode = () => node;
    context.editor.getDiagram = () => ({
      format: "diagrams/v1",
      title: "Test",
      planning: { revision: "p3-w3" },
      nodes: [node, { id: "peer", label: "Service behind the cache", stencil: "generic.service", x: 320, y: 0 }],
      edges: [],
    });
    const menu = registry.build(context).filter((row) => row.type === "item");
    counts[stencil.id] = menu.length;
    expect(menu.length, stencil.id).toBeLessThanOrEqual(12);
    for (const row of menu)
      if (row.children)
        expect(
          row.children.filter((child) => child.type === "item").length,
          `${stencil.id}/${row.id}`,
        ).toBeLessThanOrEqual(12);
    expect(menu.some((row) => row.id === "item.comment")).toBe(true);
    const simulation = menu.find((row) => row.id === "node.simulation");
    expect(simulation?.children?.some((child) => child.type === "item" && child.id === "node.add-cache-rules")).toBe(
      true,
    );
    expect(
      menu
        .find((row) => row.id === "item.copy-family")
        ?.children?.filter((row) => row.type === "item")
        .map((row) => row.id),
    ).toEqual(["item.copy", "item.copy-for-ai"]);
    const live = registry.build({ ...context, mode: "live" }).filter((row) => row.type === "item");
    expect(live.find((row) => row.id === "item.copy-family")?.children).toHaveLength(1);
  }
  expect(Object.keys(counts).length).toBeGreaterThanOrEqual(6);
  console.info("Caching menu counts:", JSON.stringify(counts));
});

describe("action registry", () => {
  it("only shares read-only projections while building rows, including for retained child callbacks", () => {
    const registry = new ActionRegistry(builtinSections);
    const context = ctx("canvas");
    const read = vi.spyOn(context.editor, "getDiagram");
    registry.register([{ id: "plain", targets: ["canvas"], section: "edit", label: "Plain" }]);
    registry.build(context);
    expect(read).not.toHaveBeenCalled();
    const chosen = vi.fn();
    registry.register([
      {
        id: "document",
        targets: ["canvas"],
        section: "edit",
        label: (c) => menuDiagram(c).title,
        children: (c) => [
          {
            type: "item",
            id: "pick",
            label: menuDiagram(c).title,
            run: () => chosen(menuDiagram(c).title),
          },
        ],
      },
    ]);
    const parent = registry.build(context).find((item) => item.type === "item" && item.id === "document");
    const child = parent?.type === "item" && parent.children?.[0];
    if (!child || child.type !== "item") throw new Error("Missing child action");
    expect(child.label).toBe("Test");
    expect(read).toHaveBeenCalledOnce();
    read.mockReturnValue({ format: "diagrams/v1", title: "Replacement", nodes: [], edges: [] });
    child.run!();
    expect(chosen).toHaveBeenCalledWith("Replacement");
  });

  it("builds per target, ordered by section with separators", () => {
    const r = new ActionRegistry(builtinSections);
    r.register([
      { id: "del", section: "danger", targets: ["node"], label: "Delete" },
      { id: "rename", section: "edit", targets: ["node"], label: "Rename" },
      { id: "copy", section: "clipboard", targets: ["node", "edge"], label: "Copy" },
      { id: "paste", section: "clipboard", targets: ["canvas"], label: "Paste" },
    ]);
    expect(ids(r.build(ctx("node")))).toEqual(["rename", "---", "copy", "---", "del"]);
    expect(ids(r.build(ctx("canvas")))).toEqual(["paste"]);
  });

  it("offers each action only in the modes it declares (default edit), whatever its id", () => {
    const r = new ActionRegistry(builtinSections);
    r.registerSection({ id: "simulation", order: 5, title: "Live" });
    r.register([
      { id: "rename", section: "edit", targets: ["node"], label: "Rename", modes: ["edit", "live"] },
      { id: "duplicate", section: "edit", targets: ["node"], label: "Duplicate" },
      // Not a `sim.*` id: availability comes from metadata, not naming conventions.
      { id: "capacity.explain", section: "simulation", targets: ["node"], label: "Explain capacity", modes: ["live"] },
      { id: "sim.inject", section: "simulation", targets: ["node"], label: "Inject", modes: ["live"] },
    ]);
    expect(ids(r.build(ctx("node")))).toEqual(["rename", "duplicate"]);
    expect(ids(r.build({ ...ctx("node"), mode: "edit" }))).toEqual(["rename", "duplicate"]);
    expect(ids(r.build({ ...ctx("node"), mode: "live" }))).toEqual([
      "[Live]",
      "capacity.explain",
      "sim.inject",
      "---",
      "rename",
    ]);
  });

  it("live menus from the built-in actions keep only what makes sense mid-run", async () => {
    const { builtinActions } = await import("./builtinActions");
    const r = new ActionRegistry(builtinSections);
    r.register(builtinActions());
    const live = (target: ActionContext["target"]) =>
      r
        .build({ ...ctx(target), nodeId: "n", edgeId: "e", groupId: "g", mode: "live" })
        .flatMap((i) => (i.type === "item" ? [i.id] : []));
    expect(live("node")).toEqual(expect.arrayContaining(["node.properties"]));
    expect(live("node")).toContain("node.rename");
    expect(live("edge")).toContain("edge.edit-label");
    expect(live("group")).toContain("group.rename");
    expect(live("annotation")).not.toContain("annotation.edit");
    expect(live("node")).not.toContain("item.duplicate");
    expect(live("node")).not.toContain("item.delete");
    expect(live("edge")).toEqual(expect.arrayContaining(["node.properties"]));
    expect(live("edge")).not.toContain("edge.reverse");
    expect(live("canvas")).toEqual(expect.arrayContaining(["canvas.properties"]));
    // Exporting is the File menu's and the app's own Export ▸ (src/interop/useInterop.tsx), which marks a private
    // diagram's file "private": true. The editor has no export of its own that could skip it.
    expect(live("canvas")).not.toContain("canvas.export");
    expect(live("canvas")).not.toContain("canvas.add-node");
  });

  it("annotation editing is available only in edit mode", async () => {
    const { builtinActions } = await import("./builtinActions");
    const r = new ActionRegistry(builtinSections);
    r.register(builtinActions());
    const context: ActionContext = {
      ...ctx("annotation"),
      nodeId: "note",
      editor: {
        ...ctx("annotation").editor,
        getAnnotation: (id): DiagramAnnotation | undefined =>
          id === "note" ? { id, kind: "note", text: "Reminder", x: 0, y: 0, width: 240, height: 110 } : undefined,
      } as EditorApi,
    };
    expect(ids(r.build({ ...context, mode: "edit" }))).toContain("annotation.edit");
    expect(ids(r.build({ ...context, mode: "live" }))).not.toContain("annotation.edit");
  });

  it("palette-only actions stay out of context menus but reach the command palette", async () => {
    const { builtinActions } = await import("./builtinActions");
    const r = new ActionRegistry(builtinSections);
    r.register(builtinActions());
    const items = (surface?: "menu" | "palette") =>
      r.build({ ...ctx("canvas"), surface }).flatMap((i) => (i.type === "item" ? [i.id] : []));
    // Each has an always-visible canvas control and a shortcut.
    for (const id of ["canvas.fit", "canvas.undo", "canvas.redo", "canvas.shortcuts"]) {
      expect(items()).not.toContain(id);
      expect(items("palette")).toContain(id);
    }
    // The canvas menu stays well under its 12-item budget, with room for the next feature.
    expect(items().length).toBeLessThanOrEqual(9);
  });

  it("the simulation section stays hidden until a provider registers a visible action", () => {
    const r = new ActionRegistry(builtinSections);
    r.register([{ id: "rename", section: "edit", targets: ["node"], label: "Rename" }]);
    expect(ids(r.build(ctx("node")))).toEqual(["rename"]);
    let running = false;
    const off = r.register([
      { id: "sim.inject", section: "simulation", targets: ["node"], label: "Inject 10 messages", when: () => running },
    ]);
    expect(ids(r.build(ctx("node")))).toEqual(["rename"]);
    running = true;
    expect(ids(r.build(ctx("node")))).toEqual(["rename", "---", "[Live]", "sim.inject"]);
    off();
    expect(ids(r.build(ctx("node")))).toEqual(["rename"]);
  });

  it("resolves dynamic labels, disabled and checked states, and runs with the context", () => {
    const r = new ActionRegistry(builtinSections);
    const seen: string[] = [];
    r.register([
      {
        id: "x",
        section: "edit",
        targets: ["edge"],
        label: (c) => `On ${c.target}`,
        enabled: () => false,
        checked: () => true,
        run: (c) => seen.push(c.target),
      },
    ]);
    const [item] = r.build(ctx("edge"));
    expect(item).toMatchObject({ type: "item", label: "On edge", disabled: true, checked: true });
    if (item.type === "item") item.run?.();
    expect(seen).toEqual(["edge"]);
  });

  it("hides submenus with no items and orders by `order`", () => {
    const r = new ActionRegistry(builtinSections);
    r.register([
      { id: "empty", section: "edit", targets: ["node"], label: "Empty", children: () => [] },
      { id: "b", section: "edit", targets: ["node"], label: "B", order: 20 },
      { id: "a", section: "edit", targets: ["node"], label: "A", order: 10 },
    ]);
    expect(ids(r.build(ctx("node")))).toEqual(["a", "b"]);
  });

  it("re-registering an id replaces it; the old disposer doesn't remove the new one", () => {
    const r = new ActionRegistry(builtinSections);
    const off1 = r.register([{ id: "a", section: "edit", targets: ["node"], label: "Old" }]);
    r.register([{ id: "a", section: "edit", targets: ["node"], label: "New" }]);
    off1();
    expect(r.build(ctx("node"))).toMatchObject([{ label: "New" }]);
  });

  it("a throwing `when` hides the action instead of breaking the menu", () => {
    const r = new ActionRegistry(builtinSections);
    const err = console.error;
    console.error = () => {};
    r.register([
      {
        id: "bad",
        section: "edit",
        targets: ["node"],
        label: "Bad",
        when: () => {
          throw new Error("x");
        },
      },
      { id: "ok", section: "edit", targets: ["node"], label: "Ok" },
    ]);
    expect(ids(r.build(ctx("node")))).toEqual(["ok"]);
    console.error = err;
  });
});

describe("Run simulations on the canvas right-click and in Ctrl+K", () => {
  async function setup() {
    const { builtinActions } = await import("./builtinActions");
    const { checksPanel } = await import("../canvas/checks/checksPanel");
    const { setEditingRuns } = await import("../canvas/checks/editingRuns");
    const r = new ActionRegistry(builtinSections);
    r.register(builtinActions());
    const diagram = {
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [],
      simulations: [{ id: "s", title: "Rush" }] as unknown[],
    };
    const editor = { ...ctx("canvas").editor, getDiagram: () => diagram } as unknown as EditorApi;
    const menu = (surface?: "menu" | "palette", mode?: "edit" | "live") =>
      r.build({ ...ctx("canvas"), editor, surface, mode }).flatMap((i) => (i.type === "item" ? [i] : []));
    const item = (id: string, surface?: "menu" | "palette", mode?: "edit" | "live") =>
      menu(surface, mode).find((i) => i.id === id);
    const state = { running: false };
    const runs = {
      isRunning: () => state.running,
      start: vi.fn(() => void (state.running = true)),
      stop: vi.fn(() => {
        const was = state.running;
        state.running = false;
        return was;
      }),
    };
    // Opening the card notes what had focus: no page here.
    vi.stubGlobal("HTMLElement", function HTMLElement() {});
    checksPanel.setAvailable(true);
    const done = () => {
      setEditingRuns(null);
      checksPanel.setAvailable(false);
      vi.unstubAllGlobals();
    };
    return { checksPanel, setEditingRuns, diagram, menu, item, state, runs, done };
  }
  const RUN = "canvas.run-simulations";
  const STOP = "canvas.stop-simulations";

  it("only while editing a diagram with saved simulations: Run opens the Checks card and plays, Stop stops", async () => {
    const { checksPanel, setEditingRuns, diagram, menu, item, state, runs, done } = await setup();
    try {
      // No editing canvas's runs (the HTML viewer, an embed, read-only): nothing.
      expect(item(RUN)).toBeUndefined();
      setEditingRuns(runs);
      expect(item(RUN)).toMatchObject({ label: "Run simulations", icon: "bolt" });
      expect(item(RUN, "palette")).toMatchObject({ label: "Run simulations" });
      expect(item(STOP)).toBeUndefined();
      // Right after Check diagram, and the canvas menu stays within its 12 rows.
      const ids = menu().map((i) => i.id);
      expect(ids.indexOf(RUN)).toBe(ids.indexOf("canvas.check-diagram") + 1);
      expect(ids.length).toBeLessThanOrEqual(10);
      // Never in live view's menus, nor where checks don't apply (presenting, live), nor without simulations.
      expect(item(RUN, undefined, "live")).toBeUndefined();
      checksPanel.setAvailable(false);
      expect(item(RUN, "palette")).toBeUndefined();
      checksPanel.setAvailable(true);
      const saved = diagram.simulations;
      diagram.simulations = [];
      expect(item(RUN, "palette")).toBeUndefined();
      diagram.simulations = saved;

      // Run opens the Checks card, then plays them there.
      expect(checksPanel.isOpen()).toBe(false);
      item(RUN, "palette")!.run!();
      expect(checksPanel.isOpen()).toBe(true);
      expect(runs.start).toHaveBeenCalledTimes(1);
      // While they play, Stop takes Run's place, in the same row; it stops them and leaves the card open.
      expect(item(RUN)).toBeUndefined();
      const ids2 = menu().map((i) => i.id);
      expect(ids2.indexOf(STOP)).toBe(ids2.indexOf("canvas.check-diagram") + 1);
      expect(item(STOP)).toMatchObject({ label: "Stop simulations", icon: "bolt" });
      item(STOP, "palette")!.run!();
      expect(state.running).toBe(false);
      expect(runs.start).toHaveBeenCalledTimes(1);
      expect(checksPanel.isOpen()).toBe(true);
      // The card already open: Run plays again, in place.
      item(RUN)!.run!();
      expect(runs.start).toHaveBeenCalledTimes(2);

      // Leaving editing clears them; another canvas's clear leaves these alone.
      setEditingRuns(null, { isRunning: () => false, start() {}, stop: () => false });
      expect(item(STOP)).toBeDefined();
      setEditingRuns(null, runs);
      expect(item(RUN)).toBeUndefined();
      expect(item(STOP)).toBeUndefined();
    } finally {
      done();
    }
  });

  it("a row keeps the intent it was shown with: a Stop left open past the run's end never starts one", async () => {
    const { checksPanel, setEditingRuns, item, state, runs, done } = await setup();
    try {
      setEditingRuns(runs);
      item(RUN)!.run!();
      expect(runs.start).toHaveBeenCalledTimes(1);
      // The menu (or Ctrl+K) is built while they play, and stays open...
      const stop = item(STOP, "palette")!;
      expect(stop.label).toBe("Stop simulations");
      // ...while the run ends by itself, and the card is closed.
      state.running = false;
      checksPanel.close();
      stop.run!();
      expect(runs.start).toHaveBeenCalledTimes(1);
      expect(state.running).toBe(false);
      expect(checksPanel.isOpen()).toBe(false);

      // And a Run left open while one starts elsewhere (the card's link) doesn't restart it.
      const run = item(RUN)!;
      runs.start();
      expect(runs.start).toHaveBeenCalledTimes(2);
      run.run!();
      expect(runs.start).toHaveBeenCalledTimes(2);
      // Only the stale Stop above called stop(), and found nothing playing.
      expect(runs.stop).toHaveBeenCalledTimes(1);
      expect(runs.stop.mock.results[0].value).toBe(false);
      expect(state.running).toBe(true);
    } finally {
      done();
    }
  });
});

it("projects Inspector selection actions from registrations, including extensions", () => {
  const registry = new ActionRegistry(builtinSections);
  registry.register([
    {
      id: "extension.inspect",
      section: "arrange",
      targets: ["selection"],
      label: "Extension",
      inspectorSelection: true,
    },
    { id: "extension.canvas", section: "arrange", targets: ["selection"], label: "Canvas" },
  ]);
  expect(ids(registry.build({ ...ctx("selection"), surface: "inspector" }))).toEqual(["extension.inspect"]);
  expect(ids(registry.build(ctx("selection")))).toEqual(["extension.inspect", "extension.canvas"]);
});

it("folds boundary commands within the menu budget while keeping palette and Inspector routes", async () => {
  const { builtinActions } = await import("./builtinActions");
  const registry = new ActionRegistry(builtinSections);
  registry.register(builtinActions());
  const context = ctx("node");
  context.nodeId = "n";
  context.selection.nodeIds = ["n"];
  context.editor.getDiagram = () => ({
    format: "diagrams/v1",
    title: "Test",
    nodes: [{ id: "n", label: "Node", stencil: "service.node", x: 0, y: 0, group: "g" }],
    edges: [],
    groups: [{ id: "g", label: "Boundary", x: 0, y: 0, width: 400, height: 400 }],
  });
  context.editor.getNode = () => context.editor.getDiagram().nodes[0];
  const menu = registry.build(context).filter((i): i is import("./actions").MenuItem => i.type === "item");
  expect(menu.length).toBeLessThanOrEqual(12);
  expect(ids(menu.find((i) => i.id === "selection.boundary")!.children!)).toEqual([
    "selection.add-to-boundary",
    "selection.remove-from-boundary",
    "selection.group",
  ]);
  expect(ids(registry.build({ ...context, surface: "palette" }))).toEqual(
    expect.arrayContaining(["selection.add-to-boundary", "selection.remove-from-boundary", "selection.group"]),
  );
  expect(ids(registry.build({ ...context, surface: "inspector" }))).toEqual([
    "selection.select",
    "---",
    "selection.add-to-boundary",
    "selection.remove-from-boundary",
  ]);
});
