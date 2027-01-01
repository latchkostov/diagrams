import { expect, it } from "vitest";
import azure from "../examples/azure-service-bus-integration.json";
import quotas from "../examples/shared-api-quotas.json";
import type { DiagramFile } from "../model/types";
import { east, injected, lossy, many, quiet, quota } from "../test/drillCases";
import { replayOf } from "../test/drillSource";
import { outageTargets, seeded } from "../test/outages";
import { disagreements } from "../test/plainCount";
import { randomSystem } from "../test/randomSystems";

// What a sheet says against a second count that shares nothing with it (src/test/plainCount.ts): nobody has trouble after
// "back to normal", everybody named was harmed at the time it says, nobody harmed is missing, and each number is the
// count. drillSheet.count.heavy.test.ts does the same for every example and many more systems.

const cases = { quota, lossy, quiet, injected, east, many: many(3) };

it.each(Object.entries(cases))("%s: says what a plain count finds, whatever goes down", (_, d) => {
  const simulation = d.simulations?.[0].id;
  const targets = outageTargets(d, simulation);
  expect(targets.length).toBeGreaterThan(0);
  expect(targets.flatMap((target) => disagreements(d, target, simulation).map((w) => [target.id, w]))).toEqual([]);
});

it.each([27, 42, 300])("random system %i: the same, with a seed of its own", (system) => {
  const d = seeded(randomSystem(system), system);
  const all = outageTargets(d, "s");
  // One of each kind.
  const targets = ["component", "boundary", "connection"].flatMap((kind) => all.find((t) => t.kind === kind) ?? []);
  expect(targets.flatMap((target) => disagreements(d, target, "s").map((w) => [target.id, w]))).toEqual([]);
});

// Found by the heavy test: a component that fails messages on a normal day too, and the caller who loses them when it's
// down. Nobody was named, or too late.
it.each([
  ["a queue that always sets these aside", azure, "commands", "poison", "workflow"],
  ["a model with a quota", quotas, "answer", undefined, "assistant"],
])("%s: names who loses them when it is down", (_, file, id, simulation, who) => {
  const d = file as unknown as DiagramFile;
  const target = { kind: "component", id } as const;
  expect(disagreements(d, target, simulation)).toEqual([]);
  expect(replayOf(d, target, simulation).moments.noticed.map((n) => n.node)).toContain(who);
});
