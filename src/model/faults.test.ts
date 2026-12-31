import { describe, expect, it } from "vitest";
import { faultProblem, faultSchema, type Fault } from "./faults";
import { boundaryOutage } from "./faultRuntime";
import { simulationProblem } from "../interop/native";
import { checkJsonSchema } from "./jsonSchema";
import { diagramV1Schema } from "./diagramSchema";
import { checkSchema } from "../ai/validation";
import { buildSimulation } from "../ai/simulate";
import { describeDiagram } from "../ai/describe";
import { faultDrillFixture } from "../lab/faultDrillFixture";

describe("fault contracts", () => {
  it.each([
    ["worker", "zone-b"],
    ["caller", undefined],
    ["missing", undefined],
  ])("guards restoration of %s only under its enclosing outage", (node, expected) => {
    expect(boundaryOutage(faultDrillFixture(), node!, [{ kind: "boundary", boundary: "zone-b", down: true }])?.id).toBe(
      expected,
    );
    expect(boundaryOutage(faultDrillFixture(), node!)?.id).toBeUndefined();
    expect(
      boundaryOutage(faultDrillFixture(), node!, [{ kind: "boundary", boundary: "zone-b", down: false }])?.id,
    ).toBeUndefined();
  });
  it.each<Fault>([
    { kind: "boundary", boundary: "zone-b", down: true },
    { kind: "boundary", boundary: "zone-b", down: false },
    { kind: "link", edge: "request", cut: true },
    { kind: "link", edge: "request", cut: false },
    ...([1, 2, 5, 10] as const).map((factor) => ({ kind: "slow" as const, node: "worker", factor })),
    ...([0, 0.1, 0.5] as const).map((rate) => ({ kind: "fail" as const, node: "worker", rate })),
    { kind: "deploy", node: "worker", strategy: "rolling" },
    { kind: "deploy", node: "worker", strategy: "undo" },
    { kind: "deploy", node: "worker", strategy: "canary", factor: 2, rate: 0.03, rollbackAt: 5, watchMs: 60_000 },
    { kind: "deploy", node: "worker", strategy: "canary", factor: 5, rollbackSlower: 1.5, steps: [5, 25.5, 99] },
    { kind: "deploy", node: "worker", strategy: "rolling", neverReady: true, deadlineMs: 10_000 },
    { kind: "deploy", node: "worker", strategy: "blue-green", startMs: 0, share: 1, surge: 100, unavailable: 0 },
  ])("roundtrips $kind through native and agent/WebMCP schemas, including clearing it", (fault) => {
    expect(faultProblem(fault)).toBeUndefined();
    expect(() => checkSchema(fault, faultSchema)).not.toThrow();
    const d = faultDrillFixture();
    d.simulations![0].timeline = [{ atMs: 100, action: { do: "fault", fault } }];
    expect(simulationProblem(d.simulations![0])).toBeUndefined();
    expect(() => checkJsonSchema(d, diagramV1Schema, "file", diagramV1Schema.$defs)).not.toThrow();
    const sim = buildSimulation(d, { title: "Saved drill", traffic: [], faults: [{ atSec: 0.1, fault }] });
    expect(sim.timeline).toEqual(d.simulations![0].timeline);
    expect(describeDiagram({ ...d, simulations: [sim] })).toContain(JSON.stringify(sim.timeline));
  });

  it.each([
    null,
    {},
    { kind: "slow", node: "worker", factor: 3 },
    { kind: "slow", node: "worker", factor: Infinity },
    { kind: "fail", node: "worker", rate: 1 },
    { kind: "fail", node: "worker", rate: NaN },
    { kind: "boundary", boundary: "zone-b", down: "yes" },
    { kind: "link", edge: "request", cut: 1 },
    { kind: "link", edge: "", cut: true },
    { kind: "unknown", node: "worker" },
    { kind: "deploy", node: "worker" },
    { kind: "deploy", node: "worker", strategy: "shadow" },
    { kind: "deploy", node: "worker", strategy: "canary", rate: 2 },
    { kind: "deploy", node: "worker", strategy: "canary", share: 0 },
    { kind: "deploy", node: "worker", strategy: "canary", factor: 3 },
    { kind: "deploy", node: "worker", strategy: "canary", watchMs: "5s" },
    { kind: "deploy", node: "worker", strategy: "canary", colour: "blue" },
    { kind: "deploy", node: "worker", strategy: "canary", rollbackSlower: 0.5 },
    { kind: "deploy", node: "worker", strategy: "canary", neverReady: false },
    { kind: "deploy", node: "worker", strategy: "canary", deadlineMs: 0 },
    { kind: "deploy", node: "worker", strategy: "canary", steps: [] },
    { kind: "deploy", node: "worker", strategy: "canary", steps: [5, 100] },
    { kind: "deploy", node: "worker", strategy: "canary", steps: "5, 25" },
  ])("rejects malformed or unsupported fault %j", (fault) => {
    expect(faultProblem(fault)).toBeTypeOf("string");
    expect(() => checkSchema(fault, faultSchema)).toThrow();
    expect(
      simulationProblem({
        id: "drill",
        title: "Invalid",
        traffic: [],
        timeline: [{ atMs: 0, action: { do: "fault", fault } }],
      }),
    ).toBeTypeOf("string");
  });

  it.each([
    { strategy: "canary", steps: [50, 25] },
    { strategy: "canary", steps: [5, 5] },
    { strategy: "canary", steps: [5, 25], share: 10 },
    { strategy: "rolling", steps: [5, 25] },
    { strategy: "canary", steps: Array.from({ length: 21 }, (_, i) => i + 1) },
  ])("says what a canary's steps are when they can't be used: %j", (settings) => {
    expect(faultProblem({ kind: "deploy", node: "worker", ...settings })).toBe(
      "steps are a canary's shares instead of share: 1 to 20 rising percents from 1 to 99",
    );
  });

  it.each([
    [{ strategy: "canary", steps: [5, 25, 50], factor: 5, rollbackSlower: 1.5 }, true],
    [{ strategy: "canary", share: 10 }, true],
    [{ strategy: "canary" }, true],
    [{ strategy: "rolling", surge: 50, neverReady: true, deadlineMs: 5000 }, true],
    [{ strategy: "canary", steps: [5, 25], share: 10 }, false],
    [{ strategy: "rolling", steps: [5, 25] }, false],
    [{ strategy: "canary", steps: [] }, false],
    [{ strategy: "undo", steps: [5] }, false],
  ])("publishes a schema that agrees with what a deployment may hold: %j", (settings, valid) => {
    const fault = { kind: "deploy", node: "worker", ...settings };
    expect(faultProblem(fault) === undefined).toBe(valid);
    const published = () => checkSchema(fault, faultSchema);
    if (valid) expect(published).not.toThrow();
    else expect(published).toThrow();
  });

  it("resolves node, boundary and connection labels for agent-authored named drills and rejects a cut dependency", () => {
    const d = faultDrillFixture();
    const sim = buildSimulation(d, {
      title: "Game day",
      traffic: [],
      faults: [
        { atSec: 3, fault: { kind: "boundary", boundary: "Zone b", down: true }, drill: "zone-outage" },
        { atSec: 4, fault: { kind: "link", edge: "Caller -> Worker", cut: true }, drill: "region-connectivity" },
        { atSec: 5, fault: { kind: "slow", node: "Worker", factor: 5 }, drill: "slow-dependency" },
        { atSec: 6, fault: { kind: "fail", node: "Worker", rate: 0.5 }, drill: "error-spike" },
      ],
    });
    expect(sim.timeline?.map((s) => s.action)).toEqual([
      { do: "fault", fault: { kind: "boundary", boundary: "zone-b", down: true }, drill: "zone-outage" },
      { do: "fault", fault: { kind: "link", edge: "request", cut: true }, drill: "region-connectivity" },
      { do: "fault", fault: { kind: "slow", node: "worker", factor: 5 }, drill: "slow-dependency" },
      { do: "fault", fault: { kind: "fail", node: "worker", rate: 0.5 }, drill: "error-spike" },
    ]);
    const configured = {
      ...d,
      edges: d.edges.map((e) => (e.id === "write" ? { ...e, relation: "config" as const } : e)),
    };
    expect(() =>
      buildSimulation(configured, {
        title: "Invalid cut",
        traffic: [],
        faults: [{ atSec: 0, fault: { kind: "link", edge: "write", cut: true } }],
      }),
    ).toThrow("needs a flow");
  });
});
