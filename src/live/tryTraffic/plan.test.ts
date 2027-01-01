import { expect, it } from "vitest";
import type { Expectation, Simulation } from "../../model/types";
import { TRAFFIC_STOPS } from "../capacityModel";
import {
  answerOf,
  isExact,
  levelsFor,
  multiplierText,
  needsTraffic,
  nextRun,
  type Level,
  type Reading,
  type TryPlan,
  type Unsure,
} from "./plan";

const base = { id: "s", title: "S", traffic: [] } as unknown as Simulation;
const plan = (current = 1, over: Partial<TryPlan> = {}): TryPlan => ({
  base,
  own: true,
  ...levelsFor(current),
  peak: 100,
  judged: [],
  exact: [],
  fromMs: 15_000,
  ...over,
});
const good: Reading = { signs: [], missed: [], scale: 1, playedMs: 60_000 };
const bad: Reading = { ...good, signs: [{ node: "api", what: "waiting", atMs: 1, count: 9 }] };

const unsure = (why: Unsure): Reading => ({ ...good, unsure: why });
const little: Reading = { ...good, missed: [{ label: "150 handled", atMs: 1, more: true }] };

/** Plays a made-up system to the end: `holds` says whether a level holds in a run, or what the run finds. */
function play(p: TryPlan, holds: (traffic: number, run: number) => boolean | Reading) {
  const played = new Map<number, Level>();
  const order: string[] = [];
  for (let next; (next = nextRun(p, played));) {
    const { level, run } = next;
    expect(played.get(level)?.[run], "nothing is played twice with the same luck").toBeUndefined();
    order.push(`${p.levels[level]}${run ? "'" : ""}`);
    const runs = [...(played.get(level) ?? [undefined, undefined])];
    const found = holds(p.levels[level], run);
    runs[run] = found === true ? good : found || bad;
    played.set(level, runs);
    expect(order.length).toBeLessThan(30);
  }
  const { holds: low, fails, mixed, sure, unsure } = answerOf(p, played);
  const at = (i?: number) => (i === undefined ? undefined : p.levels[i]);
  return {
    order: order.join(" "),
    holds: at(low),
    fails: at(fails),
    mixed: mixed.map((i) => p.levels[i]),
    sure,
    ...(unsure !== undefined && { unsure: at(unsure) }),
  };
}

it("doubles the traffic until it fails, plays what's between, then both neighbours with other luck", () => {
  expect(play(plan(), (x) => x <= 2.5)).toEqual({
    order: "1 2 4 2.5 3 2.5' 3'",
    holds: 2.5,
    fails: 3,
    mixed: [],
    sure: true,
  });
});

it("goes down when today's traffic doesn't hold", () => {
  const found = play(plan(), (x) => x <= 0.3);
  expect(found).toMatchObject({ holds: 0.3, fails: 0.4, sure: true });
  expect(found.order).toMatch(/^1 0\.5 0\.25 /);
});

it("finds neighbours for a limit anywhere, from any setting in use", () => {
  for (const current of [1, 0.1, 10, 1.3, 7.77])
    for (const limit of [...TRAFFIC_STOPS, 0.05, 100]) {
      const p = plan(current);
      const found = play(p, (x) => x <= limit);
      const under = p.levels.filter((x) => x <= limit);
      const over = p.levels.filter((x) => x > limit);
      expect(found).toMatchObject({ holds: under.at(-1), fails: over[0], mixed: [], sure: true });
    }
});

it("says so when nothing held, or everything did", () => {
  expect(play(plan(), () => false)).toMatchObject({ holds: undefined, fails: 0.1, sure: true });
  expect(play(plan(), () => true)).toMatchObject({ holds: 10, fails: undefined, sure: true });
});

it("gives a range where two runs disagree, and goes out until both agree", () => {
  // At 3× and 4× luck decides.
  const found = play(plan(), (x, run) => x < 3 || (x <= 4 && run === 0));
  expect(found).toMatchObject({ holds: 2.5, fails: 5, mixed: [4], sure: true });
  const other = play(plan(), (x, run) => x < 2 || (x <= 4 && run === 1));
  expect(other).toMatchObject({ holds: 1.5, mixed: [2] });
  // Never a level that held once above one that failed once.
  expect(other.fails === undefined || other.fails > 2).toBe(true);
});

it("gives up on a range after three settings, without claiming either end", () => {
  const found = play(plan(), (_, run) => run === 0);
  expect(found.holds).toBeUndefined();
  expect(found.fails).toBeUndefined();
  expect(found.mixed.length).toBeGreaterThan(0);
});

it("claims nothing for a level whose second run can't tell", () => {
  // The second run has smaller dots: above 1.5× it makes too many messages.
  const found = play(plan(), (x, run) => (run && x > 1.5 ? unsure({ why: "tooBig" }) : x <= 2));
  expect(found).toMatchObject({ holds: 1.5, fails: undefined, unsure: 2 });
  expect(found.mixed, "they don't disagree").toEqual([]);
});

it("looks below and above what can't be told", () => {
  const found = play(plan(), (x) => (x > 2 && x <= 3 ? unsure({ why: "rising" }) : x <= 2));
  expect(found).toMatchObject({ holds: 2, fails: 4, unsure: 2.5 });
});

it("looks for a slow source with more traffic, and for one lost in big dots with less", () => {
  const few = unsure({ why: "few", node: "slow" });
  expect(play(plan(), (x) => (x <= 2 ? few : x <= 5))).toMatchObject({ holds: 5, fails: 6 });
  expect(play(plan(), () => few)).toMatchObject({ order: "1 2 4 8 10", holds: undefined, unsure: 10 });
  const coarse: Reading = { ...few, scale: 20 };
  const found = play(plan(), (x) => (x <= 0.25 ? true : coarse));
  expect(found).toMatchObject({ holds: 0.25, fails: undefined, unsure: 0.3 });
  expect(found.order).toMatch(/^1 0\.5 0\.25 /);
});

it("goes up for an expectation that needs more traffic, and down only when nothing above meets it", () => {
  const p = plan(1, { judged: [0] });
  const missed: Reading = { ...good, missed: [{ label: "quick", atMs: 1 }] };
  const more = play(p, (x) => (x < 1.5 ? little : x <= 3 ? true : missed));
  expect(more).toMatchObject({ holds: 3, fails: 4 });
  // Above 2.5× so much is lost that too little is handled again.
  const collapse = play(plan(4, { judged: [0] }), (x) => (x <= 2.5 ? true : little));
  expect(collapse).toMatchObject({ holds: 2.5, fails: 3 });
  expect(play(p, () => little)).toMatchObject({ holds: undefined, fails: 0.1 });
});

it("always gets on, whatever the multiplier in use", () => {
  for (const current of [1e-10, 1e-300, 1e9])
    for (const limit of [0, 1, 1e12]) {
      const p = plan(current);
      const under = p.levels.filter((x) => x <= limit);
      expect(play(p, (x) => x <= limit).holds).toBe(under.at(-1));
    }
});

it("keeps what was found when it ends early, and says it isn't sure", () => {
  const p = plan();
  const level = (x: number) => p.levels.indexOf(x);
  const played = new Map<number, Level>([
    [level(1), [good, undefined]],
    [level(2), [good, undefined]],
    [level(4), [bad, undefined]],
  ]);
  expect(answerOf(p, played)).toEqual({ holds: level(2), fails: level(4), mixed: [], sure: false });
  expect(answerOf(p, new Map())).toEqual({ holds: undefined, fails: undefined, mixed: [], sure: false });
});

it("judges by the expectations when there are any, and by lost or waiting work when there aren't", () => {
  const met = { ...bad };
  const missed = { ...good, missed: [{ label: "p95 < 1 s", atMs: 5 }] };
  const one = (r: Reading, judged: number[]) =>
    answerOf(plan(1, { judged }), new Map([[levelsFor(1).start, [r, undefined]]]));
  expect(one(met, [0]).holds).toBeDefined();
  expect(one(missed, [0]).fails).toBeDefined();
  expect(one(met, []).fails).toBeDefined();
});

it("leaves out expectations about an amount, which more traffic changes by itself", () => {
  const e = (field: string, op: string, value: number) =>
    isExact({ id: "e", label: "", metric: { node: "a", field }, op, value, when: "end" } as unknown as Expectation);
  expect(e("processed", "==", 300)).toBe(true);
  expect(e("processed", ">=", 300)).toBe(false);
  expect(e("dropped", "<=", 30)).toBe(true);
  expect(e("dropped", "==", 0)).toBe(false);
  expect(e("dropped", "<=", 0)).toBe(false);
  expect(e("dropped", "<", 1)).toBe(false);
  expect(e("p95", "<=", 300)).toBe(false);
  expect(e("lag", "<=", 300)).toBe(false);
});

it("knows an expectation that more traffic can meet", () => {
  const e = (field: string, op: string) =>
    needsTraffic({ id: "e", label: "", metric: { node: "a", field }, op, value: 150 } as unknown as Expectation);
  expect(e("processed", ">=")).toBe(true);
  expect(e("throughput", ">")).toBe(true);
  expect(e("processed", "<=")).toBe(false);
  expect(e("hitRatio", ">=")).toBe(false);
  expect(e("lag", ">=")).toBe(false);
});

it("puts a setting of one's own among the slider's", () => {
  const { levels, start } = levelsFor(1.3);
  expect(levels[start]).toBe(1.3);
  expect(levels).toEqual([...levels].sort((a, b) => a - b));
  expect(new Set(levels).size).toBe(levels.length);
  // No traffic at all: nothing to multiply, so it starts from 1×.
  expect(levelsFor(0).levels[levelsFor(0).start]).toBe(1);
});

it("says a setting with as many digits as tell it from the others", () => {
  expect([1, 0.1, 2.5, 0.12, 1.001, 0.002, 0.00002, 1.0000001, 0.1 + 0.2].map(multiplierText)).toEqual([
    "1×",
    "0.1×",
    "2.5×",
    "0.12×",
    "1.001×",
    "0.002×",
    "0.00002×",
    "1.0000001×",
    "0.3×",
  ]);
});
