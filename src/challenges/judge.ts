import type { Evidence, Tally } from "../checks/evidence";
import type { DiagramFile } from "../model/types";
import {
  answersFrom,
  challengeRun,
  copiesOf,
  linesInto,
  problems,
  replicasOf,
  restore,
  SEEDS,
  watched,
  type Restored,
  type RuleProblem,
} from "./rules";
import { t } from "../i18n";
import type { Challenge } from "./types";

// Decides whether a diagram solves a challenge. It plays the challenge's own run three times, with fixed seeds, in the
// worker behind Run simulations; a goal holds when it holds every time. Everything it says follows from the diagram
// alone, never from the computer or the clock, except that a test can fail to finish.

export interface GoalResult {
  id: string;
  held: boolean;
  /** What happened instead. */
  why?: () => string;
  /** The seed of the run in which it happened, to look at in Live. */
  seed?: number;
}

export type Verdict =
  | { kind: "rule"; problem: RuleProblem }
  /** The test couldn't finish: this says nothing about the diagram. */
  | { kind: "unfinished" }
  | { kind: "played"; solved: boolean; goals: GoalResult[]; replicas: number };

/** What the test plays: the restored diagram, with the challenge's run once per seed as its only simulations. */
export const testDiagram = (challenge: Challenge, restored: DiagramFile, seeds: readonly number[] = SEEDS) => ({
  ...restored,
  checks: undefined,
  simulations: seeds.map((seed) => ({ ...challengeRun(challenge, seed, restored), id: `seed-${seed}` })),
});

/** What the test measures besides the run's expectations: one tally per check that needs it, in the goals' order. */
export const talliesFor = (challenge: Challenge, restored: DiagramFile): Tally[] =>
  challenge.goals.flatMap(({ checks }) =>
    checks.flatMap((check): Tally[] => {
      if ("different" in check) return [{ at: [check.different.at] }];
      if (!("without" in check)) return [];
      const { of, at } = check.without;
      return [{ of, at: copiesOf(challenge, at, restored) }];
    }),
  );

/** Reads the runs' measurements as goals. */
export function verdict(
  challenge: Challenge,
  diagram: DiagramFile,
  evidence: Evidence,
  seeds: readonly number[] = SEEDS,
): Verdict {
  const runs = seeds.map((seed) => evidence.expectationSummaries?.find((s) => s.id === `seed-${seed}`));
  if (runs.some((run) => !run?.complete || !run.values || !run.tallies)) return { kind: "unfinished" };
  // Values and tallies come in the order they were asked for: the goals' own (challengeRun, talliesFor).
  let value = 0;
  let tally = 0;
  const goals = new Map<string, GoalResult>(challenge.goals.map(({ id }) => [id, { id, held: true }]));
  for (const { goal, check, expectations } of watched(challenge, diagram)) {
    const [from, until] = [value, (value += expectations.length)];
    const lines = "standIns" in check ? answersFrom(challenge, check.standIns.of, diagram) : [];
    const into = "asked" in check ? linesInto(challenge, check.asked.at, diagram) : [];
    // Nobody answered is nobody timed: that reads as 0 ms, and isn't fast.
    const timed = "expect" in check && "field" in check.expect.metric && /^p\d+$/.test(check.expect.metric.field);
    const counted = "different" in check || "without" in check ? tally++ : -1;
    /** What a run measured instead, or undefined when the check holds in it. */
    const missed = (run: NonNullable<(typeof runs)[number]>): number | undefined => {
      if ("expect" in check) {
        const measured = run.values!.slice(from, until);
        if (timed && measured.some((v) => !v.value)) return 0;
        const failed = measured.filter(({ status }) => status !== "pass");
        // The worst of the copies.
        const all = failed.map((v) => v.value);
        return all.length ? (check.expect.op.startsWith(">") ? Math.min(...all) : Math.max(...all)) : undefined;
      }
      if ("standIns" in check) {
        const count = lines.reduce((sum, id) => sum + (run.standIns?.[id] ?? 0), 0);
        return count > check.standIns.atMost ? count : undefined;
      }
      if ("asked" in check) {
        const count = into.reduce((sum, id) => sum + (run.arrived?.[id] ?? 0), 0);
        return count > check.asked.atMost ? count : undefined;
      }
      const count = run.tallies![counted];
      const holds = "different" in check ? count >= check.different.atLeast : count <= check.without.atMost;
      return holds ? undefined : count;
    };
    // The first check that doesn't hold says why.
    if (!goals.get(goal.id)!.held) continue;
    for (const [n, run] of runs.entries()) {
      const count = missed(run!);
      if (count === undefined) continue;
      goals.set(goal.id, {
        id: goal.id,
        held: false,
        why: () => (timed && !count ? t("challenge.nobodyTimed") : check.why(Math.round(count))),
        seed: seeds[n],
      });
      break;
    }
  }
  const used = replicasOf(diagram);
  if (challenge.replicas !== undefined) goals.set("replicas", { id: "replicas", held: used <= challenge.replicas });
  const results = [...goals.values()];
  return { kind: "played", solved: results.every((g) => g.held), goals: results, replicas: used };
}

export interface Test {
  /** What the test put back first. */
  restored: Restored;
  done: Promise<Verdict>;
  cancel(): void;
}

/** Puts the facts back, looks for shortcuts, then plays the runs. */
export function startTest(challenge: Challenge, diagram: DiagramFile): Test {
  const restored = restore(challenge, diagram);
  const problem = problems(challenge, restored.diagram);
  if (problem) return { restored, done: Promise.resolve({ kind: "rule", problem }), cancel() {} };
  let cancelled = false;
  let halt = () => {};
  const done = import("../checks/evidenceClient").then(async ({ playSimulations }): Promise<Verdict> => {
    if (cancelled) return { kind: "unfinished" };
    const run = playSimulations(testDiagram(challenge, restored.diagram), () => {}, {
      values: true,
      tallies: talliesFor(challenge, restored.diagram),
    });
    halt = run.cancel;
    return verdict(challenge, restored.diagram, await run.done);
  });
  return {
    restored,
    done: done.catch((): Verdict => ({ kind: "unfinished" })),
    cancel() {
      cancelled = true;
      halt();
    },
  };
}
