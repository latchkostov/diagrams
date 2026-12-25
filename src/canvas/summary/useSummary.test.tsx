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
  let props = { d: file, live: false };
  function Canvas({ d, live }: typeof props) {
    const { nodes, edges } = toFlow(d);
    now.it = useSummary(nodes, edges, start, "LR", live, "en");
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

it("says on going Live that the collapsed view comes back, only when there is one", async () => {
  const { now, show } = await setUp(["mail"]);
  show({ d: { ...file, groups: file.groups!.slice(0, 2), nodes: file.nodes.slice(0, 3), edges: [] } });
  expect(cards(now.it)).toEqual([]);
  show({ live: true });
  expect(say).not.toHaveBeenCalled();
  show({ live: false });
  show({ d: file, live: true });
  expect(say).toHaveBeenCalledOnce();
});

it("tells what's off screen, and gives the diagram as a share link holds it", async () => {
  const { now } = await setUp(["mail"]);
  expect(["sender", "api"].map(now.it.control.hides)).toEqual([true, false]);
  expect(
    now.it.control
      .saved(file)
      .groups!.filter((g) => g.collapsed)
      .map((g) => g.id),
  ).toEqual(["mail"]);
});
