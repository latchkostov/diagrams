import type { SimulationRun } from "../sim/types";
import type { CheckContext } from "./context";
import { SAMPLE_MS, type Account } from "./outageDamage";
import { OUTAGE_MS, type OutageMoments } from "./outagePlan";
import { keepsWaiting, waitsMore, type Trouble } from "./outageTrouble";

// When things happen in one outage, for the drill sheet (docs/research/drill-sheet.md). What breaks first? itself needs
// only the totals, and doesn't ask for this.

/** With fewer answers than this, the slowest 5 in 100 aren't even one of them. */
const ENOUGH = 20;

/** Keeps how long answers take, which a run doesn't tell afterwards: call the result every SAMPLE_MS. */
export function recordAnswers(ctx: CheckContext) {
  const sources = [...ctx.nodes.keys()].filter((id) => ctx.role(id) === "source");
  /** By source, by reading: its answers since the last fault. */
  let answers = new Map<string, { samples: number; p95: number }[]>();
  return {
    /** Of the run that is played now: the outage's is the last one. */
    record(run: SimulationRun) {
      const all = new Map<string, { samples: number; p95: number }[]>(sources.map((id) => [id, []]));
      answers = all;
      return () => {
        const { nodes } = run.engine.snapshot();
        for (const [id, list] of all) {
          const { samples = 0, p95 = 0 } = nodes[id]?.latency ?? {};
          list.push({ samples, p95 });
        }
      };
    },
    /**
     * A run starts counting answers again at each fault: so those before the outage, and those in it. The reading at a
     * fault is from after it, so it's the one before that.
     */
    slowest(startMs: number): OutageMoments["answers"] {
      const at = (ms: number) => ms / SAMPLE_MS - 2;
      const told = [...answers].flatMap(([node, all]) => {
        const before = all[at(startMs)];
        const during = all[at(startMs + OUTAGE_MS)];
        return before?.samples >= ENOUGH && during?.samples >= ENOUGH
          ? [{ node, before: before.p95, during: during.p95 }]
          : [];
      });
      return told.sort((a, b) => b.during - a.during)[0];
    },
  };
}

/** `callers`: those next to what went down. */
export function noticedBy({ since }: Trouble, startMs: number, callers: readonly string[]): OutageMoments["noticed"] {
  const near = new Set(callers);
  return (
    [...since]
      .map(([node, reading]) => ({ node, fromMs: reading * SAMPLE_MS - startMs }))
      // At the same moment, those next to it first.
      .sort((a, b) => a.fromMs - b.fromMs || Number(near.has(b.node)) - Number(near.has(a.node)))
  );
}

/** Where more waited at its fullest than with nothing down, most first. */
export function queuesOf(
  ctx: CheckContext,
  startMs: number,
  normal: Account,
  now: Account,
  real: (dots: number) => number,
): OutageMoments["queues"] {
  const first = startMs / SAMPLE_MS + 1;
  const queues = [...now.waiting].flatMap(([node, all]) => {
    const before = normal.waiting.get(node)!;
    const waits = all.slice(first);
    const [most, usual] = [Math.max(...waits), Math.max(...before.slice(first))];
    if (!keepsWaiting(ctx, node) || !waitsMore(most, usual)) return [];
    return [
      {
        node,
        usual: real(usual),
        most: real(most),
        mostMs: (waits.indexOf(most) + 1) * SAMPLE_MS,
        left: waitsMore(all.at(-1)!, before.at(-1)!),
      },
    ];
  });
  return queues.sort((a, b) => b.most - b.usual - (a.most - a.usual));
}
