// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, it, vi } from "vitest";
import longPolling from "../examples/long-polling-cost.json";
import type { DiagramFile, DiagramNode, Simulation } from "../model/types";
import { analyzeCapacity } from "../sim/capacity";
import { MonthlyUse } from "./MonthlyUse";
import { NodeCost } from "./NodeCost";

// How often the traffic is worked out: it takes long enough on a large drawing that a frame shouldn't wait for it.

vi.mock("../sim/capacity", async (original) => {
  const module = await original<typeof import("../sim/capacity")>();
  return { ...module, analyzeCapacity: vi.fn(module.analyzeCapacity) };
});
const analyses = vi.mocked(analyzeCapacity);

beforeAll(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));

it("works out the traffic once, and again only for something it reads", () => {
  const start = longPolling as unknown as DiagramFile;
  const [chosen, other] = start.simulations!;
  const id = "api";
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  /** The panel and the inspector side by side, over a diagram that is a new object every time, as edits make it. */
  const runs = (diagram: DiagramFile, simulation: Simulation = chosen) => {
    analyses.mockClear();
    act(() =>
      root.render(
        <>
          <MonthlyUse diagram={diagram} simulation={simulation} />
          <NodeCost diagram={diagram} simulation={simulation} id={id} />
        </>,
      ),
    );
    return analyses.mock.calls.length;
  };
  const each = (change: (n: DiagramNode) => Partial<DiagramNode>) => ({
    ...start,
    nodes: start.nodes.map((n) => ({ ...n, ...change(n) })),
  });
  const once = runs(start);
  expect(once).toBeGreaterThan(0);
  // A drag, one frame after another.
  for (let x = 1; x <= 20; x++) expect(runs(each((n) => (n.id === id ? { x: n.x + x, y: n.y - x } : {})))).toBe(0);
  // Names, and prices typed in the panel or for one component.
  expect(runs(each((n) => (n.id === id ? { label: `${n.label} 2` } : {})))).toBe(0);
  for (const price of [1, 12, 12.5]) {
    const requests = { requests: { price, per: 1_000_000 } };
    const prices = { currency: "EUR", asOf: "2026-12-24", stencils: { "aws.api-gateway": requests } };
    expect(runs({ ...start, prices })).toBe(0);
    const own = { for: "aws.api-gateway", currency: "EUR", asOf: "2026-12-24", drivers: requests };
    const inputs = { props: { costInputs: { prices: own } } };
    expect(runs(each((n) => (n.id === id ? { props: { ...n.props, ...inputs.props } } : {})))).toBe(0);
  }
  // The other simulation in the comparison is worked out once, and then a slider moves only the chosen one.
  act(() => {
    const compare = box.querySelector<HTMLSelectElement>('[data-testid="cost-compare"]')!;
    compare.value = other.id;
    analyses.mockClear();
    compare.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(analyses.mock.calls.length).toBeGreaterThan(0);
  const slid = runs(start, { ...chosen, multipliers: { traffic: 2 } });
  expect(slid).toBeGreaterThan(0);
  expect(slid).toBeLessThanOrEqual(once);
  // What it does read counts.
  expect(runs(each((n) => (n.id === id ? { props: { ...n.props, latencyMs: 9 } } : {})))).toBeGreaterThan(0);
  act(() => root.unmount());
  box.remove();
});
