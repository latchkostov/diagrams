import { expect, it } from "vitest";
import type { HelpChange } from "./helpPlan";
import { helpLine, helpTitle } from "./helpWords";
import type { OutageMeasure } from "./outagePlan";

const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
const title = (kind: HelpChange["kind"], value: number) => plain(helpTitle({ kind, edits: [], value }));
const o = (share: number | null, recoveredMs: number | null = 0): OutageMeasure => ({
  share,
  recoveredMs,
  standIns: 0,
  expectations: [],
});
const line = (before: OutageMeasure, after: OutageMeasure, watchedMs = 15_000) => {
  const change: HelpChange = { kind: "retry", edits: [] };
  const tried = {
    choice: { changes: [change], skipped: [] },
    watchedMs,
    before: [before, before],
    after: { retry: [after, after] },
  };
  const { result, spoken, details } = helpLine(tried, change, (id) => id)!;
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
});

it("rounds a share only to show it", () => {
  expect(line(o(32.6), o(20.4))).toMatchObject({
    result: "33% → 20%",
    spoken: "20% of the traffic didn't arrive, down from 33%",
  });
  expect(line(o(40), o(0.4)).result).toBe("40% → under 1%");
  expect(line(o(1.667), o(0)).result).toBe("no clear difference");
  expect(line(o(100), o(null))).toMatchObject({
    result: "the share couldn't be measured",
    spoken: "the share couldn't be measured",
  });
});
