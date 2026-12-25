import { describe, expect, it } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import { simulationProblem, validateDiagram } from "../interop/native";
import { plays, trafficSimulation, withScale, withShape } from "./simulation";
import { toStages } from "./stages";
import { shopRate } from "./samples";
import type { Curve } from "./rows";

const diagram: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web\nshop", x: 0, y: 0 },
    { id: "api", stencil: "service.node", label: "Shop API", x: 300, y: 0 },
  ],
  edges: [{ id: "e", from: "web", to: "api", kind: "sync" }],
};
function day(times = 1): Curve {
  const rate = Float64Array.from({ length: 288 }, (_, i) => shopRate(i * 300) * times);
  const peak = Math.max(...rate);
  const total = rate.reduce((a, b) => a + b, 0) * 300;
  return {
    start: 0,
    step: 300,
    rowSec: 300,
    leftOut: 0,
    clockChanges: [],
    rate,
    gaps: 0,
    gapFill: "line",
    longestGapSec: 0,
    total,
    peak,
    peakAt: rate.indexOf(peak),
  };
}
const fit = (times?: number) => toStages(day(times), { from: 0, to: 86_400 }, 120_000);
const words = { description: "A day", start: "It starts", peak: "The peak" };

describe("how to play a file", () => {
  it("plays one that fits at its real length, and shortens a day or keeps its busiest ten minutes", () => {
    expect(plays(400)).toEqual({
      choices: [
        { part: "all", sec: 400 },
        { part: "all", sec: 60 },
        { part: "all", sec: 120 },
        { part: "all", sec: 300 },
      ],
      usual: { part: "all", sec: 400 },
    });
    const { choices, usual } = plays(86_400);
    expect(usual).toEqual({ part: "all", sec: 120 });
    expect(choices.at(-1)).toEqual({ part: "busiest", sec: 600 });
    // The longest that still fits has no busiest part to pick.
    expect(plays(600).choices.map((p) => p.part)).not.toContain("busiest");
    expect(plays(30).choices).toEqual([{ part: "all", sec: 30 }]);
  });
});

describe("the simulation", () => {
  it("is an ordinary one the file format takes, with a note at the peak", () => {
    const sim = trafficSimulation(diagram, "web", fit(), words);
    expect(simulationProblem(sim)).toBeFalsy();
    expect(validateDiagram({ ...diagram, simulations: [sim] }).ok).toBe(true);
    expect(sim).toMatchObject({ id: "traffic-web-shop", title: "Traffic at Web shop", description: "A day" });
    expect(sim.traffic).toHaveLength(1);
    expect(sim.traffic[0]).toMatchObject({ node: "web", shape: { kind: "ramp" } });
    // Nothing here says what the messages are called.
    expect(sim.traffic[0].messageType).toBeUndefined();
    const [, peak] = sim.timeline!;
    // 19:40 of a day in two minutes.
    expect(peak.atMs / 120_000).toBeCloseTo(19.7 / 24, 2);
  });

  it("gets an id of its own beside earlier ones", () => {
    const first = trafficSimulation(diagram, "web", fit(), words);
    const second = trafficSimulation({ ...diagram, simulations: [first] }, "web", fit(), words);
    expect(second).toMatchObject({ id: "traffic-web-shop-2", title: "Traffic at Web shop 2" });
    expect(trafficSimulation({ ...diagram, simulations: [first, second] }, "web", fit(), words).title).toBe(
      "Traffic at Web shop 3",
    );
  });

  it.each([0.01, 1, 40, 900])("stays within the format's dots at %s times the traffic", (times) => {
    const sim = trafficSimulation(diagram, "web", fit(times), words);
    expect(simulationProblem(sim)).toBeFalsy();
    expect(validateDiagram({ ...diagram, simulations: [sim] }).ok).toBe(true);
    if (times <= 1) expect(sim.scale).toBeUndefined();
    else expect(sim.scale).toBeGreaterThan(1);
  });

  it("shares the diagram's dots with its other simulations, whatever their shapes", () => {
    const full = (id: string, count: number): Simulation => ({
      id,
      title: id,
      traffic: [{ id: "a", node: "web", shape: { kind: "constant", ratePerSec: count / 100, durationMs: 100_000 } }],
    });
    const saved = { ...diagram, simulations: [full("one", 90_000), full("two", 90_000)] } as DiagramFile;
    const sim = trafficSimulation(saved, "web", fit(4), words);
    expect(sim.scale).toBeGreaterThan(1);
    expect(validateDiagram({ ...saved, simulations: [...saved.simulations!, sim] }).ok).toBe(true);
    // Again and again, as long as anything is left.
    let many = diagram;
    for (let i = 0; i < 8; i++)
      many = { ...many, simulations: [...(many.simulations ?? []), trafficSimulation(many, "web", fit(40), words)] };
    expect(validateDiagram(many)).toMatchObject({ ok: true });
  });

  it("keeps a scale someone chose, and everything else, when only the shape is replaced", () => {
    const sim: Simulation = {
      id: "s",
      title: "Mine",
      scale: 50,
      durationMs: 5000,
      traffic: [
        { id: "a", node: "web", label: "Mine too", shape: { kind: "burst", atMs: 0, count: 5, spreadMs: 100 } },
        { id: "b", node: "api", shape: { kind: "burst", atMs: 0, count: 5, spreadMs: 100 } },
      ],
    };
    const next = withShape(sim, 0, fit(), diagram);
    expect(next.traffic[0]).toMatchObject({ id: "a", node: "web", label: "Mine too", shape: { kind: "ramp" } });
    expect(next.traffic[1]).toBe(sim.traffic[1]);
    // Five seconds would stop it before the second stage; a longer time is kept.
    expect(next).toMatchObject({ scale: 50, title: "Mine", durationMs: 120_000 });
    expect(withShape({ ...sim, durationMs: 300_000 }, 0, fit(), diagram).durationMs).toBe(300_000);
    expect(withShape({ ...sim, durationMs: undefined }, 0, fit(), diagram).durationMs).toBeUndefined();
    expect(withScale(sim, diagram)).toBe(sim);
  });
});
