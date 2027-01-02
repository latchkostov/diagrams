import { describe, expect, it } from "vitest";
import { played, web, work } from "../../lab/compareRunsFixture";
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
/** So many requests failed, and so many still wait. */
const asked = (failed: number, waiting = 0) => ({ requests: [web(100, 200, { failed, waiting })] });

describe("what the runs of two versions say", () => {
  it("is better or worse when every run of one lies beyond every run of the other", () => {
    const some = (from: number) => (run: number) => asked(from + run);
    expect(row(runs(some(200), some(20)), "requests")!.verdict).toBe("better");
    expect(row(runs(some(20), some(200)), "requests")!.verdict).toBe("worse");
    expect(row(runs(some(20), some(200)), "pace")!.verdict).toBe("worse");
    expect(row(runs({}, {}), "requests")!.verdict).toBe("same");
  });

  it("is unclear when one run reaches into the others", () => {
    const all = runs(asked(100), (run) => asked(run === 3 ? 101 : 20));
    expect(row(all, "requests")!.verdict).toBe("unclear");
  });

  it("isn't a difference of a few messages, or within the recorder's steps", () => {
    expect(row(runs(asked(2), asked(4)), "requests")!.verdict).toBe("same");
    const times = (p50: number, p95: number) => ({ requests: [web(p50, p95)] });
    expect(row(runs(times(100, 200), times(112, 224)), "time")!.verdict).toBe("same");
    expect(row(runs(times(100, 200), times(200, 400)), "time")!.verdict).toBe("worse");
  });

  it("holds for requests whatever becomes of those that still wait", () => {
    expect(row(runs(asked(300), asked(20, 400)), "requests")!.verdict).toBe("unclear");
    expect(row(runs(asked(20, 400), asked(300)), "requests")!.verdict).toBe("unclear");
    expect(row(runs(asked(300), asked(20, 100)), "requests")!.verdict).toBe("better");
    expect(row(runs(asked(20, 400), asked(20, 400)), "requests")!.verdict).toBe("same");
  });

  it("has no verdict on requests when a part of a dot failed, as its source counts all of it as one", () => {
    const all = runs(asked(300), (run) => ({ ...asked(0), split: run === 5 }));
    for (const kind of ["requests", "pace", "time"] as const) {
      expect(row(all, kind)!.held, kind).toBe(true);
      expect(row(all, kind)!.verdict, kind).toBeUndefined();
    }
  });

  it("has no verdict on times unless all that the source asked for succeeded by itself", () => {
    for (const some of [{ failed: 1 }, { waiting: 1 }, { fallback: 1 }]) {
      const quick = row(runs({ requests: [web(100, 200)] }, { requests: [web(10, 20, some)] }), "time")!;
      expect(quick).toMatchObject({ held: true });
      expect(quick.verdict).toBeUndefined();
    }
  });

  it("has a verdict on a backlog only if nothing went wrong and as much got there in both", () => {
    const long = { backlog: { dots: 300, node: "queue" } };
    expect(row(runs(long, {}), "backlog")!.verdict).toBe("better");
    expect(row(runs({}, long), "backlog")!.verdict).toBe("worse");
    for (const other of [{ harmed: true }, { given: { queue: 900 } }, { given: {} }] as Partial<Played>[])
      for (const all of [runs(long, other), runs(other, long)]) {
        expect(row(all, "backlog")).toMatchObject({ held: true });
        expect(row(all, "backlog")!.verdict).toBeUndefined();
      }
  });

  it("gives what was processed without a verdict, with what else was counted there", () => {
    const all = runs({ work: { email: work(1200) } }, { work: { email: work(0, { failed: 1200 }) } });
    const email = row(all, "work")!;
    expect(email.verdict).toBeUndefined();
    expect(email).toMatchObject({ parts: { older: {}, newer: { failed: Array(RUNS).fill(1200) } } });
  });

  it("shows the sources and components that differ most, and how many more there are", () => {
    const many = (some: number) => ({
      work: Object.fromEntries(["a", "b", "c", "d", "e", "f"].map((id) => [id, work(id === "e" ? some : 100)])),
    });
    const all = runs(many(100), many(50));
    const shown = all.rows.flatMap((r) => (r.kind === "work" ? [r.node] : []));
    expect(shown).toEqual(["a", "b", "c", "e"]);
    expect(all.missing).toContainEqual({ kind: "more", count: 2 });
  });

  it("says why there are no requests or times", () => {
    expect(runs({ requests: [] }, { requests: [] }).missing).toContainEqual({ kind: "requests" });
    for (const other of [{ requests: [] }, { requests: [], partly: ["web"] }])
      expect(runs({}, other).missing).toContainEqual({ kind: "waits", nodes: ["web"], in: "newer" });
    expect(runs({}, { requests: [web(100, 200, { samples: 30 })] }).missing).toEqual([
      { kind: "time", why: "few", node: "web", percentile: "p95" },
    ]);
  });

  it("gives real messages, not dots, and where they end in one version only", () => {
    const all = runs({ scale: 10, ...asked(200) }, { scale: 10, work: { email: work(1), invoices: work(1) } });
    expect(all.sent).toBe(12_000);
    expect(row(all, "requests")).toMatchObject({ sent: 12_000, parts: { older: { failed: Array(RUNS).fill(2000) } } });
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
