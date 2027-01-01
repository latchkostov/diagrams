import { expect, it } from "vitest";
import { helpDifference, pairsOf, runsDiffer, type HelpPair } from "./helpPlan";
import type { OutageOutcome } from "./outagePlan";

const o = (missing: number | null, over: Partial<OutageOutcome> = {}): OutageOutcome => ({
  node: "db",
  missing,
  lost: 0,
  deadLettered: 0,
  refused: 0,
  waiting: 0,
  callers: [],
  fallback: [],
  recoveredMs: 0,
  failed: [],
  ...over,
});
const pair = (before: OutageOutcome, after: OutageOutcome): HelpPair => ({ before, after });
const shares = (...runs: [number, number][]) => helpDifference(runs.map(([a, b]) => pair(o(a), o(b)))).share;

it("claims less or more only when both runs move that way by 2 points", () => {
  expect(shares([33, 20], [30, 21])).toBe(-1);
  expect(shares([33, 35], [30, 41])).toBe(1);
  expect(shares([33, 20], [30, 29])).toBe(0);
  expect(shares([33, 20], [30, 30])).toBe(0);
  // One better and one worse is luck, however large.
  expect(shares([33, 10], [30, 60])).toBe(0);
  expect(shares([33, 31], [30, 28])).toBe(-1);
  expect(shares([33, 31.1], [30, 28])).toBe(0);
});

it("claims nothing without a second run to confirm it, or without a percentage", () => {
  expect(helpDifference([])).toMatchObject({ share: 0, recovery: 0, standIns: 0 });
  expect(
    pairsOf({ choice: { changes: [], skipped: [] }, before: [o(33), o(33)], after: { retry: [o(0)] } }, "retry"),
  ).toBe(undefined);
  expect(helpDifference([pair(o(null), o(null)), pair(o(null), o(null))]).share).toBe(0);
});

it("compares getting back to normal, with never as later than any time", () => {
  const back = (...runs: [number | null, number | null][]) =>
    helpDifference(runs.map(([a, b]) => pair(o(50, { recoveredMs: a }), o(50, { recoveredMs: b })))).recovery;
  expect(back([0, 5000], [0, 5500])).toBe(1);
  expect(back([0, 500], [0, 5500])).toBe(0);
  expect(back([null, 3000], [null, 9000])).toBe(-1);
  expect(back([3000, null], [1000, null])).toBe(1);
  expect(back([null, null], [null, null])).toBe(0);
  expect(back([null, null], [null, 3000])).toBe(0);
});

it("names an expectation only when both runs agree on it, and counts the first run's stand-ins", () => {
  const before = (...failed: string[]) => o(50, { failed });
  const d = helpDifference([
    pair(
      before("a", "b"),
      o(0, {
        failed: ["c", "d"],
        fallback: [
          { node: "x", requests: 200 },
          { node: "y", requests: 40 },
        ],
      }),
    ),
    pair(before("a"), o(0, { failed: ["d"], fallback: [{ node: "x", requests: 10 }] })),
  ]);
  expect(d).toMatchObject({ met: ["a"], broken: ["d"], standIns: 240 });
});

it("shows the second run's numbers only when they are 2 points away", () => {
  expect(runsDiffer([pair(o(82), o(70)), pair(o(53), o(41))])).toBe(true);
  expect(runsDiffer([pair(o(33), o(29)), pair(o(33), o(30))])).toBe(false);
});

it("a run that was too big answers for the change", () => {
  const choice = { changes: [], skipped: [] };
  expect(pairsOf({ choice, before: [o(1), o(1)], after: { retry: [null] } }, "retry")).toBeNull();
  expect(pairsOf({ choice, before: [o(1), o(1)], after: { retry: [o(2), o(3)] } }, "retry")).toHaveLength(2);
});
