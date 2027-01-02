import { expect, it } from "vitest";
import { runChecks } from "../checks/run";
import type { DiagramFile, DiagramNode, PlanningModel } from "../model/types";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { freePlaySimulation } from "../live/threadFixPlan";
import { createSimulationRun } from "../sim/simulation";
import { randomTraffic } from "../test/randomTraffic";
import { changesExpected, offersIdempotent } from "./idempotent";

const moved = (d: DiagramFile): DiagramFile => ({ ...d, planning: { ...d.planning, revision: "p4-w6" } });
const node = (id: string, stencil: string, props: Record<string, unknown> = {}): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  props,
});
const shop = (revision: PlanningModel["revision"], dbMs = 200): DiagramFile => ({
  format: "diagrams/v2",
  title: "x",
  planning: { revision },
  nodes: [
    node("web", "client.browser", { ratePerSec: 20 }),
    node("api", "service.node", { replicas: 1, concurrency: 5, latencyMs: 50 }),
    node("db", "postgres", { latencyMs: dbMs }),
  ],
  edges: [
    { id: "a", from: "web", to: "api", kind: "sync" },
    { id: "b", from: "api", to: "db", kind: "sync" },
  ],
});
/** What Expected and Checks say of it, in its free play and its simulations. */
const said = (d: DiagramFile) =>
  JSON.stringify([
    [freePlaySimulation, ...(d.simulations ?? [])].map(
      (s) => analyzePlanningCapacity(d, typeof s === "function" ? s(d) : s).nodes,
    ),
    runChecks(d).findings.map((f) => f.id),
  ]);

it("says so where the move changes Expected: the time that a database takes", () => {
  for (const revision of ["p3-w3", "p4", "p4-w4"] as const) {
    const d = shop(revision);
    expect(offersIdempotent(d, d.nodes[1])).toBe(true);
    expect(changesExpected(d)).toBe(true);
    expect(said(moved(d))).not.toBe(said(d));
    const quick = shop(revision, 0);
    expect(changesExpected(quick)).toBe(false);
    expect(said(moved(quick))).toBe(said(quick));
    quick.simulations = [{ id: "s", title: "s", traffic: [], setup: { props: { db: { latencyMs: 200 } } } }];
    expect(changesExpected(quick)).toBe(true);
  }
  expect(changesExpected(shop("p4-w5"))).toBe(false);
});

it("else the move changes nothing: not a run, not Expected, not a finding", () => {
  const seen = { silent: 0, told: 0 };
  for (let seed = 1; seed <= 400; seed++) {
    const { diagram, simulation } = randomTraffic(seed);
    const revision = (["p3-w3", "p4-w4", "p4-w5"] as const)[seed % 3];
    const d: DiagramFile = {
      ...diagram,
      // Some of the outside APIs as databases, which the random designs don't have.
      nodes: diagram.nodes.map((n) =>
        n.stencil === "generic.external-api" && seed % 2 ? { ...n, stencil: "postgres" } : n,
      ),
      format: "diagrams/v2",
      planning: { ...diagram.planning, revision },
      simulations: [simulation],
    };
    if (!d.nodes.some((n) => offersIdempotent(d, n))) continue;
    if (changesExpected(d)) seen.told++;
    else {
      seen.silent++;
      expect(said(moved(d)), `seed ${seed}, ${revision}`).toBe(said(d));
    }
    if (seed % 5) continue;
    const end = (x: DiagramFile) => {
      const run = createSimulationRun(x, { ...simulation, seed, scale: 1 });
      for (let i = 0; i < 300; i++) run.step(20);
      const snapshot = run.engine.snapshot();
      for (const n of Object.values(snapshot.nodes)) delete n.repeated;
      return snapshot;
    };
    expect(end(moved(d)), `seed ${seed}, ${revision}`).toEqual(end(d));
  }
  expect(Math.min(seen.silent, seen.told)).toBeGreaterThan(20);
}, 60_000);

it("isn't offered where a switch saved in a simulation would begin to count, and reads only settings", () => {
  const d = shop("p4-w5");
  const offered = (simulations: DiagramFile["simulations"]) => offersIdempotent({ ...d, simulations }, d.nodes[1]);
  const base = { id: "s", title: 'says "idempotent":true', traffic: [] };
  expect(offered([base])).toBe(true);
  expect(offered([{ ...base, setup: { props: { db: { idempotent: false } } } }])).toBe(true);
  expect(offered([{ ...base, setup: { props: { db: { idempotent: true } } } }])).toBe(false);
  expect(
    offered([{ ...base, timeline: [{ atMs: 1, action: { do: "props", node: "api", props: { idempotent: true } } }] }]),
  ).toBe(false);
});
