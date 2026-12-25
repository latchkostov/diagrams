// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import example from "../examples/optional-reviews.json";
import type { DiagramFile } from "../model/types";
import type { Simulation } from "../sim/types";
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
  const onClose = vi.fn();
  const live = {
    controller: {
      getState: () => ({ simulation: over.simulation, inputs: emptyInputs() }),
      measure: ({ field }: { field: string }) => (field === "p95" ? (over.p95 ?? 0) : 40),
    },
    saveSimulation,
  } as unknown as LiveUi;
  const host = document.body.appendChild(document.createElement("div"));
  act(() =>
    (root = createRoot(host)).render(
      <LatencyBudgetDialog
        target={{ nodeId: over.nodeId ?? "page" }}
        editor={{ getDiagram: () => over.diagram ?? diagram }}
        live={live}
        onClose={onClose}
      />,
    ),
  );
  return { saveSimulation, onClose };
}

it("starts from what Live measures, follows the percentile, and keeps a number typed by hand", () => {
  open({ p95: 230 });
  expect(input("value").value).toBe("260");
  set("field", "p50");
  expect(input("value").value).toBe("44");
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
  const { saveSimulation, onClose } = open({ p95: 230 });
  saveSimulation.mockReturnValue(false);
  save();
  expect(saveSimulation).toHaveBeenCalledOnce();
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
