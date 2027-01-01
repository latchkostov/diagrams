import { beforeAll, expect, it, vi } from "vitest";
import data from "../../examples/bad-release.json";
import type { DiagramFile } from "../../model/types";
import { loadScaling } from "../../sim/scalingBridge";
import { LiveController } from "../controller";
import { replayLive } from "./replay";

const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../sim/simulation", async (original) => {
  const real = await original<typeof import("../../sim/simulation")>();
  return {
    ...real,
    createSimulationRun: (...args: Parameters<typeof real.createSimulationRun>) => {
      const run = real.createSimulationRun(...args);
      return { ...run, state: () => (reads.count++, run.state()) };
    },
  };
});
beforeAll(() => loadScaling());

it("doesn't copy a run's state for each tick of Free play, which has no end and no notes", () => {
  const controller = new LiveController(data as DiagramFile);
  const replay = replayLive(controller.verificationContext(), { remaining: 1e6 });
  reads.count = 0;
  expect(replay.play(5000, () => true)).toBe(true);
  expect(replay.time()).toBe(5000);
  expect(reads.count).toBe(0);
  controller.dispose();
});
