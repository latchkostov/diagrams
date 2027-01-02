import { describe, expect, it } from "vitest";
import { did, played, web } from "../../lab/compareRunsFixture";
import type { Expectation } from "../../model/types";
import { RUNS } from "./plan";
import type { Played } from "./play";
import { tableOf, type Row } from "./table";

type Change = Partial<Played> | ((run: number) => Partial<Played>);
const runs = (older: Change, newer: Change, expectations?: Expectation[]) => {
  const of = (change: Change, run: number) => played(typeof change === "function" ? change(run) : change);
  return tableOf(
    Array.from({ length: RUNS }, (_, run) => ({ older: of(older, run), newer: of(newer, run) })),
    expectations,
  )!;
};
const row = <K extends Row["kind"]>(all: { rows: Row[] }, kind: K) =>
  all.rows.find((r): r is Row & { kind: K } => r.kind === kind);
const shown = (all: { rows: Row[] }) => all.rows.flatMap((r) => (r.kind === "component" ? [r.node] : []));
const each = (value: number) => Array(RUNS).fill(value);

describe("the numbers of two versions", () => {
  it("are those of every run, with how many requests a time comes from", () => {
    const all = runs({ requests: [web(100, 200, { failed: 300 })] }, (run) => ({ requests: [web(90 + run, 180)] }));
    expect(row(all, "requests")).toMatchObject({ older: { answered: each(900), failed: each(300), sent: each(1200) } });
    expect(row(all, "time")).toMatchObject({ newer: { ms: [90, 91, 92, 93], samples: each(1200) } });
  });

  it("have no time of a run without an answer", () => {
    const all = runs({}, (run) => ({ requests: [web(100, 200, run ? {} : { waiting: 1200, samples: 0 })] }));
    expect(row(all, "time")!.newer.ms).toHaveLength(RUNS - 1);
  });

  it("say nothing of requests when a dot stands for several messages, and are in real messages", () => {
    const all = runs({ scale: 10 }, { scale: 10, components: { email: did(1, { failed: 2 }) } });
    expect(all.rows.map((r) => r.kind)).toEqual(["component", "backlog"]);
    expect(all).toMatchObject({ sent: 12_000, scale: 10, missing: [] });
    expect(row(all, "component")).toMatchObject({ older: { processed: each(12_000) }, newer: { failed: each(20) } });
  });

  it("name the sources whose requests can't be counted", () => {
    for (const other of [{ requests: [] }, { requests: [], partly: ["web"] }])
      expect(runs({}, other).missing).toContainEqual({ kind: "waits", nodes: ["web"] });
    expect(runs({ requests: [] }, { requests: [] }).missing).toEqual([]);
  });

  it("show a component that only one version has", () => {
    const all = runs({}, { components: { invoices: did(5) }, ends: ["invoices"] });
    expect(all.rows).toContainEqual(expect.objectContaining({ node: "invoices", older: undefined }));
  });

  it("show every component that stopped or lost something, and say so", () => {
    expect(shown(runs({}, {}))).toEqual(["email"]);
    expect(runs({}, {}).trouble).toBe(false);
    for (const some of [{ rejected: 1 }, { blocked: 1 }, { lost: 1 }]) {
      const all = runs({}, (run) => ({ components: { orders: did(1200, run ? {} : some), email: did(1200) } }));
      expect(shown(all)).toEqual(["orders", "email"]);
      expect(all.trouble).toBe(true);
    }
  });

  it("show where messages end and the versions differ most, and how many more there are", () => {
    const ends = ["a", "b", "c", "d", "e", "f"];
    const many = (some: number) => ({
      ends,
      components: Object.fromEntries(ends.map((id) => [id, did(id === "e" ? some : 100)])),
    });
    const all = runs(many(100), many(50));
    expect(shown(all)).toEqual(["a", "b", "c", "e"]);
    expect(all.missing).toContainEqual({ kind: "more", count: 2 });
  });

  it("name the place of the largest backlog only if it's the same in all runs", () => {
    const all = runs({}, (run) => ({ backlog: { dots: 9, node: run ? "queue" : "email" } }));
    expect(row(all, "backlog")).toEqual({
      kind: "backlog",
      older: { most: each(4), at: "queue" },
      newer: { most: each(9) },
    });
  });

  it("count the runs in which an expectation was met, if it could be checked in all", () => {
    const one = [{ id: "e", label: "E", metric: { system: "inSystem" }, op: "==", value: 0 }] as Expectation[];
    const met = (newer: Change) => runs({ expectations: ["pass"] }, newer, one);
    const some = met((run) => ({ expectations: [run ? "pass" : "fail"] }));
    expect(row(some, "expectation")).toMatchObject({ older: RUNS, newer: RUNS - 1 });
    for (const not of ["pending", "unmeasured"] as const)
      expect(met({ expectations: [not] }).missing).toEqual([{ kind: "expectation", label: "E", in: "newer" }]);
  });

  it("are none when the versions didn't get the same messages", () => {
    for (const other of [{ sent: 1199 }, { scale: 2 }, { stream: 2 }]) expect(runs({}, other)).toBeUndefined();
  });
});
