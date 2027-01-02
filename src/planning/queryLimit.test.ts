import { describe, expect, it } from "vitest";
import type { DiagramFile, DiagramNode, PlanningModel } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import { randomTraffic } from "../test/randomTraffic";
import { offersQueryLimit, withQueryLimit, wokenQueryLimits } from "./queryLimit";

const node = (id: string, stencil: string, props: Record<string, unknown> = {}): DiagramNode => ({
  id,
  stencil,
  label: id.toUpperCase(),
  x: 0,
  y: 0,
  props,
});
const diagram = (revision: PlanningModel["revision"] | undefined, ...nodes: DiagramNode[]): DiagramFile => ({
  format: revision ? "diagrams/v2" : "diagrams/v1",
  title: "x",
  ...(revision && { planning: { revision } }),
  nodes: [node("db", "postgres"), ...nodes],
  edges: [],
});

describe("where a database's queries at once can be set", () => {
  it("is on databases, from the version that plays it or one it may move from", () => {
    for (const revision of ["p4-w5", "p4-w4", "p4", "p3-w3"] as const)
      expect(offersQueryLimit(diagram(revision), "postgres"), revision).toBe(true);
    for (const revision of ["p3-w2", "p2", undefined] as const)
      expect(offersQueryLimit(diagram(revision), "postgres"), revision).toBe(false);
    for (const stencil of ["aws.dynamodb", "azure.sql"]) expect(offersQueryLimit(diagram("p4-w5"), stencil)).toBe(true);
    for (const stencil of ["redis", "aws.s3", "service.node", "kafka.topic"])
      expect(offersQueryLimit(diagram("p4-w5"), stencil), stencil).toBe(false);
  });

  it("isn't where moving there would change something else too", () => {
    for (const other of ["generic.queue", "kafka.topic", "aws.lambda"]) {
      expect(offersQueryLimit(diagram("p3-w3", node("x", other)), "postgres"), other).toBe(false);
      expect(offersQueryLimit(diagram("p4-w4", node("x", other)), "postgres"), other).toBe(true);
    }
  });

  it("names the other databases whose saved limit starts to count", () => {
    const old = diagram("p4-w4", node("b", "postgres", { querySlots: 5 }), node("c", "redis", { querySlots: 5 }));
    old.nodes.push(node("d", "aws.dynamodb"));
    old.simulations = [{ id: "s", title: "s", traffic: [], setup: { props: { d: { querySlots: 3 } } } }];
    expect(wokenQueryLimits(old, "db")).toEqual(["B", "D"]);
    const now = withQueryLimit(old, "db", 8);
    expect(now.planning!.revision).toBe("p4-w5");
    expect(now.nodes[0].props).toEqual({ querySlots: 8 });
    expect(now.nodes.slice(1)).toEqual(old.nodes.slice(1));
    expect(wokenQueryLimits(now, "db")).toEqual([]);
  });
});

it("moving a diagram there changes nothing else in a run", () => {
  const moved = { "p4-w4": 0, "p3-w3": 0 };
  let served = 0;
  for (let seed = 1; seed <= 2000; seed++) {
    const from = seed % 2 ? "p4-w4" : "p3-w3";
    if (moved[from] === 20) continue;
    const { diagram: made, simulation } = randomTraffic(seed);
    const before: DiagramFile = { ...made, format: "diagrams/v2", planning: { ...made.planning, revision: from } };
    if (!offersQueryLimit(before, "postgres")) continue;
    moved[from]++;
    const end = (d: DiagramFile) => {
      const run = createSimulationRun(d, { ...simulation, seed, scale: 1 });
      for (let i = 0; i < 400; i++) run.step(20);
      return run.engine.snapshot();
    };
    const was = end(before);
    for (const n of Object.values(was.nodes)) served += n.processed;
    expect(end({ ...before, planning: { ...before.planning, revision: "p4-w5" } }), `seed ${seed}`).toEqual(was);
  }
  expect(moved).toEqual({ "p4-w4": 20, "p3-w3": 20 });
  expect(served).toBeGreaterThan(10_000);
}, 60_000);
