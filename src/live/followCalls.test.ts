import { afterEach, expect, it } from "vitest";
import data from "../examples/optional-reviews.json";
import type { DiagramFile } from "../model/types";
import { LiveController } from "./controller";
import { followCalls, type FollowedBudget } from "./followCalls";
import { slowCallsView, wholeMs } from "./slowCallWords";

const diagram = data as DiagramFile;
let controller: LiveController | undefined;
afterEach(() => controller?.dispose());
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");

function ended(simulation: string, change?: (c: LiveController) => void) {
  controller = new LiveController(diagram);
  controller.selectSimulation(diagram.simulations!.find((s) => s.id === simulation)!);
  if (change) {
    controller.step(7000);
    change(controller);
  }
  controller.step(30_000);
  const { run } = controller.getState();
  expect(run!.done).toBe(true);
  const at = (node: string, field: "p50" | "p95" = "p95"): FollowedBudget => ({
    node,
    field,
    ms: controller!.engine.measure({ node, field }),
  });
  return { context: controller.verificationContext(), untilMs: run!.time, at };
}

const add = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);

it("follows the calls of the run on screen, whose parts add up to their time", () => {
  const { at, ...run } = ended("no-protection");
  const budgets = [at("visitors"), at("visitors", "p50"), at("page"), at("reviews")];
  const reports = followCalls({ ...run, budgets });
  for (const [i, report] of reports.entries()) {
    expect(report!.toMs).toBeLessThanOrEqual(budgets[i].ms);
    expect(report!.toMs).toBeGreaterThan(budgets[i].ms * 0.85);
    expect(add(report!.parts.map(({ ms }) => ms))).toBeCloseTo(report!.meanMs, 6);
  }
  const view = slowCallsView(reports[0]!, "p95", diagram);
  expect({ ...view, parts: view.parts.map(({ text, ms }) => plain(`${text}: ${ms}`)) }).toMatchInlineSnapshot(`
    {
      "calls": "From 40 calls near p95, which took ⁨6,200⁩ ms.",
      "most": "Most of the time: Waiting for a turn at ⁨Product page⁩ (⁨4,160⁩ of ⁨6,200⁩ ms).",
      "parts": [
        "Waiting for a turn at Product page: 4,160 ms",
        "Reviews handling it: 2,000 ms",
        "2 smaller parts: 40 ms",
      ],
      "total": "⁨6,200⁩ ms",
    }
  `);
});

it("plays what was done by hand again, too", () => {
  const { at, ...run } = ended("fallback", (c) => {
    c.setFault({ kind: "slow", node: "catalog", factor: 10 });
    c.inject("visitors", 30);
  });
  expect(run.context.controls.length).toBe(2);
  const [report] = followCalls({ ...run, budgets: [at("visitors")] });
  expect(add(report!.parts.map(({ ms }) => ms))).toBeCloseTo(report!.meanMs, 6);
});

it("explains nothing when the second run measured something else, or is too large", () => {
  const { at, ...run } = ended("fallback");
  const right = at("visitors");
  expect(followCalls({ ...run, budgets: [{ ...right, ms: right.ms + 1 }] })).toEqual([undefined]);
  const context = structuredClone(run.context);
  Object.assign(context.origin.simulation.traffic[0].shape, { ratePerSec: 1e9 });
  expect(followCalls({ ...run, context, budgets: [right] })).toEqual([undefined]);
});

it("shows whole milliseconds that add up", () => {
  expect(wholeMs([33.4, 33.3, 33.3], 100)).toEqual([34, 33, 33]);
  expect(wholeMs([0.5, 0.5], 1)).toEqual([1, 0]);
});
