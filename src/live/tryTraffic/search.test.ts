import { expect, it } from "vitest";
import { autoscalingFixture } from "../../lab/autoscalingFixture";
import type { DiagramFile, Simulation } from "../../model/types";
import { emptyInputs, freePlaySimulation } from "../playbackInputs";
import { answerOf, type Level, type Reading, type TryPlan } from "./plan";
import { planTry, playLevel, simulationAt } from "./play";
import { searchTraffic, type TryOptions } from "./search";

/** 45 requests/s to one worker that handles ten at a time in 100 ms: 100/s, so 2× (90/s) fits and 2.5× (112.5/s) can't. */
function shop(props: Record<string, unknown> = {}): DiagramFile {
  return {
    format: "diagrams/v2",
    title: "Known",
    nodes: [
      { id: "in", stencil: "client.browser", label: "In", x: 0, y: 0, props: { ratePerSec: 45 } },
      {
        id: "api",
        stencil: "service.go",
        label: "API",
        x: 1,
        y: 0,
        props: { replicas: 1, latencyMs: 100, jitter: 0, concurrency: 10, ...props },
      },
    ],
    edges: [{ id: "call", from: "in", to: "api" }],
  };
}
const ownRates = (d: DiagramFile) => freePlaySimulation(d, emptyInputs());

function search(diagram: DiagramFile, simulation = ownRates(diagram), options: Partial<TryOptions> = {}) {
  const steps = searchTraffic(diagram, simulation, { own: true, now: () => 0, ...options });
  const played = new Map<number, Level>();
  const simulations = new Map<string, Simulation>();
  let plan!: TryPlan;
  for (;;) {
    const { done, value } = steps.next();
    if (done) {
      const at = (i?: number) => (i === undefined ? undefined : plan.levels[i]);
      const { holds, fails, mixed, sure } = plan ? answerOf(plan, played) : { mixed: [], sure: false };
      return { end: value, plan, played, simulations, holds: at(holds), fails: at(fails), mixed, sure };
    }
    if (value.kind === "plan") plan = value.plan;
    if (value.kind === "played") {
      const runs = [...(played.get(value.next.level) ?? [undefined, undefined])];
      runs[value.next.run] = value.reading;
      played.set(value.next.level, runs);
      simulations.set(`${plan.levels[value.next.level]}/${value.next.run}`, value.simulation!);
    }
  }
}
function playOnce(diagram: DiagramFile, simulation: Simulation, traffic: number, own = false): Reading {
  const plan = planTry(diagram, { ...simulation, multipliers: { ...simulation.multipliers, traffic } }, own)!;
  const steps = playLevel(diagram, plan, simulationAt(diagram, plan, plan.start)!, () => false);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value!;
  }
}

it("finds the limit of a diagram whose limit is known, and where it shows", () => {
  const found = search(shop());
  expect(found).toMatchObject({ end: "complete", holds: 2, fails: 2.5, mixed: [], sure: true });
  const [sign, ...others] = found.played.get(found.plan.levels.indexOf(2.5))![1]!.signs;
  expect(sign).toMatchObject({ node: "api", what: "waiting" });
  expect(others).toEqual([]);
  // 12.5/s too many for about 45 s, and a little of the climb.
  expect(sign.count).toBeGreaterThan(450);
  expect(sign.count).toBeLessThan(800);
});

it("doubles the limit with the capacity, wherever it starts", () => {
  const twice = shop({ replicas: 2 });
  expect(search(twice)).toMatchObject({ holds: 4, fails: 5 });
  expect(search(twice, { ...ownRates(twice), multipliers: { traffic: 8 } })).toMatchObject({ holds: 4, fails: 5 });
});

it("sees work turned away by a full queue", () => {
  const d = shop({ queue: { limit: 5 } });
  d.planning = { revision: "p3-w2" };
  d.edges[0].kind = "sync";
  const found = search(d);
  expect(found).toMatchObject({ holds: 2, fails: 2.5 });
  const [sign] = found.played.get(found.plan.levels.indexOf(2.5))![1]!.signs;
  expect(sign).toMatchObject({ node: "api", what: "refused" });
  // 12.5 of 112.5 find no room.
  expect(sign.share).toBeCloseTo(12.5 / 112.5, 1);
});

it("doesn't blame the traffic for a failure rate, which fails as many of a hundred at any traffic", () => {
  const found = search(shop({ failureRate: 0.2 }));
  // That it holds can't be proven, when some are lost either way.
  expect(found).toMatchObject({ holds: undefined, fails: 2.5 });
  expect(found.played.get(found.plan.levels.indexOf(2))![0]).toMatchObject({ signs: [], unsure: { why: "anyway" } });
});

it("raises all sources together, each as it climbs to its own rate", () => {
  const d = shop();
  d.nodes.push({ id: "other", stencil: "client.browser", label: "Other", x: 0, y: 1, props: { ratePerSec: 9 } });
  d.edges.push({ id: "more", from: "other", to: "api" });
  const { simulations } = search(d);
  for (const sim of simulations.values()) {
    const rates = sim.traffic.map(({ shape }) => (shape.kind === "ramp" ? shape.stages.at(-1)!.targetRate : NaN));
    expect(rates).toEqual([45, 9]);
    // It starts at today's traffic, whatever it climbs to.
    const climbs = sim.traffic.map(({ shape }) => (shape.kind === "ramp" ? shape.startRate! : NaN));
    const traffic = sim.multipliers!.traffic as number;
    expect(climbs[0] * traffic).toBeCloseTo(45 * Math.min(1, traffic));
    expect(climbs[0] / climbs[1]).toBeCloseTo(5);
  }
});

it("lets autoscaling finish before it judges", { timeout: 60_000 }, () => {
  const d = autoscalingFixture();
  const own = ownRates(d);
  const fixed = structuredClone(d);
  delete fixed.nodes[1].props!.autoscaling;
  const scaled = search(d, own);
  const alone = search(fixed, ownRates(fixed));
  expect(scaled.plan.fromMs).toBe(90_000);
  expect(alone.plan.fromMs).toBe(15_000);
  expect(scaled.holds!).toBeGreaterThan(alone.holds ?? 0);
});

const sale: Simulation = {
  id: "sale",
  title: "Sale",
  durationMs: 40_000,
  traffic: [
    {
      id: "t",
      node: "in",
      shape: {
        kind: "ramp",
        startRate: 20,
        stages: [
          { durationMs: 10_000, targetRate: 20 },
          { durationMs: 1, targetRate: 60 },
          { durationMs: 10_000, targetRate: 60 },
          { durationMs: 1, targetRate: 20 },
          { durationMs: 19_998, targetRate: 20 },
        ],
      },
    },
  ],
  expectations: [
    {
      id: "quick",
      label: "Answers stay quick",
      metric: { node: "api", field: "p95" },
      op: "<",
      value: 400,
      when: "end",
    },
    { id: "all", label: "Exactly 1200 handled", metric: { node: "api", field: "processed" }, op: "==", value: 1200 },
  ],
};

it("plays a saved simulation whole, with its stages, and judges it by what it expects at any traffic", () => {
  const d = { ...shop(), simulations: [sale] };
  const found = search(d, sale, { own: false });
  expect(found.end).toBe("complete");
  expect(found.plan).toMatchObject({ judged: [0], exact: ["Exactly 1200 handled"], fromMs: 0 });
  for (const sim of found.simulations.values()) {
    expect(sim.traffic).toEqual(sale.traffic);
    expect(sim.durationMs).toBe(40_000);
  }
  // The peak is 60/s: at 1.5× (90/s) it still fits, and well above it can't.
  expect(found.holds!).toBeGreaterThanOrEqual(1.5);
  expect(found.fails!).toBeLessThanOrEqual(3);
  const missed = found.played.get(found.plan.levels.indexOf(found.fails!))![1]!.missed;
  expect(missed).toMatchObject([{ label: "Answers stay quick", node: "api" }]);
});

it("doesn't call it piling up when a peak is worked off", () => {
  const { expectations: _, ...quiet } = sale;
  const d = { ...shop(), simulations: [quiet] };
  // 120/s for 10 s leaves about 200 waiting, which are handled long before the end.
  expect(playOnce(d, quiet, 2).signs).toEqual([]);
  expect(playOnce(d, quiet, 6).signs[0]).toMatchObject({ node: "api", what: "waiting" });
});

it("gives the same answer every time", () => {
  const once = search(shop());
  expect(search(shop()).played).toEqual(once.played);
});

it("plays the second time with other luck and dots a quarter of the size", () => {
  const d = shop({ replicas: 300 });
  d.nodes[0].props!.ratePerSec = 2000;
  const { simulations, plan } = search(d);
  const first = simulations.get("10/0")!;
  const second = simulations.get("10/1")!;
  expect(plan.levels.at(-1)).toBe(10);
  expect(second.seed).toBe(first.seed! + 1);
  expect(first.scale!).toBeGreaterThan(1);
  expect(second.scale!).toBeLessThan(first.scale!);
});

it("stops when its time is up, keeping what it has", () => {
  let now = 0;
  const found = search(shop(), undefined, { now: () => (now += 1), wallMs: 400 });
  expect(found.end).toBe("time");
  expect(found.sure).toBe(false);
  expect(found.holds).toBeDefined();
});

it("has nothing to raise without traffic", () => {
  const d = shop();
  delete d.nodes[0].props;
  const none = { ...ownRates(d), traffic: [] };
  expect(search(d, none).end).toBe("traffic");
});
