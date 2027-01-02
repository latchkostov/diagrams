import { expect, it } from "vitest";
import { HELP_RUNS, type HelpBefore, type HelpChange } from "./helpPlan";
import { helpLine, helpTitle } from "./helpWords";
import { wholeShare, type OutageMeasure, type Recovery } from "./outagePlan";

const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
const title = (kind: HelpChange["kind"], value: number) => plain(helpTitle({ kind, edits: [], value }));
const o = (share: number | null, recoveredMs: Recovery = 0): HelpBefore => ({
  share,
  there: 1000,
  recoveredMs,
  standIns: {},
  places: { web: -10 * (share ?? 0) },
  expectations: [],
});
const runs = <T>(...some: T[]): T[] => Array.from({ length: HELP_RUNS }, (_, run) => some[run % some.length]);
const line = (before: HelpBefore, after: OutageMeasure, watchedMs = 15_000) => {
  const change: HelpChange = { kind: "retry", edits: [] };
  const tried = {
    callers: new Map(),
    choice: { changes: [change], skipped: [] },
    watchedMs,
    before: runs(before),
    after: { retry: runs(after) },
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
      before: runs(o(51, 1000)),
      after: { breaker: runs(o(50, 2000), o(99, 2000)) },
    },
    change,
  )!;
  expect([result, spoken]).toEqual(["no clear difference", "no clear difference"]);
  expect(details.map((d) => plain(d.text))).toEqual(
    expect.arrayContaining([
      "Back to normal: after 1 s → after 2 s",
      "8 runs: 51% to 51% without it, 50% to 99% with it",
    ]),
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
  const cut = (before: HelpBefore, after: OutageMeasure) => {
    const choice = { changes: [change], skipped: [] };
    const tried = { callers: new Map(), choice, watchedMs: 15_000, trouble: "cut" as const };
    return helpLine({ ...tried, before: runs(before), after: { timeout: runs(after) } }, change)!;
  };
  const back = cut(o(100, null), o(100, 1000));
  expect(plain(back.result)).toBe("100% → 100%");
  expect(plain(back.spoken)).toBe("about as much of the traffic is missing: 100% without the change, 100% with it");
  expect(plain(cut(o(100, null), o(100, null)).result)).toBe("no clear difference");
  expect(plain(cut(o(30, null), o(20, 1000)).result)).toBe("30% → 20%");
});

it("says in a slowdown that it hadn't arrived yet, and no range of a single run", () => {
  const change: HelpChange = { kind: "timeout", edits: [] };
  const slow = (before: HelpBefore[], after: OutageMeasure[]) => {
    const choice = { changes: [change], skipped: [] };
    const tried = { callers: new Map(), choice, watchedMs: 15_000, trouble: "slow" as const };
    return helpLine({ ...tried, before, after: { timeout: after } }, change)!;
  };
  expect(plain(slow(runs(o(44)), runs(o(13))).spoken)).toBe(
    "13% of the traffic hadn't arrived by the end of the run, down from 44%",
  );
  expect(plain(slow(runs(o(13)), runs(o(44))).spoken)).toBe(
    "44% of the traffic hadn't arrived by the end of the run, up from 13%",
  );
  // The places say otherwise, so the first run rules it out.
  const one = slow([o(44)], [{ ...o(40), places: o(44).places }]);
  expect(one.result).toBe("no clear difference");
  expect(one.details.map((d) => d.key)).toEqual(["gives"]);
  const few = { ...o(44), there: 30, places: { web: -13 } };
  expect(slow([few], [{ ...o(40), places: { web: -12 } }]).details.map((d) => d.key)).toEqual(["gives"]);
});

it("says that less or more arrives where the percentage has no room for it", () => {
  const change: HelpChange = { kind: "breaker", edits: [] };
  const words = (web: number, after: number) => {
    const choice = { changes: [change], skipped: [] };
    const tried = { callers: new Map(), choice, watchedMs: 15_000 };
    const line = helpLine(
      {
        ...tried,
        before: runs({ ...o(33), places: { web } }),
        after: { breaker: runs({ ...o(34, 4800), places: { web: after } }) },
      },
      change,
    )!;
    expect(JSON.stringify(line.details)).not.toContain("%");
    return [line.result, line.spoken];
  };
  expect(words(-249, -359)).toEqual(["less arrives", "less arrives"]);
  expect(words(-359, -249)).toEqual(["more arrives", "more arrives"]);
});

it("says nothing of a percentage when one place gains what another loses", () => {
  const change: HelpChange = { kind: "fallback", edits: [] };
  const at = (share: number, web: number, app: number) => ({ ...o(share), places: { web, app } });
  const line = helpLine(
    {
      callers: new Map(),
      choice: { changes: [change], skipped: [] },
      watchedMs: 15_000,
      before: runs(at(65, -650, 0)),
      after: { fallback: runs(at(33, -100, -230)) },
    },
    change,
  )!;
  expect([line.result, line.spoken]).toEqual(Array(2).fill("more arrives in one place, less in another"));
  expect(JSON.stringify(line.details)).not.toContain("%");
});

it("says only that it can't tell where several components shared the work", () => {
  const change: HelpChange = { kind: "fallback", edits: [] };
  const line = (twice: number) =>
    helpLine(
      {
        callers: new Map(),
        choice: { changes: [change], skipped: [] },
        watchedMs: 15_000,
        before: runs({ ...o(65), twice }),
        after: { fallback: runs({ ...o(0), standIns: { web: 300 } }) },
      },
      change,
    )!;
  const words = "can't tell: several components shared the same work";
  expect(line(500)).toMatchObject({ result: words, spoken: words });
  // What the change gives up is true all the same.
  expect(line(500).details.map((d) => d.key)).toEqual(["gives"]);
  expect(line(1).result).toContain("→");
});
