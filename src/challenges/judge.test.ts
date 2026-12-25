import { expect, it } from "vitest";
import type { Evidence } from "../checks/evidence";
import { challenges } from "./catalog";
import { verdict } from "./judge";
import { challengeStart } from "./rules";

const [sale] = challenges;
type Value = { status: "pass" | "fail" | "inconclusive"; value: number };
const evidence = (runs: (Value | null)[]) =>
  ({
    expectationSummaries: runs.map((value, i) => ({
      id: `seed-${i + 1}`,
      complete: !!value,
      ...(value ? { values: [value] } : {}),
    })),
  }) as unknown as Evidence;
const ok: Value = { status: "pass", value: 700 };

it("holds a goal only when it held in every run, and says what happened in the one it didn't", () => {
  const start = challengeStart(sale);
  expect(verdict(sale, start, evidence([ok, ok, ok]))).toMatchObject({ solved: true, replicas: 3 });
  const failed = verdict(sale, start, evidence([ok, { status: "fail", value: 640.4 }, ok]));
  if (failed.kind !== "played") throw new Error(failed.kind);
  expect(failed.solved).toBe(false);
  expect(failed.goals[0]).toMatchObject({ id: "packed", held: false, seed: 2 });
  expect(failed.goals[0].why!()).toContain("640 orders");
});

it("never calls a run that didn't finish a failure", () => {
  expect(verdict(sale, challengeStart(sale), evidence([ok, null, ok]))).toEqual({ kind: "unfinished" });
  expect(verdict(sale, challengeStart(sale), { ...evidence([]) })).toEqual({ kind: "unfinished" });
});

it("fails the budget by itself", () => {
  const big = challengeStart(sale);
  big.nodes.find((n) => n.id === "packers")!.props!.replicas = 30;
  const result = verdict(sale, big, evidence([ok, ok, ok]));
  expect(result).toMatchObject({ solved: false, goals: [{ held: true }, { id: "replicas", held: false }] });
});
