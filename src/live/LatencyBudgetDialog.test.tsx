// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import example from "../examples/optional-reviews.json";
import type { DiagramFile, Simulation } from "../model/types";
import type { LiveUi } from "./context";
import { emptyInputs } from "./playbackInputs";
import { LatencyBudgetDialog } from "./LatencyBudgetDialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});
const diagram = example as unknown as DiagramFile;
const input = (id: string) => document.querySelector<HTMLInputElement>(`[data-testid="latency-budget-${id}"]`)!;
const set = (id: string, value: string) =>
  act(() => {
    const el = input(id);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
const save = () => act(() => input("save").closest("dialog, body")!.querySelector("form")!.requestSubmit());

function open(over: { simulation?: Simulation; p95?: number; diagram?: DiagramFile; nodeId?: string } = {}) {
  const saveSimulation = vi.fn<(sim: Simulation) => boolean | undefined>();
  const editPanelCopy = vi.fn();
  /** The document as it is now: a colleague can change it while the dialog is open. */
  const doc = { now: over.diagram ?? diagram };
  const onClose = vi.fn();
  const live = {
    controller: {
      getState: () => ({ simulation: over.simulation, inputs: emptyInputs() }),
      measure: ({ field }: { field: string }) => (field === "p95" ? (over.p95 ?? 0) : 40),
    },
    saveSimulation,
    editPanelCopy,
  } as unknown as LiveUi;
  const host = document.body.appendChild(document.createElement("div"));
  act(() =>
    (root = createRoot(host)).render(
      <LatencyBudgetDialog
        target={{ nodeId: over.nodeId ?? "page" }}
        editor={{ getDiagram: () => doc.now }}
        live={live}
        onClose={onClose}
      />,
    ),
  );
  return { saveSimulation, editPanelCopy, onClose, doc };
}

it("starts from what Live measures, follows the percentile, and keeps a number typed by hand", () => {
  open({ p95: 230 });
  expect(input("value").value).toBe("260");
  set("field", "p50");
  expect(input("value").value).toBe("45");
  set("value", "75");
  set("field", "p95");
  expect(input("value").value).toBe("75");
});

it("saves into the simulation that plays, and changes a budget that is there instead of adding one", () => {
  const simulation = diagram.simulations![0]!;
  const { saveSimulation, onClose } = open({ simulation, nodeId: "visitors", p95: 6200 });
  expect(input("simulation").value).toBe(simulation.id);
  expect(input("value").value).toBe("1000");
  set("value", "900");
  save();
  const saved = saveSimulation.mock.calls[0]![0];
  expect(saved.expectations!.map((e) => [e.id, e.value, e.when])).toEqual([
    ["answered", 0, "always"],
    ["quick", 900, "always"],
  ]);
  expect(onClose).toHaveBeenCalled();
});

it("stays open when the session doesn't save", () => {
  const { saveSimulation, editPanelCopy, onClose } = open({ p95: 230 });
  saveSimulation.mockReturnValue(false);
  save();
  expect(saveSimulation).toHaveBeenCalledOnce();
  // Nor does the panel's own copy get a budget that wasn't saved.
  expect(editPanelCopy).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("says so when nothing sends traffic, and saves nothing", () => {
  open({
    p95: 0,
    diagram: { ...diagram, nodes: diagram.nodes.filter((n) => n.id !== "visitors"), edges: [], simulations: [] },
  });
  set("value", "75");
  expect(input("new")).toBeTruthy();
  expect(input("save").disabled).toBe(true);
});

it("doesn't bring back a simulation that was deleted meanwhile: it says so and offers the others", () => {
  const simulation = diagram.simulations![0]!;
  const { saveSimulation, onClose, doc } = open({ simulation, p95: 230 });
  set("value", "300");
  doc.now = { ...diagram, simulations: diagram.simulations!.slice(1) };
  save();
  expect(saveSimulation).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(input("gone").textContent).toContain(simulation.title);
  const others = [...input("simulation").querySelectorAll("option")].map((o) => o.value);
  expect(others).not.toContain(simulation.id);
  expect(input("simulation").value).toBe(diagram.simulations![1]!.id);
  // The number typed is still there, and goes into the one that is chosen now.
  save();
  const saved = saveSimulation.mock.calls[0]![0];
  expect(saved.id).toBe(diagram.simulations![1]!.id);
  expect(saved.expectations!.at(-1)).toMatchObject({ value: 300 });
  expect(onClose).toHaveBeenCalled();
});

it("saves a simulation that is still being written, and a new one beside a colleague's of the same name", () => {
  const draft = { ...diagram.simulations![0]!, id: "draft", title: "Draft" };
  const first = open({ simulation: draft, p95: 230 });
  save();
  expect(first.saveSimulation.mock.calls[0]![0].id).toBe("draft");
  act(() => root!.unmount());
  document.body.replaceChildren();
  const second = open({ p95: 230 });
  const theirs = { ...diagram.simulations![0]!, id: "latency-budget" };
  second.doc.now = { ...diagram, simulations: [...diagram.simulations!, theirs] };
  save();
  expect(second.saveSimulation.mock.calls[0]![0].id).toBe("latency-budget-2");
});

it("keeps the one that is still being written when another one was deleted meanwhile", () => {
  const draft = { ...diagram.simulations![0]!, id: "draft", title: "Draft" };
  const { saveSimulation, doc } = open({ simulation: draft, p95: 230 });
  set("simulation", diagram.simulations![0]!.id);
  doc.now = { ...diagram, simulations: diagram.simulations!.slice(1) };
  save();
  expect(saveSimulation).not.toHaveBeenCalled();
  const others = [...input("simulation").querySelectorAll("option")].map((o) => o.value);
  expect(others).toEqual(expect.arrayContaining([...diagram.simulations!.slice(1).map((s) => s.id), "draft"]));
  expect(others).not.toContain(diagram.simulations![0]!.id);
  set("simulation", "draft");
  save();
  expect(saveSimulation.mock.calls[0]![0].id).toBe("draft");
});

it("takes no limit under 1 ms, as the field says", () => {
  open({ p95: 230 });
  set("value", "0.5");
  expect(input("save").disabled).toBe(true);
  set("value", "1");
  expect(input("save").disabled).toBe(false);
});
