import { expect, it } from "vitest";
import type { HelpChange } from "./helpPlan";
import { helpLine, helpTitle } from "./helpWords";
import { wholeShare, type OutageMeasure, type Recovery } from "./outagePlan";

const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
const title = (kind: HelpChange["kind"], value: number) => plain(helpTitle({ kind, edits: [], value }));
const o = (share: number | null, recoveredMs: Recovery = 0): OutageMeasure => ({
  share,
  recoveredMs,
  standIns: 0,
  expectations: [],
});
const line = (before: OutageMeasure, after: OutageMeasure, watchedMs = 15_000) => {
  const change: HelpChange = { kind: "retry", edits: [] };
  const tried = {
    callers: new Map(),
    choice: { changes: [change], skipped: [] },
    watchedMs,
    before: [before, before],
    after: { retry: [after, after] },
  };
  const { result, spoken, details } = helpLine(tried, change)!;
  return {
    result: plain(result),
    spoken: plain(spoken),
    back: plain(details.find((d) => d.key === "back")?.text ?? ""),
  };
};

it("says a short limit in milliseconds: 20 ms isn't 0 s", () => {
  expect(title("queue", 20)).toBe("Limited queue, 20 ms at most");
  expect(title("timeout", 150)).toBe("Timeout of 150 ms");
  expect(title("timeout", 1000)).toBe("Timeout of 1 s");
  expect(title("timeout", 2500)).toBe("Timeout of 2.5 s");
});

it("says for how long this run went on, when it's never back to normal", () => {
  expect(line(o(50, 3000), o(50, null), 45_000).back).toBe("Back to normal: after 3 s → not within 45 s");
  expect(line(o(50, null), o(50, 200)).back).toBe("Back to normal: not within 15 s → after 200 ms");
  // That isn't never: the simulation ended too soon to tell.
  expect(line(o(50, "unknown"), o(50, 200)).back).toBe("Back to normal: not clear → after 200 ms");
  expect(line(o(50, null), o(50, "unknown")).back).toBe("Back to normal: not within 15 s → not clear");
  expect(line(o(50, "unknown"), o(20, "unknown")).back).toBe("");
});

it("says that the share shows no clear difference, also when something else does", () => {
  // 51 → 50 in one run and 51 → 99 in the other, both a second slower.
  const change: HelpChange = { kind: "breaker", edits: [] };
  const { result, spoken, details } = helpLine(
    {
      callers: new Map(),
      choice: { changes: [change], skipped: [] },
      watchedMs: 15_000,
      before: [o(51, 1000), o(51, 1000)],
      after: { breaker: [o(50, 2000), o(99, 2000)] },
    },
    change,
  )!;
  expect([result, spoken]).toEqual(["no clear difference", "no clear difference"]);
  expect(details.map((d) => plain(d.text))).toEqual(
    expect.arrayContaining(["Back to normal: after 1 s → after 2 s", "The two runs: 51% → 50%, and 51% → 99%"]),
  );
});

it("rounds a share only to show it", () => {
  expect(line(o(32.6), o(20.4))).toMatchObject({
    result: "33% → 20%",
    spoken: "20% of the traffic didn't arrive, down from 33%",
  });
  expect(line(o(40), o(0.4)).result).toBe("40% → under 1%");
  expect(line(o(40), o(wholeShare((300 / 301) * 100))).result).toBe("40% → over 99%");
  expect(line(o(1.667), o(0)).result).toBe("no clear difference");
  expect(line(o(100), o(null))).toMatchObject({
    result: "the share couldn't be measured",
    spoken: "the share couldn't be measured",
  });
});

it("gives both numbers where a cut's share stayed the same and something else didn't", () => {
  const change: HelpChange = { kind: "timeout", edits: [] };
  const runs = <T>(one: T) => Array.from({ length: 8 }, () => one);
  const cut = (before: OutageMeasure, after: OutageMeasure) => {
    const choice = { changes: [change], skipped: [] };
    const tried = { callers: new Map(), choice, watchedMs: 15_000, trouble: "cut" as const };
    return helpLine({ ...tried, before: runs({ ...before, there: 400 }), after: { timeout: runs(after) } }, change)!;
  };
  expect(plain(cut(o(100, null), o(100, 1000)).result)).toBe("100% → 100%");
  expect(plain(cut(o(100, null), o(100, null)).result)).toBe("no clear difference");
  expect(plain(cut(o(30, null), o(20, 1000)).result)).toBe("30% → 20%");
});
