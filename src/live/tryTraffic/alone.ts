import type { DiagramFile, Simulation } from "../../model/types";
import type { Quota } from "../../model/admission";
import { createSimulationRun } from "../../sim/simulation";
import { seedOf } from "../../checks/runSeed";
import { createBooks, type Books, type Counts, type Given } from "./books";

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

interface Played {
  /** What became of them at each component. */
  counts: Map<string, Counts>;
  /** For each component that lost some, which steps made it, and how many of them. */
  by: Map<string, Map<string, number>>;
}
/** With a cache that may remember the one before, and with empty ones. */
export type Alone = readonly Played[];

/** `sent`: each kind of message, and how many of it there are in the simulation. */
export function* playAlone(
  diagram: DiagramFile,
  simulation: Simulation,
  sent: readonly { node: string; messageType?: string; count: number }[],
  quotas: readonly Quota[],
): Generator<void, Alone, void> {
  const all = sent.reduce((sum, s) => sum + s.count, 0);
  const few = Math.min(EACH, ALONE.messages / sent.length);
  const kinds = sent.map((s) => ({ ...s, due: Math.max(few, (ALONE.messages * s.count) / all), dots: 0 }));
  // In turn, each as often as it's due.
  const order = Array.from({ length: ALONE.messages }, () => {
    const next = kinds.reduce((a, b) => ((b.dots + 1) / b.due < (a.dots + 1) / a.due ? b : a));
    next.dots++;
    return next;
  });
  const put = new Set(sent.map((s) => s.node));
  const start = (seed: number) => {
    const run = createSimulationRun(diagram, {
      ...simulation,
      seed,
      durationMs: undefined,
      scale: 1,
      multipliers: { ...simulation.multipliers, traffic: 1 },
      traffic: [],
      timeline: [],
      expectations: [],
    });
    run.setTraceActions(false);
    return createBooks(diagram, simulation, put, run.engine);
  };
  const refillMs = Math.min(REFILL_MS, Math.max(0, ...quotas.map((q) => q.windowMs / Math.max(1, q.amount)))) + 100;
  function* play(books: Books, messages: typeof order, restMs: number, mostMs: number, by: Played["by"]) {
    const given: Given[number][] = [];
    let counts = books.read(given, false);
    let was = books.engine.snapshot();
    for (let ms = 0; given.length < messages.length && ms < mostMs;) {
      const { node, messageType } = messages[given.length];
      books.engine.inject(node, 1, { type: messageType });
      given.push({ node, dots: 1 });
      const from = ms;
      do {
        books.engine.step(10);
        ms += 10;
        if (ms % 1000 === 0) yield;
      } while (ms - from < restMs || (ms - from < ALONE.eachMs && books.underWay() > 0));
      const next = books.read(given, false);
      const now = books.engine.snapshot();
      for (const [id, { gone }] of next) {
        if (gone - (counts.get(id)?.gone ?? 0) <= 1e-6) continue;
        const steps = by.get(id) ?? new Map<string, number>();
        by.set(id, steps);
        for (const step of books.culprits(id, was, now)) steps.set(step, (steps.get(step) ?? 0) + 1);
      }
      counts = next;
      was = now;
    }
    return counts;
  }
  const seed = seedOf(simulation);
  const first = start(seed);
  const by: Played["by"] = new Map();
  const warm = { counts: yield* play(first, order, refillMs, ALONE.ms, by), by };
  if (!first.nodes.some((n) => n.caches)) return [warm];
  // What a cache holds expires when nobody asks for it. So each message also gets a diagram where nobody has yet.
  const cold: Played = { counts: new Map(), by: new Map() };
  for (const [i, message] of order.entries()) {
    for (const [id, counts] of yield* play(start((seed + i + 1) >>> 0), [message], 0, ALONE.eachMs, cold.by)) {
      const sum = cold.counts.get(id);
      if (sum) for (const key of Object.keys(sum) as (keyof Counts)[]) sum[key] += counts[key];
      else cold.counts.set(id, counts);
    }
    yield;
  }
  return [warm, cold];
}
