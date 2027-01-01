import { expect, it } from "vitest";
import { resourceLesson } from "../model/autoscalingLessons";
import type { DiagramFile, Simulation } from "../model/types";
import { plainly } from "./plainTraffic";

it("takes messages that share a processor for too much, though nothing waits for a slot", () => {
  // Each needs 100 ms of a processor that does ten a second, and has 200 ms.
  const resources = { ...resourceLesson(), cpuMsPerMessage: 100 };
  const at = (id: string, stencil: string, props = {}) => ({ id, stencil, label: id, x: 0, y: 0, props });
  const diagram: DiagramFile = {
    format: "diagrams/v2",
    title: "Processor",
    planning: { revision: "p4-w4" },
    nodes: [
      at("in", "client.browser"),
      at("api", "service.go", { replicas: 1, jitter: 0, concurrency: 200, latencyMs: 10, resources }),
    ],
    edges: [{ id: "call", from: "in", to: "api", kind: "sync", props: { caller: { deadlineMs: 200 } } }],
  };
  const simulation = (ratePerSec: number): Simulation => ({
    id: "s",
    title: "S",
    seed: 12397,
    durationMs: 10_000,
    traffic: [{ id: "t", node: "in", shape: { kind: "constant", ratePerSec, durationMs: 10_000 } }],
  });
  const much = plainly(diagram, simulation(11), "fails")!;
  expect(much.lost!.in.count).toBeGreaterThan(90);
  expect(much.wrong.fails).toBeUndefined();
  expect(much.wrong.holds).toBeDefined();
  expect(plainly(diagram, simulation(1), "fails")!.wrong.fails).toBe("nothing was too much");
});
