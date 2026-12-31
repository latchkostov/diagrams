import "../sim/cache/cacheRuntime";
import { afterEach, expect, it, vi } from "vitest";
import { commentsPanel } from "../canvas/comments/panel";
import { LiveController } from "../live/controller";
import { liveActions, type LiveActionsHost } from "../live/liveActions";
import { liveSubmenus } from "../live/liveSubmenus";
import { hasOwnLatency } from "../model/ownLatency";
import type { DiagramFile } from "../model/types";
import { catalog } from "../stencils/catalog";
import { ActionRegistry, builtinSections, copyMenu, type ActionContext, type MenuItem } from "./actions";
import { builtinActions } from "./builtinActions";
import type { EditorApi } from "./types";

afterEach(() => commentsPanel.sync(false));

/** Every way a component's menu can grow: in a boundary, calling and called, with nothing set up yet. */
const design = (stencil: string): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "Test",
    planning: { revision: "p4-w3" },
    nodes: [
      { id: "n", label: "It", stencil, x: 0, y: 0, group: "g" },
      { id: "from", label: "Caller", stencil: "generic.service", x: -320, y: 0 },
      { id: "to", label: "Called", stencil: "generic.service", x: 320, y: 0 },
      { id: "db", label: "Store", stencil: "generic.database", x: 320, y: 200 },
    ],
    edges: [
      { id: "in", from: "from", to: "n", kind: "sync" },
      { id: "out", from: "n", to: "to", kind: "sync" },
      { id: "out2", from: "n", to: "db", kind: "sync" },
    ],
    groups: [{ id: "g", label: "Boundary", x: 0, y: 0, width: 400, height: 400 }],
  }) as DiagramFile;

it("keeps every component's menu within twelve rows, in Edit and in Live, with Comment and Copy for AI", () => {
  commentsPanel.sync(true, "test", true);
  const rows = { edit: 0, live: 0 };
  const over: string[] = [];
  for (const { id: stencil } of catalog) {
    const diagram = design(stencil);
    const controller = new LiveController(diagram);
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
      ...liveActions(
        {
          controller,
          slowMotionActive: () => false,
          tracing: () => null,
          tracingMessage: () => false,
          canReplayTrace: () => false,
          messageType: () => "Order",
          openInject: vi.fn(),
        } as unknown as LiveActionsHost,
        liveSubmenus,
      ),
    ]);
    const context: ActionContext = {
      target: "node",
      nodeId: "n",
      selection: { nodeIds: ["n"], edgeIds: [], groupIds: [] },
      editor: {
        getDiagram: () => diagram,
        getNode: (id: string) => diagram.nodes.find((n) => n.id === id),
        getEdge: (id: string) => diagram.edges.find((e) => e.id === id),
        hasClipboard: () => true,
        canUndo: () => true,
        canRedo: () => true,
        prefs: { snap: true, grid: true, minimap: false, inspector: true },
      } as unknown as EditorApi,
    };
    for (const mode of ["edit", "live"] as const) {
      const menu = registry.build({ ...context, mode }).filter((row): row is MenuItem => row.type === "item");
      rows[mode] = Math.max(rows[mode], menu.length);
      const all = menu.flatMap((row) => [
        row.id,
        ...(row.children ?? []).flatMap((c) => (c.type === "item" ? c.id : [])),
      ]);
      if (menu.length > 12) over.push(`${stencil} in ${mode}: ${menu.map((row) => row.id).join(", ")}`);
      if (mode === "edit") expect(all, stencil).toContain("item.comment");
      expect(all.includes("node.latency-budget"), `${stencil} in ${mode}`).toBe(hasOwnLatency(diagram, "n"));
    }
    controller.dispose();
  }
  expect(over).toEqual([]);
  // Not a menu that lost its rows.
  expect(rows.edit).toBeGreaterThan(9);
  expect(rows.live).toBeGreaterThan(7);
});
