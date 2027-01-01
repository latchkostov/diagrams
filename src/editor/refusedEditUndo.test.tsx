// @vitest-environment happy-dom
// A refused edit let through later is one step of the real history: Undo takes back the edit and the route table's
// change together, and nothing done before the click.
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { isDiagramNode } from "../canvas/types";
import * as toasts from "../interop/ui/toast";
import { routingFixture } from "../lab/routingFixture";
import type { RouteTable } from "../model/requestRouting";
import { historyHarness } from "../test/historyHarness";

let last: ReturnType<typeof historyHarness>["last"];
let unmount: () => void;
let toast: MockInstance<typeof toasts.notify>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  toast = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
});
afterEach(() => {
  unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (cut?: string) => {
  const d = routingFixture();
  d.edges = d.edges.filter((e) => e.id !== cut);
  ({ last, unmount } = historyHarness(d));
};
const click = () => act(() => toast.mock.calls.at(-1)![1]!.action!.run());
const labels = () => last.state.nodes.filter(isDiagramNode).map((n) => n.data.label);
const targets = () =>
  (
    last.state.nodes.filter(isDiagramNode).find((n) => n.id === "kong")!.data.props!.routeTable as RouteTable
  ).rules.flatMap((r) => r.targets.map((x) => x.edgeId));
const lines = () => last.state.edges.map((e) => e.id);

it("undoes a repaired edit alone, and then what was typed just before the click", async () => {
  open();
  const start = [labels(), targets(), lines()];
  act(() => last.api.updateEdge("kong-orders", { relation: "depends" }, { merge: "typing" }));
  await vi.dynamicImportSettled();
  // Not recorded yet when the button is clicked, and typed with the same tag as the refused edit.
  act(() => last.api.updateNode("app", { label: "Renamed" }, { merge: "typing" }));
  const typed = [labels(), targets(), lines()];
  click();
  const relation = () => last.state.edges.find((e) => e.id === "kong-orders")!.data!.relation;
  expect(relation()).toBe("depends");
  expect(targets()).toEqual(["kong-canary", "kong-search"]);

  act(() => last.api.undo());
  expect(relation()).toBeUndefined();
  expect([labels(), targets(), lines()]).toEqual(typed);
  act(() => last.api.undo());
  expect([labels(), targets(), lines()]).toEqual(start);
  expect(last.api.canUndo(false)).toBe(false);
  act(() => last.api.redo());
  act(() => last.api.redo());
  expect(relation()).toBe("depends");
  expect(targets()).toEqual(["kong-canary", "kong-search"]);
});

it("undoes a new card, its name, its line and the table's change in one step", async () => {
  open("kong-orders");
  const start = [labels(), targets(), lines()];
  act(() =>
    last.api.asOne(() => {
      const id = last.api.addNode("generic.service");
      if (!id) return;
      last.api.updateNode(id, { label: "Named" }, { merge: `new:${id}` });
      last.api.connect(id, "search");
    }),
  );
  await vi.dynamicImportSettled();
  expect(last.api.canUndo(false)).toBe(false);
  click();
  expect(labels()).toContain("Named");
  expect(lines()).toHaveLength(start[2].length + 1);
  expect(targets()).toEqual(["kong-canary", "kong-search"]);
  act(() => last.api.undo());
  expect([labels(), targets(), lines()]).toEqual(start);
  expect(last.api.canUndo(false)).toBe(false);
});
