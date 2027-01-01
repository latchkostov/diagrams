import type { DiagramFile, Simulation } from "../../model/types";
import { WorkBudgetError } from "../../sim/engine";
import { nextRun, TRY_LIMITS, TRY_RUNS, type Next, type Reading, type TryPlan, type Unsure } from "./plan";
import { breaksThings, planTry, playLevel, simulationAt } from "./play";

// The search of Try it in the simulation (docs/research/how-much-can-it-take.md): plays one level after another until
// there's an answer. What to play next is decided in ./plan.ts, from the readings alone, so only how far it gets depends
// on the machine, never what a run finds.

export type TryStep =
  | { kind: "plan"; plan: TryPlan }
  | { kind: "playing"; next: Next }
  /** What a run found. Without a simulation, it wasn't played: its reading says why. */
  | { kind: "played"; next: Next; reading: Reading; simulation?: Simulation }
  | { kind: "slice" };

/** How it ended: with every run it needed, out of time, or with nothing to play. */
export type TryEnd = "complete" | "time" | "traffic";

export interface TryOptions {
  /** The simulation is the diagram's own rates: played as steady traffic. */
  own: boolean;
  now?: () => number;
  wallMs?: number;
}

const unplayed = (unsure: Unsure, { scale = 1 }: Simulation): Reading => ({
  signs: [],
  missed: [],
  unsure,
  scale,
  playedMs: 0,
});

export function* searchTraffic(
  diagram: DiagramFile,
  simulation: Simulation,
  { own, now = () => performance.now(), wallMs = TRY_LIMITS.wallMs }: TryOptions,
): Generator<TryStep, TryEnd, void> {
  const deadline = now() + wallMs;
  const outOfTime = () => now() > deadline;
  const plan = planTry(diagram, simulation, own);
  if (!plan) return "traffic";
  yield { kind: "plan", plan };
  const played = new Map<number, (Reading | undefined)[]>();
  for (let next; (next = nextRun(plan, played));) {
    if (outOfTime()) return "time";
    yield { kind: "playing", next };
    const sim = simulationAt(diagram, plan, next.level, next.run);
    let reading: Reading | undefined = unplayed({ why: "outage" }, sim);
    if (plan.judged.length || !breaksThings(simulation))
      try {
        const steps = playLevel(diagram, plan, sim, outOfTime);
        let step = steps.next();
        for (; !step.done; step = steps.next()) yield { kind: "slice" };
        reading = step.value;
        if (!reading) return "time";
      } catch (error) {
        if (!(error instanceof WorkBudgetError)) throw error;
        // It was cut short, so it says nothing, also not about what it had found by then.
        reading = unplayed({ why: "tooBig" }, sim);
      }
    const runs = played.get(next.level) ?? Array.from({ length: TRY_RUNS }, () => undefined);
    played.set(
      next.level,
      runs.map((r, i) => (i === next.run ? reading : r)),
    );
    yield { kind: "played", next, reading, ...(reading.playedMs && { simulation: sim }) };
  }
  return "complete";
}
