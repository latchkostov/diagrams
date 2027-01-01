import { describe, expect, it } from "vitest";
import type { Simulation, TrafficShape } from "../model/types";
import { toMarkdown } from "../report/markdown";
import { buildDrillSheet } from "../report/drillSheet";
import { createSimulationRun, trafficRateAt } from "../sim/simulation";
import { node, edge, fast, planOf } from "../test/outages";
import { drillSource } from "../test/drillSource";
import { random } from "../test/randomSystems";
import { createLuck } from "./commonLuck";

// What the outages say they were played with, against what the engine starts at each source.

const SOURCES = ["web", "sale", "jobs"];
const file = (simulation: Partial<Simulation>) => ({
  format: "diagrams/v1" as const,
  title: "T",
  planning: { revision: "p4-w4" as const },
  nodes: [...SOURCES.map((id) => node(id, "client.browser", { ratePerSec: 1 })), node("api", "service.node", fast)],
  edges: SOURCES.map((id) => edge(id, "api", "async")),
  simulations: [{ id: "s", title: "S", seed: 1, traffic: [], ...simulation }],
});
type File = ReturnType<typeof file>;

/** As many as the engine asks luck for, one at a time: each message it starts, and where. */
function started(d: File, simulation: Simulation) {
  const counts: Record<string, number> = {};
  const luck = createLuck(1);
  const run = createSimulationRun(d, simulation, {
    seed: 1,
    luck: {
      ...luck,
      born(family, from, ...rest) {
        counts[from] = (counts[from] ?? 0) + (simulation.scale ?? 1);
        return luck.born(family, from, ...rest);
      },
    },
  });
  for (let at = 0; at < simulation.durationMs!; at += 10) run.step(10);
  return counts;
}
const says = (d: File) =>
  /Traffic assumed: (.*?)( · simulation.*)?$/m.exec(
    toMarkdown(buildDrillSheet(drillSource(d, { kind: "component", id: "api" }, { traffic: "s" }))),
  )![1];
const constant = (ratePerSec: number, durationMs: number, fromMs = 0): TrafficShape => ({
  kind: "constant",
  ratePerSec,
  durationMs,
  fromMs,
});

it("names only who sends in the time played, with what they send there", () => {
  const d = file({
    durationMs: 120_000,
    traffic: [
      { id: "a", node: "web", shape: constant(10, 60_000) },
      { id: "b", node: "sale", shape: constant(990, 50_000, 70_000) },
    ],
  });
  expect(says(d)).toBe("600 messages from web (10/s), in 60 s");
});

it("counts the last moment as the engine does", () => {
  const inject = (atMs: number, count: number, spreadMs: number) => ({
    atMs,
    action: { do: "inject" as const, node: "web", count, spreadMs },
  });
  const d = file({
    durationMs: 120_000,
    timeline: [inject(6000, 101, 100_000), inject(59_991, 100, 9)],
  });
  // 55 of the first. The others start at the step after 59.991 s, which is the last: one of them.
  expect(started(d, planOf(d, "s").simulation)).toEqual({ web: 56 });
  expect(says(d)).toBe("56 messages from web, in 60 s");
});

it("gives the range where a rate changes, and says when some came on top of it", () => {
  const ramp: TrafficShape = { kind: "ramp", startRate: 2, stages: [{ durationMs: 40_000, targetRate: 42 }] };
  const d = file({
    durationMs: 30_000,
    traffic: [
      { id: "a", node: "web", shape: ramp },
      { id: "b", node: "sale", shape: constant(20, 10_000, 5000) },
      { id: "c", node: "jobs", shape: constant(5, 30_000) },
      { id: "d", node: "jobs", shape: { kind: "burst", count: 7, atMs: 8000 } },
    ],
  });
  expect(says(d)).toBe(
    "510 messages from web (2/s to 32/s), 200 messages from sale (0/s to 20/s), and 157 messages from jobs (5/s, and some at set moments), in 30 s",
  );
});

describe("random traffic", () => {
  const shape = (next: () => number): TrafficShape => {
    const ms = (most: number) => Math.floor(next() * most);
    const rate = () => Math.round(next() * 200) / 10;
    switch (Math.floor(next() * 4)) {
      case 0:
        return constant(rate(), ms(90_000), ms(80_000));
      case 1:
        return {
          ...{ kind: "ramp", startRate: rate(), fromMs: ms(50_000) },
          stages: [1, 2, 3].map(() => ({ durationMs: ms(20_000), targetRate: rate() })),
        };
      case 2:
        return {
          kind: "spike",
          baseRate: rate(),
          peakRate: rate() * 3,
          atMs: ms(70_000),
          peakMs: ms(9000),
          durationMs: ms(90_000),
        };
      default:
        return { kind: "burst", count: ms(80), atMs: ms(70_000), spreadMs: ms(20_000) };
    }
  };
  it.each(Array.from({ length: 30 }, (_, i) => i + 1))("%i: as many as the engine starts, at its rates", (seed) => {
    const next = random(seed);
    const some = <T>(most: number, make: (i: number) => T) =>
      Array.from({ length: Math.floor(next() * (most + 1)) }, (_, i) => make(i));
    const source = () => SOURCES[Math.floor(next() * SOURCES.length)];
    const d = file({
      durationMs: 20_000 + Math.floor(next() * 100) * 1000,
      scale: [1, 1, 2, 5][Math.floor(next() * 4)],
      multipliers: { traffic: [1, 1, 0.5, 2][Math.floor(next() * 4)] },
      traffic: [
        // Something to play at all.
        { id: "first", node: "web", shape: constant(3, 30_000) },
        ...some(4, (i) => ({ id: `t${i}`, node: source(), shape: shape(next) })),
      ],
      timeline: some(4, () => ({
        // Often around the last moment.
        atMs: next() < 0.5 ? 59_980 + Math.floor(next() * 30) : Math.floor(next() * 90_000),
        action: {
          do: "inject" as const,
          node: source(),
          count: Math.floor(next() * 120),
          spreadMs: Math.floor(next() * 40),
        },
      })),
    });
    const { sent, simulation } = planOf(d, "s");
    const played = simulation.durationMs!;
    expect(Object.fromEntries(sent.map(({ node, count }) => [node, count]))).toEqual(started(d, simulation));
    const times = simulation.multipliers!.traffic!;
    for (const { node, rate } of sent) {
      const own = simulation.traffic.filter((p) => p.node === node && p.shape.kind !== "burst");
      const all = Array.from(
        { length: played },
        (_, ms) => times * own.reduce((sum, p) => sum + trafficRateAt(p.shape, ms), 0),
      );
      const [low, high] = [all.reduce((a, b) => Math.min(a, b)), all.reduce((a, b) => Math.max(a, b))];
      // A ramp is a millisecond further than the last one looked at.
      expect(Math.abs((rate?.low ?? 0) - low), node).toBeLessThan(0.1);
      expect(Math.abs((rate?.high ?? 0) - high), node).toBeLessThan(0.1);
    }
    // And on the sheet, the same numbers.
    const text = says(d);
    for (const { node, count } of sent)
      expect(text).toContain(`${count.toLocaleString("en")} ${count === 1 ? "message" : "messages"} from ${node}`);
    for (const id of SOURCES) if (!sent.some((s) => s.node === id)) expect(text).not.toContain(id);
  });
});
