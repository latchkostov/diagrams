import { afterEach, describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { validateDiagram } from "../interop/native";
import { runChecks } from "../checks/run";
import { LiveController } from "../live/controller";
import { runEndResult } from "../live/runEndResult";
import data from "./optional-reviews.json";

const diagram = data as DiagramFile;
let controller: LiveController | undefined;
afterEach(() => controller?.dispose());

function finish(id: string) {
  controller = new LiveController(diagram);
  controller.selectSimulation(diagram.simulations!.find((s) => s.id === id)!);
  controller.seek(25_000);
  const state = controller.getState();
  const verdict = Object.fromEntries(state.run!.expectations.map((e) => [e.id, e.status]));
  return { state, verdict, visitors: state.snapshot.nodes.visitors, drill: state.run!.drills![0] };
}

describe("a page without its reviews", () => {
  it("is valid, clean in Checks, and compares three runs of one outage", () => {
    expect(validateDiagram(diagram).ok).toBe(true);
    expect(runChecks(diagram).findings).toEqual([]);
    const runs = diagram.simulations!;
    expect(runs.map((s) => s.id)).toEqual(["no-protection", "timeout-breaker", "fallback"]);
    expect(new Set(runs.map((s) => s.seed)).size).toBe(1);
    const faults = runs.map((s) => JSON.stringify(s.timeline!.filter((step) => step.action.do === "fault")));
    expect(new Set(faults).size).toBe(1);
  });

  it("without protection the page stalls behind the slow call", () => {
    const { verdict, visitors, drill } = finish("no-protection");
    expect(verdict).toEqual({ answered: "pass", quick: "fail" });
    expect(visitors.dropped).toBe(0);
    expect(drill.p95During).toBeGreaterThan(4000);
    expect(drill.fallback).toBeUndefined();
  });

  it("a timeout and a breaker keep it quick, but views fail", () => {
    const { verdict, visitors, drill } = finish("timeout-breaker");
    expect(verdict).toEqual({ answered: "fail", quick: "pass" });
    expect(visitors.dropped).toBeGreaterThan(400);
    expect(drill.p95During).toBeLessThan(1000);
  });

  it("a fallback answers every view, and the report says how many went out without reviews", () => {
    const { state, verdict, visitors, drill } = finish("fallback");
    expect(verdict).toEqual({ answered: "pass", quick: "pass", degraded: "pass" });
    expect(visitors.dropped).toBe(0);
    expect(drill.lost).toBe(0);
    expect(drill.fallback).toEqual([{ node: "page", requests: visitors.degraded }]);
    expect(runEndResult(state, diagram)).toBe(`Every request was answered, ${visitors.degraded} from a fallback`);
  });
});
