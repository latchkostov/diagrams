import { describe, expect, it } from "vitest";
import { played, web } from "../../lab/compareRunsFixture";
import type { Expectation } from "../../model/types";
import { judge, type RunRow } from "./judge";
import { RUNS } from "./plan";
import type { Played } from "./play";

type Change = Partial<Played> | ((run: number) => Partial<Played>);
const runs = (older: Change, newer: Change, expectations?: Expectation[]) => {
  const of = (change: Change, run: number) => played(typeof change === "function" ? change(run) : change);
  return judge(
    Array.from({ length: RUNS }, (_, run) => ({ older: of(older, run), newer: of(newer, run) })),
    expectations,
  )!;
};
const row = <K extends RunRow["kind"]>(all: { rows: RunRow[] }, kind: K) =>
  all.rows.find((r): r is RunRow & { kind: K } => r.kind === kind);
const expectation = { id: "e", label: "E", metric: { system: "inSystem" }, op: "==", value: 0 } as Expectation;

describe("what the runs of two versions say", () => {
  it("is better or worse when every run of one lies beyond every run of the other", () => {
    const some = (from: number) => (run: number) => ({ short: from + run });
    expect(row(runs(some(200), some(20)), "short")!.verdict).toBe("better");
    expect(row(runs(some(20), some(200)), "short")!.verdict).toBe("worse");
    expect(row(runs({}, {}), "short")!.verdict).toBe("same");
  });

  it("is unclear when one run reaches into the others", () => {
    expect(
      row(
        runs({ short: 100 }, (run) => ({ short: run === 3 ? 101 : 20 })),
        "short",
      )!.verdict,
    ).toBe("unclear");
  });

  it("isn't a difference of a few messages, or within the recorder's steps", () => {
    expect(row(runs({ short: 2 }, { short: 4 }), "short")!.verdict).toBe("same");
    const times = (p50: number, p95: number) => ({ answers: [web(p50, p95)] });
    expect(row(runs(times(100, 200), times(112, 224)), "time")!.verdict).toBe("same");
    expect(row(runs(times(100, 200), times(200, 400)), "time")!.verdict).toBe("worse");
  });

  it("holds for losses even if everything still under way were lost", () => {
    expect(row(runs({ short: 300 }, { short: 20, open: 400 }), "short")!.verdict).toBe("unclear");
    expect(row(runs({ short: 20, open: 400 }, { short: 300 }), "short")!.verdict).toBe("unclear");
    expect(row(runs({ short: 300 }, { short: 20, open: 100 }), "short")!.verdict).toBe("better");
    // As many lost and as many under way is the same.
    expect(row(runs({ short: 20, open: 400 }, { short: 20, open: 400 }), "short")!.verdict).toBe("same");
  });

  it("has no verdict on times unless all that the source sent got through", () => {
    const quick = row(runs({ answers: [web(100, 200)] }, { answers: [web(10, 20, { whole: false })] }), "time")!;
    expect(quick.held).toBe(true);
    expect(quick.verdict).toBeUndefined();
  });

  it("has no verdict on a backlog when something was lost, whichever version it is", () => {
    const long = { backlog: { dots: 300, node: "queue" } };
    const backlog = row(runs(long, { short: 600 }), "backlog")!;
    expect(backlog.held).toBe(true);
    expect(backlog.verdict).toBeUndefined();
    expect(row(runs({ short: 600 }, long), "backlog")).toMatchObject({ held: true });
    expect(row(runs(long, {}), "backlog")!.verdict).toBe("better");
  });

  it("leaves out what became of the messages when that isn't certain in one run", () => {
    const all = runs({}, (run) => ({ certain: run !== 5, ends: ["email", "invoices"] }));
    for (const kind of ["arrived", "short", "open", "finished"] as const) expect(row(all, kind)).toBeUndefined();
    expect(all.missing).toContainEqual({ kind: "outcomes" });
    expect(all.endsOnly).toEqual({ older: [], newer: [] });
    expect(row(all, "backlog")!.verdict).toBe("same");
  });

  it("says why there's no response time", () => {
    expect(runs({ answers: [] }, { answers: [] }).missing).toContainEqual({ kind: "times" });
    expect(runs({}, { answers: [] }).missing).toContainEqual({ kind: "times", in: "newer" });
    expect(runs({}, { answers: [web(100, 200, { samples: 30 })] }).missing).toEqual([
      { kind: "time", why: "few", node: "web", percentile: "p95" },
    ]);
  });

  it("gives real messages, not dots, and where they arrive in one version only", () => {
    const all = runs({ scale: 10, short: 200 }, { scale: 10, ends: ["email", "invoices"] });
    expect(all.sent).toBe(12_000);
    expect(row(all, "short")!.older[0]).toBe(2000);
    expect(all.endsOnly).toEqual({ older: [], newer: ["invoices"] });
  });

  it("is nothing when the versions didn't get the same messages", () => {
    expect(runs({}, { sent: 1199 })).toBeUndefined();
    expect(runs({}, { scale: 2 })).toBeUndefined();
    expect(runs({}, { stream: 2 })).toBeUndefined();
  });

  it("compares expectations only when all runs agree and there was something to measure", () => {
    const met = (older: Played["expectations"], newer: Change) => runs({ expectations: older }, newer, [expectation]);
    expect(row(met(["fail"], { expectations: ["pass"] }), "expectation")).toMatchObject({
      older: false,
      newer: true,
    });
    const one = met(["pass"], (run) => ({ expectations: [run ? "pass" : "fail"] }));
    expect(one.missing).toContainEqual({ kind: "expectation", label: "E", why: "disagree", in: "newer" });
    expect(met(["pass"], { expectations: ["unmeasured"] }).missing[0]).toMatchObject({ why: "unmeasured" });
  });
});
