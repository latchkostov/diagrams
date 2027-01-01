import { expect, it } from "vitest";
import azure from "../examples/azure-service-bus-integration.json";
import quotas from "../examples/shared-api-quotas.json";
import type { DiagramFile } from "../model/types";
import { playHelp } from "../checks/helpPlay";
import { createLuck } from "../checks/commonLuck";
import { createSimulationRun } from "../sim/simulation";
import {
  atOnce,
  breaker,
  busy,
  cutOff,
  east,
  injected,
  lateDead,
  lossy,
  many,
  moved,
  neverBack,
  quiet,
  quota,
} from "../test/drillCases";
import { drillSource, replayOf } from "../test/drillSource";
import { outageTargets, seeded, sweep } from "../test/outages";
import { disagreements } from "../test/plainCount";
import { randomSystem } from "../test/randomSystems";
import { troubledSystem } from "../test/troubledSystems";
import { buildDrillSheet } from "./drillSheet";
import { toMarkdown } from "./markdown";

// What a sheet says against a second count that shares nothing with it (src/test/plainCount.ts): nobody has trouble after
// "back to normal", everybody named was harmed at the time it says, nobody harmed is missing, and each number is the
// count. drillSheet.count.heavy.test.ts does the same for every example and many more systems.

const cases = {
  quota,
  lossy,
  quiet,
  injected,
  east,
  many: many(3),
  atOnce,
  lateDead,
  moved,
  busy,
  breaker,
  cutOff,
  neverBack,
};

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

// Each tells apart a definition that only some systems do, as the comment says: without it, a sheet is wrong there.
it.each([
  [1, "boundary", "a"],
  [13, "component", "db"],
  // An open breaker is trouble for whoever can't call.
  [3, "component", "s00"],
  // What a queue gives up on while it's down itself isn't its trouble.
  [4, "boundary", "b"],
  // A queue that is still longer.
  [7, "boundary", "a"],
  // Over a tenth more waits, or not.
  [46, "component", "s00"],
  // One of two that read a topic is still behind at the end.
  [325, "component", "s20"],
  // Failed before the outage, and lost because of it.
  [335, "boundary", "a"],
  // The same, where it failed: that is down by then.
  [70007, "boundary", "a"],
  // The same queue, a moment later.
  [430, "component", "topic-web0"],
  // Trouble in the last second.
  [509, "boundary", "a"],
] as const)("troubled system %i, %s %s: the same, where a lot goes wrong with nothing down too", (system, kind, id) => {
  const { file } = troubledSystem(system);
  expect(outageTargets(file, "s")).toContainEqual(expect.objectContaining({ kind, id }));
  expect(disagreements(file, { kind, id }, "s")).toEqual([]);
});

const component = (id: string) => ({ kind: "component", id }) as const;
const text = (d: DiagramFile, id: string) =>
  toMarkdown(buildDrillSheet(drillSource(d, component(id), { traffic: "s" })));

it("plays a simulation that turns messages away before it has begun", () => {
  const { outcomes, by } = sweep(atOnce, { simulation: "s" });
  expect(outcomes.length).toBeGreaterThan(0);
  expect(replayOf(atOnce, component("worker"), "s").moments.usual.refused).toBeGreaterThan(10);
  expect(by("worker").lost).toBeGreaterThan(5);
});

it("isn't back to normal before the dead letters that come after it", () => {
  const { outcome, moments } = replayOf(lateDead, component("worker"), "s");
  // What was tried in vain before the outage, and would have been set aside during it: as many in the end, but later.
  expect(outcome.deadLettered).toBe(0);
  const first = moments.noticed.find((n) => n.node === "queue")!;
  expect(first.fromMs).toBe(11_500);
  expect(outcome.recoveredMs).toBeGreaterThanOrEqual(1500);
});

it("calls losses that only moved no more than usual", () => {
  const { outcome, moments } = replayOf(moved, component("api"), "s");
  expect([outcome.lost, moments.usual.lost]).toEqual([0, 146]);
  expect(text(moved, "api")).toContain("| Messages lost | no more than the usual 146 |");
});

it("has no trouble before the outage", () => {
  const { noticed } = replayOf(busy, component("api"), "s").moments;
  expect(noticed.length).toBeGreaterThan(0);
  for (const { fromMs } of noticed) expect(fromMs).toBeGreaterThanOrEqual(0);
});

it.each(Object.entries({ breaker, lateDead, busy, quota, neverBack }))(
  "%s: the ranking, What would help? and the sheet have one recovery",
  (_, d) => {
    const id = d === breaker || d === busy ? "api" : "worker";
    const simulation = d.simulations?.[0].id;
    const ranked = sweep(d, { simulation }).by(id).recoveredMs;
    const sheet = replayOf(d, component(id), simulation).outcome.recoveredMs;
    const help = [];
    for (const step of playHelp(d, { node: id, simulation, wallMs: Infinity }))
      if (step.kind === "before") {
        help.push(step.outcome.recoveredMs);
        break;
      }
    expect([ranked, ...help]).toEqual([sheet, sheet]);
    if (d === neverBack) expect(sheet).toBeNull();
    else if (id === "worker") expect(sheet).toBeGreaterThan(0);
  },
);

it("says how many messages were started in the time simulated, as many as the engine did", () => {
  const s = drillSource(cutOff, component("api"), { traffic: "s" });
  expect(s.plan.simulation.durationMs).toBe(60_000);
  const luck = createLuck(1);
  createSimulationRun(cutOff, s.plan.simulation, { seed: 1, luck }).step(60_000);
  expect(luck.messages).toHaveLength(55);
  expect(toMarkdown(buildDrillSheet(s))).toContain("Traffic assumed: 55 messages started at web in 60 s");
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
