import { STEP } from "../sim/timing";
import type { SimulationRun } from "../sim/types";
import type { CheckContext } from "./context";
import type { Account } from "./outageDamage";
import { OUTAGE_MS, toTenth, type OutageMoments } from "./outagePlan";
import { keepsWaiting, waitsMore, type Trouble } from "./outageTrouble";

// When things happen in one outage, for the drill sheet (docs/research/drill-sheet.md). What breaks first? itself needs
// only the totals, and doesn't ask for this.

/** With fewer answers than this, the slowest 5 in 100 aren't even one of them. */
const ENOUGH = 20;

/**
 * Keeps how long answers take, which a run doesn't tell afterwards: call the result after every STEP. A run starts
 * counting them again at each fault, in the step that gets to it. So the last step before it has all there are: those
 * before the outage, and those in it.
 */
export function recordAnswers(ctx: CheckContext, startMs: number) {
  const sources = [...ctx.nodes.keys()].filter((id) => ctx.role(id) === "source");
  const times = [startMs - STEP, startMs + OUTAGE_MS - STEP];
  type Answers = Record<string, { samples: number; p95: number } | undefined>;
  let kept: Answers[] = [];
  return {
    /** Of the run that is played now: the outage's is the last one. */
    record(run: SimulationRun) {
      kept = [];
      return (at: number) => {
        if (!times.includes(at)) return;
        const { nodes } = run.engine.snapshot();
        kept.push(Object.fromEntries(sources.map((id) => [id, nodes[id]?.latency])));
      };
    },
    slowest(): OutageMoments["answers"] {
      const [before, during] = kept;
      const told = sources.flatMap((node) => {
        const [was, is] = [before[node], during[node]];
        return was && is && was.samples >= ENOUGH && is.samples >= ENOUGH
          ? [{ node, before: was.p95, during: is.p95 }]
          : [];
      });
      return told.sort((a, b) => b.during - a.during)[0];
    },
  };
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

/** Where more waited at its fullest than with nothing down, most first. */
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
        mostMs: toTenth((all.indexOf(most, first) - first + 1) * STEP),
        left: waitsMore(all.at(-1)!, before.at(-1)!),
      },
    ];
  });
  return queues.sort((a, b) => b.most - b.usual - (a.most - a.usual));
}
