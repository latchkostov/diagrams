// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as toast from "../../interop/ui/toast";
import type { DiagramFile } from "../../model/types";
import { toFlow } from "../convert";
import type { SummaryHost } from "./code";
import { summaryNeeded, useSummary } from "./useSummary";

/** Orders holds a part of its own; Notes holds no component. */
const file: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", x: 300, y: 0, width: 1700, height: 500 },
    { id: "work", label: "Work", group: "orders", x: 800, y: 80, width: 1100, height: 300 },
    { id: "mail", label: "Mail", x: 2300, y: 0, width: 700, height: 500 },
    { id: "notes", label: "Notes", x: 0, y: 900, width: 400, height: 300 },
  ],
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 200 },
    { id: "api", stencil: "service.node", label: "API", x: 400, y: 200, group: "orders" },
    { id: "jobs", stencil: "aws.sqs", label: "Jobs", x: 900, y: 200, group: "work" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
    { id: "log", stencil: "service.node", label: "Log", x: 2400, y: 300, group: "mail" },
  ],
  edges: [
    { id: "w-a", from: "web", to: "api" },
    { id: "a-j", from: "api", to: "jobs" },
    { id: "j-s", from: "jobs", to: "sender" },
    { id: "j-l", from: "jobs", to: "log" },
  ],
};

const say = vi.spyOn(toast, "notify").mockImplementation(() => ({}) as never);
const announce = vi.fn();
let unmount: () => void;
beforeEach(() => {
  say.mockClear();
  announce.mockClear();
});
afterEach(() => act(() => unmount()));

const setUp = async (collapsed: string[]) => {
  const start = new Set(collapsed);
  await summaryNeeded(new Set(["any"]));
  const now = {} as { it: ReturnType<typeof useSummary> };
  let props = { d: file };
  function Canvas({ d }: typeof props) {
    const { nodes, edges } = toFlow(d);
    now.it = useSummary(nodes, edges, start, "LR", "en");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  unmount = () => root.unmount();
  const show = (next: Partial<typeof props>) =>
    act(() => {
      props = { ...props, ...next };
      root.render(<Canvas {...props} />);
    });
  show({});
  now.it.setHost({
    editor: { select: vi.fn(), getSelection: () => ({ nodeIds: [], edgeIds: [], groupIds: [] }) },
    controller: { dispatch: vi.fn(), whenSelectionMeasured: vi.fn() },
    interaction: { dispatch: vi.fn() },
    announce,
  } as unknown as SummaryHost);
  return { now, show };
};
const cards = (s: ReturnType<typeof useSummary>) => [...s.control.collapsed];

it("opens every boundary around what is gone to, and no other, before it returns", async () => {
  const { now } = await setUp(["orders", "work", "mail"]);
  let opened: boolean | undefined;
  act(() => void (opened = now.it.uncover(["jobs"])));
  expect(opened).toBe(true);
  expect(cards(now.it)).toEqual(["mail"]);
  expect(now.it.nodes.map((n) => n.id)).toContain("jobs");
  act(() => void (opened = now.it.uncover(["jobs", "web"])));
  expect(opened).toBe(false);
});

it("opens both ends of a connection that shares its line, and none for one drawn as itself", async () => {
  const { now } = await setUp(["orders", "mail"]);
  act(() => void now.it.uncover(["w-a"]));
  expect(cards(now.it)).toEqual(["orders", "mail"]);
  act(() => void now.it.uncover(["j-s"]));
  expect(cards(now.it)).toEqual([]);
});

it("collapses nothing, and says nothing, where there is no component", async () => {
  const { now } = await setUp([]);
  expect(["orders", "work", "notes"].map((id) => now.it.control.canCollapse(id))).toEqual([true, true, false]);
  await act(async () => now.it.control.run("collapse", "notes"));
  expect(announce).not.toHaveBeenCalled();
  expect(now.it.ids.size).toBe(0);
  await act(async () => now.it.control.run("collapse", "mail"));
  expect(announce).toHaveBeenCalledOnce();
});

it("tells what's off screen, and gives the diagram as a share link holds it", async () => {
  const { now } = await setUp(["mail"]);
  expect(["sender", "api"].map(now.it.control.cardOf)).toEqual(["mail", undefined]);
  expect(
    now.it.control
      .saved(file)
      .groups!.filter((g) => g.collapsed)
      .map((g) => g.id),
  ).toEqual(["mail"]);
});

it("shows exactly what an agent asks for: nothing is said, and the keyboard stays where it was", async () => {
  const { now } = await setUp(["mail"]);
  const host = {
    editor: {
      select: vi.fn(),
      getSelection: () => ({ nodeIds: ["api", "web"], edgeIds: [], groupIds: [] }),
    },
    controller: { dispatch: vi.fn(), whenSelectionMeasured: vi.fn() },
    interaction: { dispatch: vi.fn() },
    announce,
  };
  now.it.setHost(host as unknown as SummaryHost);
  await act(async () => now.it.control.run("show", "mail"));
  expect(host.editor.select).not.toHaveBeenCalled();
  // Notes holds nothing to sum up.
  await act(async () => now.it.control.run("show", "orders", "mail", "notes"));
  expect(cards(now.it)).toEqual(["orders", "mail"]);
  expect([...now.it.ids]).toEqual(["orders", "mail"]);
  // What was selected inside becomes its card; the rest stays selected.
  expect(host.editor.select).toHaveBeenCalledWith({ nodeIds: ["web"], groupIds: ["orders"], edgeIds: [] });
  expect(host.controller.dispatch).not.toHaveBeenCalled();
  await act(async () => now.it.control.run("show"));
  expect(cards(now.it)).toEqual([]);
  // The whole picture changed.
  expect(host.controller.dispatch).toHaveBeenCalledWith({ type: "fit", reason: "command" });
  expect(announce).not.toHaveBeenCalled();
  expect(host.interaction.dispatch).not.toHaveBeenCalled();
});
