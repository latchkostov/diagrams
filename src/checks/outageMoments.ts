import type { SimulationRun } from "../sim/types";
import type { CheckContext } from "./context";
import { SAMPLE_MS, SOME } from "./outageDamage";
import { OUTAGE_MS, type OutageMoments, type OutageOutcome } from "./outagePlan";

// When things happen in one outage, for the drill sheet (docs/research/drill-sheet.md): read while the sweep plays the run
// with nothing down and the one with the outage. Both have the same luck, so each reading is compared with the same moment
// of the other run. What breaks first? itself needs only the totals, and doesn't ask for this.

/** More waits than normally when it's over this many, and over a tenth more: what the sweep calls piling up. */
const FEW = 3;
const MORE = 0.1;

interface Readings {
  /** By component, each a running total by reading: how many of its own calls went wrong, and what it dropped. */
  calls: Map<string, number[]>;
  dropped: Map<string, number[]>;
  waiting: Map<string, number[]>;
  run: SimulationRun;
}

/** Keeps a run's readings: call the result every SAMPLE_MS. */
export function recordMoments(ctx: CheckContext) {
  const ids = [...ctx.nodes.keys()];
  const lists = () => new Map(ids.map((id) => [id, [] as number[]]));
  const kept: Readings[] = [];
  return {
    /** The run with nothing down first, then the outage. */
    record(run: SimulationRun) {
      const readings: Readings = { calls: lists(), dropped: lists(), waiting: lists(), run };
      kept.push(readings);
      const count = (node: string, field: "dropped" | "timedOut" | "shortCircuited" | "backlog") =>
        run.engine.measure({ node, field }) ?? 0;
      return () => {
        for (const id of ids) {
          readings.dropped.get(id)!.push(count(id, "dropped"));
          readings.calls
            .get(id)!
            .push(count(id, "timedOut") + count(id, "shortCircuited") + run.engine.fallbackCalls(id));
          readings.waiting.get(id)!.push(count(id, "backlog"));
        }
      };
    },
    moments: (outcome: OutageOutcome, startMs: number): OutageMoments | undefined =>
      kept.length === 2 ? momentsOf(ctx, kept[0], kept[1], outcome, startMs) : undefined,
  };
}

function momentsOf(
  ctx: CheckContext,
  usual: Readings,
  now: Readings,
  { node, boundary, connection, callers }: OutageOutcome,
  startMs: number,
): OutageMoments {
  const first = startMs / SAMPLE_MS;
  /** From the start of the outage to the reading that first shows it. */
  const since = (reading: number) => (reading + 1) * SAMPLE_MS - startMs;
  const scale = now.run.state().scale ?? 1;
  const real = (dots: number) => Math.round(dots * scale);
  const down = new Set(boundary?.down ?? (connection ? [connection.to] : [node]));

  const hit = new Set(callers);
  const isDown = new Set(connection ? [] : down);
  const noticed = [...ctx.nodes.keys()].flatMap((id) => {
    if (isDown.has(id)) return [];
    // As the outage's own list of callers: what the component drops is the loss of every caller on that list.
    const called = hit.has(id) ? ctx.routes(id).filter((e) => (connection ? e.id === node : down.has(e.to))) : [];
    const more = (of: "calls" | "dropped", node: string, i: number) =>
      now[of].get(node)![i] - usual[of].get(node)![i] > SOME;
    // What can't cross a cut counts as dropped where it was going, which knows nothing of it.
    const loses = connection?.to !== id;
    const at = now.calls
      .get(id)!
      .findIndex(
        (_, i) =>
          i >= first &&
          (more("calls", id, i) ||
            (loses && more("dropped", id, i)) ||
            called.some(({ to }) => more("dropped", to, i))),
      );
    return at < 0 ? [] : [{ node: id, fromMs: since(at) }];
  });

  const queues = [...ctx.nodes.keys()].flatMap((id) => {
    const then = usual.waiting.get(id)!.slice(first);
    const waits = now.waiting.get(id)!.slice(first);
    const most = Math.max(...waits);
    const normally = Math.max(...then);
    if (most - normally <= Math.max(FEW, MORE * normally)) return [];
    const over = (i: number) => waits[i] - then[i] > Math.max(FEW, MORE * then[i]);
    let last = waits.length - 1;
    while (last > 0 && !over(last)) last--;
    return [
      {
        node: id,
        usual: real(normally),
        most: real(most),
        mostMs: since(first + waits.indexOf(most)),
        // The reading after the last one that still had more.
        clearMs: last === waits.length - 1 ? null : Math.max(0, since(first + last + 1) - OUTAGE_MS),
      },
    ];
  });

  const answers = now.run.state().drills?.find((w) => w.p95Before !== undefined && w.p95During !== undefined);
  return {
    // At the same moment, those next to it first.
    noticed: noticed.sort((a, b) => a.fromMs - b.fromMs || Number(hit.has(b.node)) - Number(hit.has(a.node))),
    queues: queues.sort((a, b) => b.most - b.usual - (a.most - a.usual)),
    ...(answers && { answers: { before: answers.p95Before!, during: answers.p95During! } }),
    scale,
  };
}
