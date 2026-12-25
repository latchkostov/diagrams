import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { validateDiagram } from "../interop/native";
import { runChecks } from "../checks/run";
import { LiveController } from "../live/controller";
import { compareStrategies } from "../live/deploy/compare";
import { loadScaling } from "../sim/scalingBridge";
import data from "./bad-release.json";

const diagram = data as DiagramFile;
let controller: LiveController | undefined;
beforeAll(() => loadScaling());
afterEach(() => controller?.dispose());

function finish(id: string) {
  controller = new LiveController(diagram);
  controller.selectSimulation(diagram.simulations!.find((s) => s.id === id)!);
  controller.seek(30_000);
  const state = controller.getState();
  return { verdict: state.run!.expectations[0].status, drill: state.run!.drills![0], controller };
}

describe("a release that goes wrong", () => {
  it("is valid, clean in Checks, and plays one bad version two ways", () => {
    expect(validateDiagram(diagram).ok).toBe(true);
    expect(runChecks(diagram).findings).toEqual([]);
    const [canary, all] = diagram.simulations!.map((s) => s.timeline!.find((x) => x.action.do === "fault")!.action);
    expect(canary).toEqual({ ...all, fault: { ...(all as { fault: object }).fault, strategy: "canary" } });
  });

  it("costs a handful of orders as a canary, and hundreds all at once", () => {
    const canary = finish("canary");
    expect(canary.verdict).toBe("pass");
    expect(canary.drill.deploy!.failedAll).toBeLessThan(20);
    expect(canary.drill.deploy).toMatchObject({ noticedMs: canary.drill.deploy!.undoneMs });
    controller!.dispose();
    const all = finish("all-at-once");
    expect(all.verdict).toBe("fail");
    expect(all.drill.deploy!.failedAll).toBeGreaterThan(400);
  });

  it("compares every strategy on the same run, and agrees with the runs themselves", async () => {
    const canary = finish("canary");
    const compared = await compareStrategies(canary.controller.verificationContext(), canary.drill, () => false);
    const rows = compared?.rows;
    expect(rows!.map((r) => r.strategy)).toEqual(["rolling", "canary", "blue-green", "all-at-once"]);
    const by = Object.fromEntries(rows!.map((r) => [r.strategy, r]));
    expect(by.canary).toEqual({
      strategy: "canary",
      met: canary.drill.deploy!.served,
      failed: canary.drill.deploy!.failedAll,
      gaveUp: 0,
      undoneMs: canary.drill.deploy!.undoneMs! - canary.drill.startMs,
    });
    controller!.dispose();
    expect(by["all-at-once"].failed).toBe(finish("all-at-once").drill.deploy!.failedAll);
    expect(by.canary.failed).toBeLessThan(by.rolling.failed);
    expect(by.rolling.failed).toBeLessThan(by["all-at-once"].failed);
  });
});
