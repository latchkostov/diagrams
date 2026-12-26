// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { stencilRelation } from "../stencils/relations";
import { stencils } from "../stencils/registry";
import { checksPanel } from "../canvas/checks/checksPanel";
import { commentsPanel } from "../canvas/comments/panel";
import { ActionRegistry, builtinSections, copyMenu, type ActionContext, type MenuNode } from "./actions";
import { builtinActions } from "./builtinActions";
import type { EditorApi } from "./types";

// Every component type's menu while editing, with everything that may be in it: comments, Copy for AI, a boundary to
// leave, others to connect to, routes, cache rules, and What breaks if this goes down?. Live's menus don't have the
// last one (tests/e2e/what-breaks.spec.ts opens them in the app).

beforeEach(() => {
  checksPanel.setAvailable(true);
  commentsPanel.sync(true, "test", true);
});
afterEach(() => {
  checksPanel.setAvailable(false);
  commentsPanel.sync(false);
});

const registry = new ActionRegistry(builtinSections);
registry.register([
  ...builtinActions(),
  {
    id: "item.copy-for-ai",
    section: "clipboard",
    targets: ["node", "edge", "group"],
    label: "Copy for AI",
    menuGroup: copyMenu,
    modes: ["edit", "live"],
  },
]);
const at = { x: 0, y: 0 };
const diagram = (stencil: string): DiagramFile => ({
  format: "diagrams/v1",
  title: "Shop",
  planning: { revision: "p3-w3" },
  groups: [
    { id: "zone", label: "Zone", ...at, width: 900, height: 400 },
    { id: "other", label: "Other zone", ...at, width: 900, height: 400 },
  ],
  nodes: [
    { id: "n", stencil, label: "It", ...at, group: "zone" },
    { id: "orders", stencil: "service.node", label: "Orders", ...at, group: "zone" },
    { id: "stock", stencil, label: "Stock", ...at },
  ],
  edges: [{ id: "e", from: "orders", to: "n", kind: "sync" }],
});
const items = (menu: readonly MenuNode[]) =>
  menu.filter((row): row is Extract<MenuNode, { type: "item" }> => row.type === "item");
function menuOf(d: DiagramFile, target: "node" | "edge" | "group", id: string, more: Partial<ActionContext> = {}) {
  const editor = {
    getDiagram: () => d,
    getNode: (id: string) => d.nodes.find((n) => n.id === id),
    getEdge: (id: string) => d.edges.find((e) => e.id === id),
    getGroup: (id: string) => d.groups?.find((g) => g.id === id),
    hasClipboard: () => true,
    summary: { collapsed: new Set(), canCollapse: () => true, cardOf: () => undefined },
    prefs: {},
  } as unknown as EditorApi;
  const selection = { nodeIds: [], edgeIds: [], groupIds: [], [`${target}Ids`]: [id] };
  return items(registry.build({ target, [`${target}Id`]: id, selection, editor, ...more } as ActionContext));
}
const rows = (...of: Parameters<typeof menuOf>) => menuOf(...of).map((row) => row.id);
/** A connection's is under Simulation: its own menu is full. */
const simulation = (...of: Parameters<typeof menuOf>) =>
  items(menuOf(...of).find((row) => row.id === "edge.simulation")?.children ?? []).map((row) => row.id);

it("has at most twelve rows for every component type, connection and boundary, with What breaks in it", () => {
  const most = { node: 0, edge: 0 };
  for (const { id, simRole } of stencils) {
    const d = diagram(id);
    const node = rows(d, "node", "n");
    const edge = rows(d, "edge", "e");
    expect(node.length, `${id}: ${node.join(" ")}`).toBeLessThanOrEqual(12);
    expect(edge.length, `${id}: ${edge.join(" ")}`).toBeLessThanOrEqual(12);
    expect(simulation(d, "edge", "e").length, id).toBeLessThanOrEqual(12);
    // What only sends traffic, or has none, isn't taken down.
    const under = items(menuOf(d, "node", "n").find((row) => row.id === "node.simulation")?.children ?? []);
    expect([...node, ...under.map((row) => row.id)].includes("item.what-breaks"), id).toBe(
      simRole !== "source" && simRole !== "none" && stencilRelation(id).in !== "telemetry",
    );
    // Never a submenu with one thing in it.
    if (node.includes("node.simulation")) expect(under.length, id).toBeGreaterThan(1);
    most.node = Math.max(most.node, node.length);
    most.edge = Math.max(most.edge, edge.length);
  }
  const boundary = rows(diagram("service.node"), "group", "zone");
  expect(boundary.length, boundary.join(" ")).toBeLessThanOrEqual(12);
  expect(boundary).toContain("item.what-breaks");
  expect(most).toEqual({ node: 12, edge: 12 });
});

it("offers it only while editing, where checks run, and for a connection that carries messages", () => {
  const d = diagram("service.node");
  expect(simulation(d, "edge", "e")).toContain("edge.what-breaks");
  expect(rows(d, "edge", "e", { surface: "palette" })).toContain("edge.what-breaks");
  for (const props of [{ dlq: true }, { deny: true }, { relation: "depends" }] as const) {
    const [e] = d.edges;
    const no = { ...d, edges: ["relation" in props ? { ...e, ...props } : { ...e, props }] };
    expect(simulation(no as DiagramFile, "edge", "e"), JSON.stringify(props)).not.toContain("edge.what-breaks");
    const palette = rows(no as DiagramFile, "edge", "e", { surface: "palette" });
    expect(palette, JSON.stringify(props)).not.toContain("edge.what-breaks");
  }
  expect(rows(d, "node", "n", { mode: "live" })).not.toContain("item.what-breaks");
  expect(simulation(d, "edge", "e", { mode: "live" })).not.toContain("edge.what-breaks");
  checksPanel.setAvailable(false);
  expect(rows(d, "node", "n")).not.toContain("item.what-breaks");
  expect(simulation(d, "edge", "e")).not.toContain("edge.what-breaks");
});

it("does not offer to cut an explicit monitoring flow", () => {
  const d = diagram("grafana");
  d.edges[0].relation = "flow";
  expect(simulation(d, "edge", "e")).not.toContain("edge.what-breaks");
});

it("asks the Checks card, which opens", () => {
  const editor = {} as EditorApi;
  const context = { target: "group", groupId: "zone", selection: { nodeIds: [], edgeIds: [], groupIds: [] }, editor };
  builtinActions().find((a) => a.id === "item.what-breaks")!.run!(context as ActionContext);
  expect(checksPanel.isOpen()).toBe(true);
  expect(checksPanel.asked()).toEqual({ kind: "boundary", id: "zone" });
  checksPanel.close();
  expect(checksPanel.asked()).toBeNull();
});
