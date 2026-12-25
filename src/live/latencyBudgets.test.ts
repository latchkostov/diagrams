import { describe, expect, it } from "vitest";
import data from "../examples/optional-reviews.json";
import { validateDiagram } from "../interop/native";
import type { DiagramFile } from "../model/types";
import { findBudget, ownTraffic, suggestBudget, withBudget } from "./latencyBudgets";
import { emptyInputs } from "./playbackInputs";

const diagram = data as DiagramFile;
const sim = diagram.simulations![0];

describe("a latency budget is an ordinary expectation", () => {
  it("adds one, with an id of its own and the label given", () => {
    const next = withBudget(sim, "page", "p95", 300, "Product page stays within its p95 budget");
    expect(next.expectations!.slice(0, -1)).toEqual(sim.expectations);
    expect(next.expectations!.at(-1)).toEqual({
      id: "budget",
      label: "Product page stays within its p95 budget",
      metric: { node: "page", field: "p95" },
      op: "<",
      value: 300,
      when: "end",
    });
    const twice = withBudget(next, "page", "p50", 100, "x");
    expect(twice.expectations!.at(-1)!.id).toBe("budget-2");
    expect(validateDiagram({ ...diagram, simulations: [twice] }).ok).toBe(true);
    expect(sim.expectations).toHaveLength(2);
  });

  it("changes the value of the one that's there, and nothing else about it", () => {
    const own = findBudget(sim, "visitors", "p95")!;
    expect(own.id).toBe("quick");
    expect(withBudget(sim, "visitors", "p95", 800, "x").expectations).toEqual(
      sim.expectations!.map((e) => (e === own ? { ...own, value: 800 } : e)),
    );
    expect(findBudget(sim, "visitors", "p50")).toBeUndefined();
    const floor = { ...sim, expectations: [{ ...own, op: ">=" as const }] };
    expect(findBudget(floor, "visitors", "p95")).toBeUndefined();
  });

  it.each([
    [0, undefined],
    [0.4, 1],
    [10, 11],
    [36, 40],
    [220, 250],
    [412, 500],
    [1000, 1100],
    [6100, 7000],
  ])("leaves room above a measured %d ms: %s", (measured, suggested) => {
    expect(suggestBudget(measured)).toBe(suggested);
  });

  it("suggests nothing without a time to start from", () => {
    for (const none of [0, -5, NaN, Infinity]) expect(suggestBudget(none)).toBeUndefined();
  });

  it("makes a simulation of the diagram's own traffic, or of free play's", () => {
    const own = ownTraffic(diagram, "Latency budget")!;
    expect(own).toMatchObject({ id: "latency-budget", title: "Latency budget", durationMs: 30_000 });
    expect(own.traffic).toEqual([
      { id: "src-visitors", node: "visitors", shape: { kind: "constant", ratePerSec: 40, durationMs: 30_000 } },
    ]);
    expect(Object.keys(own)).not.toContain("setup");
    const played = ownTraffic(diagram, "Latency budget", {
      ...emptyInputs(),
      traffic: 2,
      rates: { visitors: 60 },
      props: { page: { concurrency: 5 } },
    })!;
    expect(played).toMatchObject({
      multipliers: { traffic: 2, capacity: 1 },
      setup: { props: { page: { concurrency: 5 } } },
      traffic: [{ shape: { ratePerSec: 60 } }],
    });
    expect(validateDiagram({ ...diagram, simulations: [own, played].map((s, i) => ({ ...s, id: `s${i}` })) }).ok).toBe(
      true,
    );
    const still = structuredClone(diagram);
    still.nodes[0].props = { ratePerSec: 0 };
    expect(ownTraffic(still, "Latency budget")).toBeUndefined();
  });
});
