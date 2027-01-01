import type { SimulationRun } from "../sim/types";
import type { CheckContext } from "./context";
import { SAMPLE_MS, type Account } from "./outageDamage";
import { OUTAGE_MS, type OutageMoments, type OutageOutcome, type OutagePlan } from "./outagePlan";
import { troubleOver, type Trouble } from "./outageTrouble";

// When things happen in one outage, for the drill sheet (docs/research/drill-sheet.md): read while the sweep plays the run
// with nothing down and the one with the outage. Both have the same luck, so each reading is compared with the same moment
// of the other run. What breaks first? itself needs only the totals, and doesn't ask for this.

/** More waits than normally when it's over this many, and over a tenth more: what the sweep calls piling up. */
const FEW = 3;
const MORE = 0.1;
/** What a queue normally holds within this many readings of a moment is usual then: a second. */
const AROUND = 1000 / SAMPLE_MS;
/** With fewer answers than this, the slowest 5 in 100 aren't even one of them. */
const ENOUGH = 20;

interface Readings {
  /** By component, by reading. */
  waiting: Map<string, number[]>;
  /** By source, by reading: its answers since the last fault. */
  answers: Map<string, { samples: number; p95: number }[]>;
  scale: number;
}

/** Keeps a run's readings: call the result every SAMPLE_MS. */
export function recordMoments(ctx: CheckContext) {
  const ids = [...ctx.nodes.keys()];
  const sources = ids.filter((id) => ctx.role(id) === "source");
  const kept: Readings[] = [];
  return {
    /** The run with nothing down first, then the outage. */
    record(run: SimulationRun) {
      const readings: Readings = {
        waiting: new Map(ids.map((id) => [id, []])),
        answers: new Map(sources.map((id) => [id, []])),
        scale: run.state().scale ?? 1,
      };
      kept.push(readings);
      return () => {
        for (const [id, waiting] of readings.waiting)
          waiting.push(run.engine.measure({ node: id, field: "backlog" }) ?? 0);
        const { nodes } = run.engine.snapshot();
        for (const [id, answers] of readings.answers) {
          const { samples = 0, p95 = 0 } = nodes[id]?.latency ?? {};
          answers.push({ samples, p95 });
        }
      };
    },
    moments(
      plan: Pick<OutagePlan, "simulation" | "startMs">,
      outcome: OutageOutcome,
      trouble: Trouble,
      totals: Account["totals"],
    ): OutageMoments {
      const [usual, now] = kept;
      const { startMs } = plan;
      const real = (dots: number) => Math.round(dots * now.scale);
      const { queues, clearMs } = queuesOf(usual, now, startMs, real);
      const callers = new Set(outcome.callers);
      const noticed = [...trouble.by].map(([node, { firstMs }]) => ({ node, fromMs: firstMs - startMs }));
      const ends = [outcome.recoveredMs, troubleOver(trouble, startMs, plan.simulation.durationMs!), clearMs];
      const all = (field: "lost" | "deadLettered" | "rejected") =>
        real([...totals.values()].reduce((sum, of) => sum + of[field], 0));
      const answers = answersOf(now, startMs);
      return {
        // At the same moment, those next to it first.
        noticed: noticed.sort(
          (a, b) => a.fromMs - b.fromMs || Number(callers.has(b.node)) - Number(callers.has(a.node)),
        ),
        normalMs: ends.reduce((last, ms) => (last === null || ms === null ? null : Math.max(last, ms)), 0),
        usual: { lost: all("lost"), deadLettered: all("deadLettered"), refused: all("rejected") },
        queues,
        ...(answers && { answers }),
        scale: now.scale,
      };
    },
  };
}

function queuesOf(
  usual: Readings,
  now: Readings,
  startMs: number,
  real: (dots: number) => number,
): { queues: OutageMoments["queues"]; clearMs: number | null } {
  const first = startMs / SAMPLE_MS;
  /** From the start of the outage to a reading. */
  const since = (reading: number) => (reading + 1) * SAMPLE_MS - startMs;
  const more = (waits: number, normally: number) => waits - normally > Math.max(FEW, MORE * normally);
  /** Of all of them, also those that never hold more than they do at their fullest on a normal day. */
  let lastClear: number | null = 0;
  const queues = [...now.waiting].flatMap(([id, all]) => {
    const then = usual.waiting.get(id)!.slice(first);
    const waits = all.slice(first);
    let last = waits.length - 1;
    while (last >= 0 && !more(waits[last], Math.max(...then.slice(Math.max(0, last - AROUND), last + AROUND + 1))))
      last--;
    // The reading after the last one that still had more.
    const clearMs = last === waits.length - 1 ? null : Math.max(0, since(first + last + 1) - OUTAGE_MS);
    lastClear = lastClear === null || clearMs === null ? null : Math.max(lastClear, clearMs);
    const most = Math.max(...waits);
    const normally = Math.max(...then);
    if (!more(most, normally)) return [];
    return [
      {
        node: id,
        usual: real(normally),
        most: real(most),
        mostMs: since(first + waits.indexOf(most)),
        clearMs,
      },
    ];
  });
  return { queues: queues.sort((a, b) => b.most - b.usual - (a.most - a.usual)), clearMs: lastClear };
}

/**
 * A run starts counting answers again at each fault: so those before the outage, and those in it. The reading at a fault
 * is from after it, so it's the one before that.
 */
function answersOf({ answers }: Readings, startMs: number): OutageMoments["answers"] {
  const at = (ms: number) => ms / SAMPLE_MS - 2;
  const told = [...answers].flatMap(([node, all]) => {
    const before = all[at(startMs)];
    const during = all[at(startMs + OUTAGE_MS)];
    return before?.samples >= ENOUGH && during?.samples >= ENOUGH
      ? [{ node, before: before.p95, during: during.p95 }]
      : [];
  });
  return told.sort((a, b) => b.during - a.during)[0];
}
