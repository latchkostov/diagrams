import "../sim/cache/cacheRuntime";
import type { DiagramFile } from "../model/types";
import { WorkBudgetError } from "../sim/engine";
import { resolveScale } from "../sim/units";
import { arrivalsOf } from "./arrivals";
import { buildContext, type CheckContext } from "./context";
import type { Account } from "./outageDamage";
import { startWork } from "./evidence";
import { EVIDENCE_LIMITS } from "./evidenceLimits";
import { helpChanges } from "./helpChanges";
import {
  ENOUGH,
  HELP_LIMITS,
  ruledOut,
  runsFor,
  withChange,
  type HelpChoice,
  type HelpKind,
  type HelpPair,
  type HelpTrouble,
} from "./helpPlan";
import { runSeed } from "./runSeed";
import { watchedMs, type Down, type OutageMeasure } from "./outagePlan";
import { baseline, playNormal, playOutage, type Normal } from "./outageSweep";

// What would help? (docs/research/what-would-help.md): plays one component's outage again as the diagram is, then with
// one setting changed at a time, each of them twice with other luck. It's What breaks first's own measurement
// (outageSweep.ts): every outage is compared with the same run of the diagram as it is, with nothing down. So what a
// change costs the traffic while nothing is down counts against it too.
// A slowdown of the component, or a cut of one connection, goes the same way, with more runs and a stricter rule. Those
// runs are only played as long as they can still show a clear difference: most changes are ruled out by the first.

export interface HelpOptions {
  /** The component; for a cut, the connection. */
  node: string;
  trouble?: HelpTrouble;
  /** A saved simulation's id; without one, the diagram's own rates. */
  simulation?: string;
  /** What another run has tried already. */
  done?: readonly HelpKind[];
  /** The runs this worker plays, when two share them. */
  runs?: readonly number[];
  now?: () => number;
  wallMs?: number;
}

export type HelpStep =
  /** What there is to try, and for how long each run goes on after the component is back. */
  | { kind: "choice"; choice: HelpChoice; watchedMs: number }
  /** The outage with nothing changed. */
  | { kind: "before"; run: number; outcome: OutageMeasure }
  /** The same with one change; null: that run got too big to play. */
  | { kind: "after"; run: number; change: HelpKind; outcome: OutageMeasure | null }
  | { kind: "slice" };

/** How it ended. `traffic`: no message reaches the component in this run. */
export type HelpEnd = "complete" | "time" | "tooBig" | "traffic";

/** How many messages were at the component, or on the connection, while it was in trouble. */
function there({ visits, ways }: Account, { node, connection }: Down): number {
  const met = (connection ? ways : visits).get(node)?.met;
  // 2: it had been there before.
  return met ? met.reduce((count, how) => count + Number(how === 1 || how === 3), 0) : 0;
}

/** Pure and deterministic, as the sweep is: the clock only decides how far it gets. */
export function* playHelp(diagram: DiagramFile, opts: HelpOptions): Generator<HelpStep, HelpEnd, void> {
  const now = opts.now ?? (() => performance.now());
  const deadline = now() + (opts.wallMs ?? HELP_LIMITS.wallMs);
  const outOfTime = () => now() > deadline;
  const traffic = baseline(diagram, opts.simulation);
  if (!traffic) return "traffic";
  const ctx = buildContext(diagram);
  if (startWork(traffic.simulation, ctx) > EVIDENCE_LIMITS.startWork) return "tooBig";
  const { node, trouble = "down" } = opts;
  const way = trouble === "cut" ? ctx.topology.edges.find((e) => e.id === node) : undefined;
  if (trouble === "cut" && !way) return "traffic";
  const down: Down = way
    ? { node, connection: { from: way.from, to: way.to } }
    : { node, ...(trouble === "slow" && { slow: true }) };
  const choice = helpChanges(ctx, way?.to ?? node, traffic.simulation, trouble, way?.id);
  yield { kind: "choice", choice, watchedMs: watchedMs(traffic) };
  const done = new Set(opts.done);
  const changes = choice.changes.filter((c) => !done.has(c.kind));
  if (!changes.length) return "complete";
  const ends = arrivalsOf(ctx, traffic.simulation);
  const runs = opts.runs ?? Array.from({ length: runsFor(trouble) }, (_, run) => run);
  const known = new Map<number, { plan: typeof traffic; normal: Normal; before?: OutageMeasure }>();
  const outage = (run: number, from: CheckContext) => {
    const { plan, normal } = known.get(run)!;
    return playOutage(from, ends, plan, normal, down, outOfTime);
  };
  /** Plays a run with nothing changed, unless it has: with nothing down, then with the trouble. */
  function* know(run: number): Generator<HelpStep, Exclude<HelpEnd, "complete"> | undefined, void> {
    if (known.has(run)) return;
    try {
      // The first run is the one What breaks first played, so its percentage is the one in the ranking.
      const scale = resolveScale(traffic!.simulation.scale);
      // Every second run of a sampled slowdown or cut has dots twice as big: what only their size decides then shows as
      // runs that disagree.
      const bigger = trouble !== "down" && scale > 1 && run % 2 === 1;
      const simulation = { ...traffic!.simulation, seed: runSeed(traffic!.simulation, run) };
      const plan = { ...traffic!, simulation: bigger ? { ...simulation, scale: 2 * scale } : simulation };
      const normal = yield* playNormal(ctx, ends, plan, way ? [way] : [], outOfTime);
      if (!normal) return "time";
      const count = there(normal.account, down);
      if (trouble === "down" ? !normal.account.visits.has(node) : count < ENOUGH) return "traffic";
      const of: { plan: typeof plan; normal: Normal; before?: OutageMeasure } = { plan, normal };
      known.set(run, of);
      const played = yield* outage(run, ctx);
      if (!played) return "time";
      of.before = trouble === "down" ? played.measure : { ...played.measure, there: count };
      yield { kind: "before", run, outcome: of.before };
    } catch (error) {
      if (error instanceof WorkBudgetError) return "tooBig";
      throw error;
    }
  }
  if (trouble === "down")
    for (const run of runs) {
      const end = yield* know(run);
      if (end) return end;
    }
  // Both runs of a change before the next one, so that when time runs out, what was tried can be told.
  for (const change of changes) {
    const changed = buildContext(withChange(diagram, change));
    const pairs: HelpPair[] = [];
    for (const run of runs) {
      const end = yield* know(run);
      if (end) return end;
      let outcome: OutageMeasure | null | undefined;
      try {
        outcome = (yield* outage(run, changed))?.measure;
      } catch (error) {
        // Retries can multiply the messages past what fits: that is about this change, not the others.
        if (!(error instanceof WorkBudgetError)) throw error;
        outcome = null;
      }
      if (outcome === undefined) return "time";
      yield { kind: "after", run, change: change.kind, outcome };
      if (!outcome) break;
      pairs.push({ before: known.get(run)!.before!, after: outcome });
      if (ruledOut(pairs)) break;
    }
  }
  return "complete";
}
