import type { DiagramFile, Simulation } from "../../model/types";
import type { Quota } from "../../model/admission";
import { createSimulationRun } from "../../sim/simulation";
import { createBooks, type Counts, type Given } from "./books";

// The lightest load there is, for Try it in the simulation: one message at a time, each sent when the one before is done.
// What is lost even then isn't the traffic's doing, whatever the reason: a deadline that some answers miss by chance, a
// request that costs more than a whole budget, a breaker that takes normal answers for slow ones.

/** So many messages, unless that takes longer than this, simulated; and how long one may take. */
const ALONE = { messages: 400, ms: 600_000, eachMs: 30_000 };
/** However little one kind is of all there is, so many of it. */
const EACH = 20;
/** Rate limits get time to fill up again between two messages, but not more than this. */
const REFILL_MS = 60_000;

/**
 * Between what shares the true one may be, going by so many of so many: only in one of a hundred cases it's neither (the
 * Wilson interval). Two shares differ when these don't overlap.
 */
export function shareRange(count: number, total: number): { low: number; high: number } {
  if (!(total > 0)) return { low: 0, high: 1 };
  const z = 2.58 ** 2 / total;
  const share = Math.min(1, count / total);
  const middle = share + z / 2;
  const width = Math.sqrt(z * (share * (1 - share) + z / 4));
  return { low: Math.max(0, (middle - width) / (1 + z)), high: Math.min(1, (middle + width) / (1 + z)) };
}

/** What became of them at each component. `sent`: each kind of message, and how many of it there are in the simulation. */
export function* playAlone(
  diagram: DiagramFile,
  simulation: Simulation,
  sent: readonly { node: string; messageType?: string; count: number }[],
  quotas: readonly Quota[],
): Generator<void, ReadonlyMap<string, Counts>, void> {
  const run = createSimulationRun(diagram, {
    ...simulation,
    durationMs: undefined,
    scale: 1,
    multipliers: { ...simulation.multipliers, traffic: 1 },
    traffic: [],
    timeline: [],
    expectations: [],
  });
  run.setTraceActions(false);
  const { engine } = run;
  const books = createBooks(diagram, simulation, new Set(sent.map((s) => s.node)), engine);
  const refillMs = Math.min(REFILL_MS, Math.max(0, ...quotas.map((q) => q.windowMs / Math.max(1, q.amount)))) + 100;
  const all = sent.reduce((sum, s) => sum + s.count, 0);
  const few = Math.min(EACH, ALONE.messages / sent.length);
  const kinds = sent.map((s) => ({ ...s, due: Math.max(few, (ALONE.messages * s.count) / all), dots: 0 }));
  const given: Given[number][] = [];
  for (let ms = 0; given.length < ALONE.messages && ms < ALONE.ms;) {
    // In turn, each as often as it's due.
    const next = kinds.reduce((a, b) => ((b.dots + 1) / b.due < (a.dots + 1) / a.due ? b : a));
    next.dots++;
    engine.inject(next.node, 1, { type: next.messageType });
    given.push({ node: next.node, dots: 1 });
    const from = ms;
    do {
      engine.step(10);
      ms += 10;
      if (ms % 1000 === 0) yield;
    } while (ms - from < refillMs || (ms - from < ALONE.eachMs && books.underWay() > 0));
  }
  return books.read(given, false);
}
