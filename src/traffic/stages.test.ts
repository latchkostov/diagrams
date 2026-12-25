import { expect, it, describe } from "vitest";
import { trafficRateAt, trafficWindow } from "../sim/simulation";
import { busiest, lengthOf, toStages, type Fit } from "./stages";
import type { Curve } from "./rows";
import { shopRate } from "./samples";

function curve(rate: number[], step = 300): Curve {
  const r = Float64Array.from(rate);
  const peakAt = r.indexOf(Math.max(...rate));
  const total = rate.reduce((a, b) => a + b, 0) * step;
  const rows = { rowSec: step, gaps: 0, gapFill: "line" as const, longestGapSec: 0, leftOut: 0, clockChanges: [] };
  return { start: 0, step, rate: r, ...rows, total, peak: r[peakAt], peakAt };
}
const whole = (c: Curve) => ({ from: 0, to: lengthOf(c) });
/** What the engine will send, from its own reading of the shape. */
const played = (fit: Fit) => {
  const { endMs } = trafficWindow(fit.shape);
  let sum = 0;
  for (let t = 5; t < endMs; t += 10) sum += trafficRateAt(fit.shape, t) / 100;
  return { endMs, sum };
};
// A generator with a fixed seed: noise that is the same in every run.
const noise = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;

const random = noise(7);
const days: [string, Curve][] = [
  ["a smooth day", curve(Array.from({ length: 288 }, (_, i) => shopRate(i * 300)))],
  [
    "a noisy day",
    curve(
      Array.from({ length: 1440 }, (_, i) => shopRate(i * 60) * (0.5 + random())),
      60,
    ),
  ],
  [
    "seconds",
    curve(
      Array.from({ length: 86_400 }, (_, i) => shopRate(i) * (0.7 + 0.6 * random())),
      1,
    ),
  ],
  ["one spike at night", curve(Array.from({ length: 288 }, (_, i) => (i === 40 ? 900 : 5)))],
  [
    "steps",
    curve(
      Array.from({ length: 96 }, (_, i) => (i % 24 < 12 ? 100 : 10)),
      900,
    ),
  ],
  ["the peak first", curve([500, 100, 90, 80, 70, 60, 50, 40, 30, 20])],
  ["the peak last", curve([5, 5, 5, 5, 8, 9, 10, 400])],
  ["a tiny shop", curve(Array.from({ length: 288 }, (_, i) => shopRate(i * 300) / 5000))],
];

describe.each(days)("%s", (_name, c) => {
  it("keeps the peak, its time and the total, in stages a person can edit", () => {
    const fit = toStages(c, whole(c), 120_000);
    const { endMs, sum } = played(fit);
    expect(endMs).toBe(120_000);
    expect(fit.shape.stages.length).toBeLessThanOrEqual(18);
    expect(fit.stagesPeak / c.peak).toBeCloseTo(1, 3);
    expect((sum * (lengthOf(c) / 120)) / c.total).toBeCloseTo(1, 2);
    expect(fit.stagesTotal / c.total).toBeCloseTo(1, 2);
    // The highest rate is played where the file has it, within one of the 480 steps.
    const scale = 120_000 / lengthOf(c);
    const near = Array.from({ length: 101 }, (_, i) => (fit.peakAt + ((i - 50) / 50) * (lengthOf(c) / 480)) * scale);
    expect(Math.max(...near.map((t) => trafficRateAt(fit.shape, t))) / c.peak).toBeGreaterThan(0.98);
  });
  it("comes closer with more stages, and takes the number asked for", () => {
    const few = toStages(c, whole(c), 120_000, 4);
    const many = toStages(c, whole(c), 120_000, 30);
    expect(few.shape.stages.length).toBeLessThanOrEqual(6);
    expect(many.shape.stages.length).toBeLessThanOrEqual(32);
    expect(many.off).toBeLessThanOrEqual(few.off + 0.02);
  });
});

it("a smooth day is within 5% in a dozen stages or fewer", () => {
  const fit = toStages(days[0][1], whole(days[0][1]), 120_000);
  expect(fit.off).toBeLessThanOrEqual(0.05);
  expect(fit.shape.stages.length).toBeLessThanOrEqual(12);
});

it("a flat file is one line", () => {
  const c = curve(Array.from({ length: 50 }, () => 20));
  expect(toStages(c, whole(c), 60_000).shape).toEqual({
    kind: "ramp",
    startRate: 20,
    stages: [{ durationMs: 60_000, targetRate: 20 }],
  });
});

it("two rows, and nothing but zeros", () => {
  const two = curve([10, 30]);
  expect(toStages(two, whole(two), 60_000).stagesTotal).toBeCloseTo(two.total, 0);
  const zero = curve([0, 0, 0]);
  expect(toStages(zero, whole(zero), 60_000)).toMatchObject({ off: 0, peak: 0, stagesTotal: 0 });
});

it("one busy second in a quiet day: the total stays, and the peak it can't show is reported", () => {
  const c = curve(
    Array.from({ length: 86_400 }, (_, i) => (i === 40_000 ? 1000 : 0)),
    1,
  );
  const fit = toStages(c, whole(c), 120_000);
  expect(fit.peak).toBe(1000);
  expect(fit.stagesPeak).toBeLessThan(100);
  expect(fit.stagesTotal / c.total).toBeCloseTo(1, 1);
});

it("finds the busiest ten minutes and plays them at their own length", () => {
  const c = curve(
    Array.from({ length: 1440 }, (_, i) => shopRate(i * 60)),
    60,
  );
  const span = busiest(c, 600);
  expect(span.to - span.from).toBe(600);
  expect(Math.abs((span.from + span.to) / 2 - (19 * 3600 + 2400))).toBeLessThanOrEqual(60);
  const fit = toStages(c, span, 600_000);
  expect(played(fit).sum / fit.total).toBeCloseTo(1, 2);
  expect(busiest(curve([1, 2]), 600)).toEqual({ from: 0, to: 600 });
});

it("a file of five milliseconds has no stage without a length", () => {
  const c = curve([10, 50], 0.005);
  for (const { durationMs } of toStages(c, whole(c), 10).shape.stages) expect(durationMs).toBeGreaterThan(0);
});

it("says how far it is off the file itself, not off its averages", () => {
  // Every other second is empty: on average steady, in truth never.
  const c = curve(
    Array.from({ length: 86_400 }, (_, i) => (i % 2 ? 20 : 0)),
    1,
  );
  expect(toStages(c, whole(c), 120_000).off).toBeCloseTo(1, 1);
});
