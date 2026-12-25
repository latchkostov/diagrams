import type { Evidence } from "../checks/evidence";
import type { DiagramFile } from "../model/types";
import { challengeRun, problems, replicasOf, restore, SEEDS, type Restored, type RuleProblem } from "./rules";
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
  simulations: seeds.map((seed) => ({ ...challengeRun(challenge, seed), id: `seed-${seed}` })),
});

/** Reads the runs' measurements as goals. */
export function verdict(
  challenge: Challenge,
  diagram: DiagramFile,
  evidence: Evidence,
  seeds: readonly number[] = SEEDS,
): Verdict {
  const runs = seeds.map((seed) => evidence.expectationSummaries?.find((s) => s.id === `seed-${seed}`));
  if (runs.some((run) => !run?.complete || !run.values)) return { kind: "unfinished" };
  let next = 0;
  const goals = challenge.goals.map((goal): GoalResult => {
    // The run's expectations are the goals' checks, in order (challengeRun).
    const first = next;
    next += goal.checks.length;
    for (const [i, check] of goal.checks.entries())
      for (const [n, run] of runs.entries()) {
        const { status, value } = run!.values![first + i];
        if (status !== "pass")
          return { id: goal.id, held: false, why: () => check.why(Math.round(value)), seed: seeds[n] };
      }
    return { id: goal.id, held: true };
  });
  const used = replicasOf(diagram);
  if (challenge.replicas !== undefined) goals.push({ id: "replicas", held: used <= challenge.replicas });
  return { kind: "played", solved: goals.every((g) => g.held), goals, replicas: used };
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
    const run = playSimulations(testDiagram(challenge, restored.diagram), () => {}, { values: true });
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
