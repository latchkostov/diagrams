import { describe, expect, it } from "vitest";
import { played } from "../../lab/compareRunsFixture";
import type { Expectation } from "../../model/types";
import { judge, type RunRow } from "./judge";
import type { Played } from "./play";

const twice = (older: Partial<Played>, newer: Partial<Played>, second = newer) =>
  judge([
    { older: played(older), newer: played(newer) },
    { older: played(older), newer: played(second) },
  ])!;
const row = <K extends RunRow["kind"]>(all: { rows: RunRow[] }, kind: K) =>
  all.rows.find((r): r is RunRow & { kind: K } => r.kind === kind);
const web = (p50: number, p95: number, samples = 1200) => ({ answers: [{ node: "web", p50, p95, samples }] });
const expectation = { id: "e", label: "E", metric: { total: "lost" }, op: "==", value: 0 } as unknown as Expectation;

describe("what two pairs of runs say", () => {
  it("says better or worse when both agree", () => {
    expect(row(twice({ short: 200 }, { short: 20 }), "short")!.verdict).toBe("better");
    expect(row(twice({ short: 20 }, { short: 200 }), "short")!.verdict).toBe("worse");
    expect(row(twice({}, {}), "short")!.verdict).toBe("same");
  });

  it("can't tell when the runs disagree, or when a few more could be chance", () => {
    expect(row(twice({ short: 100 }, { short: 20 }, { short: 200 }), "short")!.verdict).toBe("unclear");
    expect(row(twice({ short: 20 }, { short: 38 }), "short")!.verdict).toBe("unclear");
  });

  it("doesn't call a difference that the recorder's steps can make", () => {
    expect(row(twice(web(100, 200), web(112, 224)), "time")!.verdict).toBe("same");
    expect(row(twice(web(100, 200), web(200, 400)), "time")!.verdict).toBe("worse");
  });

  it("holds back a quicker time when fewer got through", () => {
    const quick = row(twice(web(100, 200), { ...web(10, 20), short: 300 }), "time")!;
    expect(quick.held).toBe(true);
    expect(quick.verdict).toBeUndefined();
    expect(row(twice(web(100, 200), { ...web(100, 200), short: 300 }), "time")!.held).toBe(true);
    expect(row(twice({ ...web(100, 200), short: 300 }, web(10, 20)), "time")!.verdict).toBe("better");
  });

  it("says why there's no response time", () => {
    expect(twice({ answers: [] }, { answers: [] }).missing).toContainEqual({ kind: "times" });
    expect(twice({}, { answers: [] }).missing).toContainEqual({ kind: "times", in: "newer" });
    expect(twice({}, web(100, 200, 30)).missing).toEqual([
      { kind: "time", why: "few", node: "web", percentile: "p95" },
    ]);
  });

  it("gives real messages, not dots", () => {
    const all = twice({ scale: 10, short: 200 }, { scale: 10 });
    expect(all.sent).toBe(12_000);
    expect(row(all, "short")!.older).toEqual([2000, 2000]);
  });

  it("says nothing when the versions didn't get the same", () => {
    expect(judge([{ older: played(), newer: played({ sent: 1199 }) }])).toBeUndefined();
    expect(judge([{ older: played(), newer: played({ scale: 2 }) }])).toBeUndefined();
  });

  it("compares expectations only when both runs agree and there was something to measure", () => {
    const met = (older: Played["expectations"], newer: Played["expectations"], second = newer) =>
      judge(
        [
          { older: played({ expectations: older }), newer: played({ expectations: newer }) },
          { older: played({ expectations: older }), newer: played({ expectations: second }) },
        ],
        [expectation],
      )!;
    expect(row(met(["fail"], ["pass"]), "expectation")).toMatchObject({ older: false, newer: true, verdict: "better" });
    expect(met(["pass"], ["pass"], ["fail"]).missing).toContainEqual({
      kind: "expectation",
      label: "E",
      why: "disagree",
      in: "newer",
    });
    expect(met(["pass"], ["unmeasured"]).missing[0]).toMatchObject({ why: "unmeasured", in: "newer" });
  });
});
