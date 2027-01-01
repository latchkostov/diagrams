import { STEP } from "../sim/timing";
import type { Simulation } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import { createLuck } from "./commonLuck";
import type { CheckContext } from "./context";
import { SAMPLE_MS, type Account } from "./outageDamage";
import { seedOf } from "./runSeed";
import { OUTAGE_MS, outageSimulation, toTenth, type OutageMoments, type OutagePlan } from "./outagePlan";
import { keepsWaiting, waitsMore, type Trouble } from "./outageTrouble";

// When things happen in one outage, for the drill sheet (docs/research/drill-sheet.md). What breaks first? itself needs
// only the totals, and doesn't ask for this.

/** With fewer answers than this, the slowest 5 in 100 aren't even one of them. */
const ENOUGH = 20;

/**
 * How long answers took to the source with the slowest in the outage: all there were before it, and all in it. A run starts
 * counting them again at each fault, in the same step that gets to it, so nobody can read the last ones there. These are
 * runs of their own: one with nothing down until the outage would start, and one in which it doesn't end, until it would.
 * Undefined: none had enough to tell, or the clock ran out.
 */
export function* slowestAnswers(
  ctx: CheckContext,
  plan: Pick<OutagePlan, "simulation" | "startMs">,
  outage: Parameters<typeof outageSimulation>[1],
  outOfTime: () => boolean,
): Generator<{ kind: "slice" }, OutageMoments["answers"], void> {
  const endMs = plan.startMs + OUTAGE_MS;
  const down = outageSimulation(plan, outage);
  const timeline = down.timeline?.filter(({ atMs, action }) => action.do !== "fault" || atMs < endMs);
  const runs: [Simulation, until: number][] = [
    [plan.simulation, plan.startMs],
    [{ ...down, timeline }, endMs],
  ];
  const all = [];
  for (const [simulation, until] of runs) {
    const seed = seedOf(simulation);
    const run = createSimulationRun(ctx.diagram, simulation, { seed, luck: createLuck(seed) });
    for (let at = 0; at < until; at += SAMPLE_MS) {
      if (outOfTime()) return undefined;
      run.step(SAMPLE_MS);
      yield { kind: "slice" };
    }
    all.push(run.engine.snapshot().nodes);
  }
  const [before, during] = all;
  const told = [...ctx.nodes.keys()].flatMap((node) => {
    const [was, is] = [before[node]?.latency, during[node]?.latency];
    return ctx.role(node) === "source" && was && is && was.samples >= ENOUGH && is.samples >= ENOUGH
      ? [{ node, before: was.p95, during: is.p95 }]
      : [];
  });
  return told.sort((a, b) => b.during - a.during)[0];
}

/** `callers`: those next to what went down. */
export function noticedBy(
  { since, last }: Trouble,
  startMs: number,
  callers: readonly string[],
): Pick<OutageMoments, "noticed" | "lastMs"> {
  const near = new Set(callers);
  return {
    noticed: [...since]
      .map(([node, at]) => ({ node, fromMs: toTenth(at - startMs) }))
      // At the same moment, those next to it first.
      .sort((a, b) => a.fromMs - b.fromMs || Number(near.has(b.node)) - Number(near.has(a.node))),
    ...(last !== undefined && { lastMs: toTenth(last - startMs) }),
  };
}

/** Beside a hundred more that wait in one place, five more in another for a moment are nobody's concern. */
const TIMES = 10;

/**
 * Where more waited at its fullest than with nothing down, most first. Not where that was under a tenth of the most,
 * unless more still wait there at the end.
 */
export function queuesOf(
  ctx: CheckContext,
  startMs: number,
  normal: Account,
  now: Account,
  real: (dots: number) => number,
): OutageMoments["queues"] {
  const first = startMs / STEP + 1;
  const fullest = (all: Readonly<Float64Array>) => all.slice(first).reduce((a, b) => Math.max(a, b), 0);
  const queues = [...now.waiting].flatMap(([node, all]) => {
    const before = normal.waiting.get(node)!;
    const [most, usual] = [fullest(all), fullest(before)];
    if (!keepsWaiting(ctx, node) || !waitsMore(most, usual)) return [];
    return [
      {
        node,
        usual: real(usual),
        most: real(most),
        more: most - usual,
        mostMs: toTenth((all.indexOf(most, first) - first + 1) * STEP),
        left: waitsMore(all.at(-1)!, before.at(-1)!),
      },
    ];
  });
  const longest = Math.max(...queues.map(({ more }) => more));
  return queues
    .filter(({ more, left }) => left || more * TIMES >= longest)
    .sort((a, b) => b.more - a.more)
    .map(({ more: _, ...queue }) => queue);
}
