import "../sim/cache/cacheRuntime";
import { DEFAULT_SEED } from "../live/storm";
import type { DiagramFile, Simulation } from "../model/types";
import { WorkBudgetError } from "../sim/engine";
import { arrivalsOf } from "./arrivals";
import { buildContext, type CheckContext } from "./context";
import { startWork } from "./evidence";
import { EVIDENCE_LIMITS } from "./evidenceLimits";
import { helpChanges, withChange } from "./helpChanges";
import { HELP_LIMITS, HELP_RUNS, type HelpChoice, type HelpKind } from "./helpPlan";
import type { OutageOutcome } from "./outagePlan";
import { baseline, playNormal, playOutage, type Normal } from "./outageSweep";

// What would help? (docs/research/what-would-help.md): plays one component's outage again as the diagram is, then with
// one setting changed at a time, each of them twice with other luck. It's What breaks first's own measurement
// (outageSweep.ts): every outage is compared with the same run of the diagram as it is, with nothing down. So what a
// change costs the traffic while nothing is down counts against it too.

export interface HelpOptions {
  node: string;
  /** A saved simulation's id; without one, the diagram's own rates. */
  simulation?: string;
  /** What another run has tried already. */
  done?: readonly HelpKind[];
  /** The runs this worker plays, when two share them: 0 and 1. */
  runs?: readonly number[];
  now?: () => number;
  wallMs?: number;
}

export type HelpStep =
  | { kind: "choice"; choice: HelpChoice }
  /** The outage with nothing changed. */
  | { kind: "before"; run: number; outcome: OutageOutcome }
  /** The same with one change; null: that run got too big to play. */
  | { kind: "after"; run: number; change: HelpKind; outcome: OutageOutcome | null }
  | { kind: "slice" };

/** How it ended. `traffic`: no message reaches the component in this run. */
export type HelpEnd = "complete" | "time" | "tooBig" | "traffic";

/** The first run is the one What breaks first played, so its percentage is the one in the ranking. */
const seedOf = (simulation: Simulation, run: number) => (simulation.seed ?? DEFAULT_SEED) + run;

/** Pure and deterministic, as the sweep is: the clock only decides how far it gets. */
export function* playHelp(diagram: DiagramFile, opts: HelpOptions): Generator<HelpStep, HelpEnd, void> {
  const now = opts.now ?? (() => performance.now());
  const deadline = now() + (opts.wallMs ?? HELP_LIMITS.wallMs);
  const outOfTime = () => now() > deadline;
  const traffic = baseline(diagram, opts.simulation);
  if (!traffic) return "traffic";
  const ctx = buildContext(diagram);
  if (startWork(traffic.simulation, ctx) > EVIDENCE_LIMITS.startWork) return "tooBig";
  const choice = helpChanges(ctx, opts.node, traffic.simulation);
  yield { kind: "choice", choice };
  const done = new Set(opts.done);
  const changes = choice.changes.filter((c) => !done.has(c.kind));
  if (!changes.length) return "complete";
  const ends = arrivalsOf(ctx, traffic.simulation);
  const runs = opts.runs ?? Array.from({ length: HELP_RUNS }, (_, run) => run);
  const known = new Map<number, { plan: typeof traffic; normal: Normal }>();
  const outage = (run: number, from: CheckContext) => {
    const { plan, normal } = known.get(run)!;
    return playOutage(from, ends, plan, normal, { node: opts.node }, outOfTime);
  };
  try {
    for (const run of runs) {
      const plan = { ...traffic, simulation: { ...traffic.simulation, seed: seedOf(traffic.simulation, run) } };
      const normal = yield* playNormal(ctx, ends, plan, [], outOfTime);
      if (!normal) return "time";
      if (!normal.account.visits.has(opts.node)) return "traffic";
      known.set(run, { plan, normal });
      const outcome = yield* outage(run, ctx);
      if (!outcome) return "time";
      yield { kind: "before", run, outcome };
    }
  } catch (error) {
    if (error instanceof WorkBudgetError) return "tooBig";
    throw error;
  }
  // Both runs of a change before the next one, so that when time runs out, what was tried can be told.
  for (const change of changes) {
    const changed = buildContext(withChange(diagram, change));
    for (const run of runs) {
      let outcome: OutageOutcome | null | undefined;
      try {
        outcome = yield* outage(run, changed);
      } catch (error) {
        // Retries can multiply the messages past what fits: that is about this change, not the others.
        if (!(error instanceof WorkBudgetError)) throw error;
        outcome = null;
      }
      if (outcome === undefined) return "time";
      yield { kind: "after", run, change: change.kind, outcome };
    }
  }
  return "complete";
}
