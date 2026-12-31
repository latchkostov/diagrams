import { expect, it } from "vitest";
import data from "../examples/bad-release.json";
import type { DiagramFile } from "../model/types";
import { buildSimulation } from "./index";

const diagram = data as unknown as DiagramFile;
const build = (fault: unknown) =>
  buildSimulation(diagram, {
    title: "Release",
    durationSec: 20,
    traffic: [],
    faults: [{ atSec: 5, drill: "deployment", fault: fault as never }],
  }).timeline![0];
const label = diagram.nodes.find((n) => n.id === "checkout")!.label;

it("authors a deployment by a component's name, and the step that undoes it", () => {
  expect(build({ kind: "deploy", node: label, strategy: "canary", share: 20, rate: 0.5, rollbackAt: 5 })).toEqual({
    atMs: 5000,
    action: {
      do: "fault",
      fault: { kind: "deploy", node: "checkout", strategy: "canary", share: 20, rate: 0.5, rollbackAt: 5 },
      drill: "deployment",
    },
  });
  expect(build({ kind: "deploy", node: label, strategy: "undo" }).action).toMatchObject({
    fault: { kind: "deploy", node: "checkout", strategy: "undo" },
  });
});

it("authors a limit for being slow, steps, and a version that never gets ready", () => {
  const settings = { strategy: "canary", factor: 5, rollbackSlower: 1.5, steps: [5, 25, 50], watchMs: 3000 };
  expect(build({ kind: "deploy", node: label, ...settings }).action).toMatchObject({
    fault: { kind: "deploy", node: "checkout", ...settings },
  });
  const stuck = { strategy: "rolling", neverReady: true, deadlineMs: 8000 };
  expect(build({ kind: "deploy", node: label, ...stuck }).action).toMatchObject({ fault: stuck });
  expect(() => build({ kind: "deploy", node: label, strategy: "canary", steps: [50, 5] })).toThrow(/rising percents/);
});

it("refuses one on a component that runs none of the person's code, and settings an undo doesn't have", () => {
  const client = diagram.nodes.find((n) => n.stencil.startsWith("client."))!.id;
  expect(() => build({ kind: "deploy", node: client, strategy: "canary" })).toThrow();
  expect(() => build({ kind: "deploy", node: "checkout", strategy: "undo", rate: 0.5 })).toThrow();
});
