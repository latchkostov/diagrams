// @vitest-environment happy-dom
// A press on "Send traffic into X" is one step of the real history: Undo takes back the press, and no edit from just
// before or just after it.
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as toasts from "../interop/ui/toast";
import type { DiagramFile, DiagramNode } from "../model/types";
import { historyHarness } from "../test/historyHarness";
import { sendTraffic, trafficOffers } from "./trafficOffers";

const card = (id: string, stencil: string, x: number, props?: Record<string, unknown>): DiagramNode => ({
  id,
  stencil,
  label: id,
  x,
  y: 0,
  ...(props && { props }),
});
const into: DiagramFile = {
  format: "diagrams/v1",
  title: "D",
  nodes: [card("web", "service.node", 0), card("before", "service.node", 900), card("after", "service.node", 1800)],
  edges: [{ id: "e", from: "web", to: "before" }],
};
const from: DiagramFile = {
  ...into,
  nodes: [card("user", "client.user", -400, { ratePerSec: 0 }), ...into.nodes],
  edges: [{ id: "u", from: "user", to: "web" }],
};

let h: ReturnType<typeof historyHarness>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(toasts, "notify").mockImplementation(() => 0);
});
afterEach(() => {
  h.unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Names and rates: what the steps here change. */
const now = () => h.last.api.getDiagram().nodes.map((n) => [n.label, n.props?.ratePerSec]);
const remove = (id: string) =>
  act(() => {
    h.last.api.deleteElements({ nodeIds: [id] });
  });
const press = () => {
  let id: string | null = null;
  act(() => void (id = sendTraffic(h.last.api, trafficOffers(h.last.api.getDiagram())[0])));
  expect(id).not.toBeNull();
  return id!;
};

it.each([
  ["a new source", into],
  ["a source that was there", from],
])("%s: edits within the same moment stay steps of their own", (_what, diagram) => {
  h = historyHarness(diagram);
  const states = [now()];
  for (const edit of [() => remove("before"), press, () => remove("after")]) {
    edit();
    states.push(now());
  }
  expect(new Set(states.map((s) => JSON.stringify(s))).size).toBe(4);
  for (const earlier of states.slice(0, -1).reverse()) {
    act(() => h.last.api.undo());
    expect(now()).toEqual(earlier);
  }
  expect(h.last.api.canUndo(false)).toBe(false);
});

it("a name given to the new source afterwards is a step of its own", () => {
  h = historyHarness(into);
  const id = press();
  const pressed = now();
  act(() => {
    const merge = h.last.api.beginNaming("node", id);
    h.last.api.updateNode(id, { label: "Shoppers" }, { merge });
  });
  expect(now()).not.toEqual(pressed);
  act(() => h.last.api.undo());
  expect(now()).toEqual(pressed);
});
