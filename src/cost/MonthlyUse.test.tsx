// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import longPolling from "../examples/long-polling-cost.json";
import type { EditorApi } from "../editor/types";
import type { DiagramPrices } from "../model/prices";
import type { DiagramFile, Simulation } from "../model/types";
import { MonthlyUse } from "./MonthlyUse";
import { NodeCost } from "./NodeCost";
import { costReport } from "./usage";

vi.mock("./usage", async (original) => {
  const module = await original<typeof import("./usage")>();
  return { ...module, costReport: vi.fn(module.costReport) };
});
const counted = vi.mocked(costReport);

const example = longPolling as unknown as DiagramFile;
const [short, long] = example.simulations!;
let root: Root;
let box: HTMLElement;
const at = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(() => at(id)!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const withProps = (d: DiagramFile, id: string, props: Record<string, unknown>): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});
/** The panel over a diagram that its own edits change. */
function panel(start: DiagramFile, simulation: Simulation = short, only?: string, late = false) {
  let diagram = start;
  const render = (sim = simulation) => {
    simulation = sim;
    act(() =>
      root.render(
        only ? (
          <NodeCost diagram={diagram} simulation={sim} id={only} editor={editor} />
        ) : (
          <MonthlyUse diagram={diagram} simulation={sim} editor={editor} />
        ),
      ),
    );
  };
  const change = (next: DiagramFile) => {
    diagram = next;
    if (!late) render();
  };
  const editor = {
    getDiagram: () => diagram,
    select: () => {},
    updateMeta: ({ prices }: { prices?: DiagramPrices }) => change({ ...diagram, prices }),
    setNodeProps: (id: string, props: Record<string, unknown>) => change(withProps(diagram, id, props)),
  } as unknown as EditorApi;
  render();
  return { render, diagram: () => diagram };
}
function type(id: string, text: string) {
  const field = at(id) as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => field.form!.requestSubmit());
}
const faster = (step: number): Simulation => ({ ...short, multipliers: { traffic: 1 + step / 10 } });

it("counts only its own side while a slider moves", () => {
  const { render } = panel(example);
  const compare = at("cost-compare") as HTMLSelectElement;
  act(() => {
    compare.value = long.id;
    compare.dispatchEvent(new Event("change", { bubbles: true }));
  });
  counted.mockClear();
  for (const step of [1, 2, 3]) render(faster(step));
  expect(counted.mock.calls.map(([, sim]) => sim?.id === long.id)).toEqual([false, false, false]);

  // Against how it was opened: that side is counted once, when there's first something to compare.
  act(() => {
    compare.value = "";
    compare.dispatchEvent(new Event("change", { bubbles: true }));
  });
  counted.mockClear();
  for (const step of [4, 5]) render(faster(step));
  expect(counted).toHaveBeenCalledTimes(2);
});

it("still compares with how it was opened after a look at another simulation", () => {
  const { render } = panel(example);
  render(faster(5));
  expect(at("cost-total-change")!.textContent).toContain("50%");
  const compare = at("cost-compare") as HTMLSelectElement;
  for (const value of [long.id, ""])
    act(() => {
      compare.value = value;
      compare.dispatchEvent(new Event("change", { bubbles: true }));
    });
  expect(at("cost-total-change")!.textContent).toContain("50%");
});

// Live passes an edit on a moment after it's made, when the form is already gone.
it.each([false, true])("keeps the keyboard in a closed row once its missing value is set (late: %s)", (late) => {
  const { render } = panel(withProps(example, "status", { costInputs: {} }), short, undefined, late);
  click("cost-need-memoryMB");
  type("cost-set-memoryMB", "256");
  if (late) expect(document.activeElement).toBe(at("cost-need-memoryMB"));
  render();
  expect(at("cost-line-status-gbSeconds")!.textContent).not.toContain("Set memory");
  expect(document.activeElement).toBe(at("cost-how-status"));
});

it("says without being opened that a function can't handle what arrives", () => {
  panel(withProps(example, "status", { api: { maxInFlight: 5 } }));
  expect(at("cost-how-status")!.getAttribute("aria-expanded")).toBe("false");
  expect(at("cost-note-overloaded")!.textContent).toContain("More arrives than it can handle");
  click("cost-how-status");
  expect(box.querySelectorAll('[data-testid="cost-note-overloaded"]')).toHaveLength(1);
});

it("names a price's quantity and component, and shows the currency's own decimals", () => {
  panel(example);
  const price = at("cost-line-status-requests")!.querySelector('[data-testid="cost-price-requests"]')!;
  expect(price.textContent).toBe("$0.50 per 1,000,000");
  expect(price.getAttribute("aria-label")).toBe("$0.50 per 1,000,000. Change the price for Requests, Order status");
});

it("takes a pasted price in this currency and refuses another's by name", () => {
  const { diagram } = panel(example);
  const requests = () => diagram().prices!.stencils["aws.lambda"].requests.price;
  act(() =>
    at("cost-line-status-requests")!.querySelector<HTMLElement>('[data-testid="cost-price-requests"]')!.click(),
  );
  type("cost-price-input", "€0.20");
  expect(at("cost-price-input-error")!.textContent).toContain("USD");
  expect(requests()).toBe(0.5);
  type("cost-price-input", "$0.20");
  expect(requests()).toBe(0.2);
});

it("tells a component priced in another currency from one that isn't fully priced", () => {
  const report = costReport(example);
  const all = Object.fromEntries(
    report.rows.map((r) => [r.stencil, Object.fromEntries(r.lines.map((l) => [l.driver, { price: 1, per: 1 }]))]),
  );
  const own = { for: "aws.api-gateway", currency: "USD", asOf: "2026-01-31", drivers: all["aws.api-gateway"] };
  panel({
    ...withProps(example, "api", { costInputs: { prices: own } }),
    prices: { currency: "EUR", asOf: "2026-01-31", stencils: all },
  } as DiagramFile);
  expect(at("cost-foreign-count")?.textContent).toBe(
    "1 component is priced in another currency, so it isn't in the EUR total.",
  );
  expect(at("cost-missing")).toBeNull();
});

it("explains a component priced in another currency when the diagram has no list of its own", () => {
  const own = (currency: string) => ({
    costInputs: {
      memoryMB: 512,
      prices: { for: "aws.lambda", currency, asOf: "2026-12-24", drivers: { requests: { price: 1, per: 1e6 } } },
    },
  });
  const d = withProps({ ...example, prices: undefined }, "status", own("USD"));
  d.nodes = [...d.nodes, { ...d.nodes.find((n) => n.id === "status")!, id: "other", props: own("EUR") }];
  d.edges = [...d.edges, { id: "to-other", from: "api", to: "other", kind: "sync" }];
  panel(d);
  expect(at("cost-foreign")!.textContent).toBe("Priced in EUR, so it isn't in the USD total.");
});

it("dates a row by the prices it uses, not by ones typed for another kind of component", () => {
  const prices = {
    for: "aws.ecs",
    currency: "USD",
    asOf: "2020-01-01",
    drivers: { requests: { price: 1, per: 1e6 } },
  };
  panel(withProps(example, "status", { costInputs: { memoryMB: 512, prices } }), short, "status");
  expect(at("cost-stale")).toBeTruthy();
  expect(at("cost-dated")!.textContent).toContain("2026");
});

it("shows prices and the working without an editor, and offers nothing to type or select", () => {
  act(() => root.render(<MonthlyUse diagram={example} simulation={long} />));
  expect(at("cost-total-amount")!.textContent).toBe("About $5,570 a month");
  expect(at("cost-price-gbSeconds")!.tagName).toBe("SPAN");
  click("cost-how-status");
  expect(at("cost-steps-gbSeconds")).not.toBeNull();
  const controls = [...box.querySelectorAll<HTMLElement>("button, input, select")].map((el) => el.dataset.testid!);
  expect(controls.filter((id) => !id.startsWith("cost-how-")).sort()).toEqual(["cost-compare", "cost-copy"]);
});

it("doesn't ask for prices or settings where there's no way to type them", () => {
  const bare = withProps({ ...example, prices: undefined }, "status", { costInputs: undefined });
  panel(bare, long);
  expect(at("cost-no-prices")!.textContent).toContain("Add a price");
  expect(at("cost-need-memoryMB")!.textContent).toBe("Set memory");
  act(() => root.render(<MonthlyUse key="file" diagram={bare} simulation={long} />));
  expect(at("cost-no-prices")!.textContent).toBe("No prices are saved with this diagram.");
  expect(at("cost-unknown")!.textContent).toBe("Memory not set");
  expect(box.textContent).not.toMatch(/\b(add|set|type) (a|your|memory|their)\b/i);
});
