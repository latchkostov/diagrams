import type { Node, Work } from "./engine/model";
import { latencyMetrics } from "./latency";
import { unitsOf } from "./units";

// How long each version of a component takes, for a deployment that is rolled back when the new one is too slow
// (docs/research/more-rollouts.md). A request counts from when an instance takes it until it is done with it, its own
// calls included; the queue in front is both versions'. Kept only for a deployment with that limit.

/** Requests by how long they took, in ms: dots. */
type Times = Record<number, number>;
interface Slice {
  /** On the rollout's clock. */
  from: number;
  times: [Times, Times];
}
export interface Pace {
  slices: Slice[];
  /** The component's own p95 before the deployment, for a version that stopped before it could be measured. */
  before?: number;
  /** Both versions had enough requests to compare at least once. */
  judged?: true;
}
/** A new version's p95 and the old one's, in ms. */
export interface Slower {
  fresh: number;
  old: number;
}

/** Fewer requests than this have no 95th percentile worth the name. */
const ENOUGH = 20;
/** Half of the watch time is over the limit only with this many requests in it. */
const SOME = 5;
/** Two ticks of the simulation: less can't be measured. */
const FLOOR_MS = 20;
const SLICES = 10;
const EPS = 1e-6;
/** What the new version has in hand on `node`, by when it began on the rollout's clock. */
interface Held {
  from: number;
  dots: number;
}
const windowOf = (watchMs: number) => Math.max(watchMs, 1000);

export function createPace(node: Node, before: Node["responseLatency"]): Pace {
  const seen = (before ?? node.responseLatency) && latencyMetrics((before ?? node.responseLatency)!);
  return {
    slices: [{ from: 0, times: [{}, {}] }],
    ...(seen && seen.samples >= ENOUGH && { before: seen.p95 }),
  };
}

export function timed(pace: Pace, side: 0 | 1, ms: number, dots: number): void {
  const times = pace.slices.at(-1)!.times[side];
  // Whole ticks, and three digits of a long one: few different numbers, whatever the traffic.
  const key = ms < 1000 ? Math.round(ms) : Number(ms.toPrecision(3));
  times[key] = (times[key] ?? 0) + dots;
}

/** Slices of the watch time, counted from `at`: when the new version first took requests. */
export const beginWatch = (pace: Pace, at: number) => void pace.slices.push({ from: at, times: [{}, {}] });

/** Starts the next slice when this one is over, and drops what is too old to matter. Whether one was over. */
export function slice(pace: Pace, clock: number, watchMs: number): boolean {
  const length = windowOf(watchMs) / SLICES;
  let over = false;
  while (clock >= pace.slices.at(-1)!.from + length - EPS) {
    over = true;
    pace.slices.push({ from: pace.slices.at(-1)!.from + length, times: [{}, {}] });
  }
  if (!over) return false;
  // The old version may have stopped long ago: what it last took stays, as far back as it needs.
  const since = clock - windowOf(watchMs) - EPS;
  let old = 0;
  pace.slices = pace.slices
    .reverse()
    .filter((s) => {
      const n = count(s.times[0]);
      const kept = s.from >= since || (n > 0 && old < ENOUGH);
      old += n;
      return kept;
    })
    .reverse();
  return true;
}

const count = (times: Times) => Object.values(times).reduce((sum, n) => sum + n, 0);

/** The 95th percentile by nearest rank, and how many requests it is of. */
export function percentile(all: readonly Times[]): { n: number; p95: number } {
  const total: Times = {};
  let n = 0;
  let whole = true;
  for (const times of all)
    for (const [ms, dots] of Object.entries(times)) {
      total[+ms] = (total[+ms] ?? 0) + dots;
      n += dots;
      whole &&= Number.isInteger(dots);
    }
  // Parts of dots rank by their weight, as the component's own response times do (./latency.ts).
  let rank = whole ? Math.ceil(n * 0.95 - EPS) : n * 0.95;
  const sorted = Object.keys(total)
    .map(Number)
    .sort((a, b) => a - b);
  for (const ms of sorted) if ((rank -= total[ms]) <= EPS) return { n, p95: ms };
  return { n, p95: 0 };
}

/**
 * Whether the new version is slower than `limit` times the old one: over the whole watch time, and in both halves of it,
 * so that neither a slow start nor a short hiccup counts. `held`: what it has in hand, by when that began. A request that
 * takes longer than the limit already is slow, however it ends.
 */
export function tooSlow(
  pace: Pace,
  clock: number,
  watchMs: number,
  limit: number,
  held: readonly Held[],
): Slower | undefined {
  const since = clock - windowOf(watchMs) - EPS;
  const middle = clock - windowOf(watchMs) / 2 - EPS;
  const recent = pace.slices.filter((s) => s.from >= since);
  const sides = (slices: readonly Slice[], side: 0 | 1) => slices.map((s) => s.times[side]);
  const beside = percentile(sides(recent, 0));
  // Beside each other when both run; otherwise what the old one last took, or the component before all this.
  const before = beside.n >= ENOUGH ? beside : percentile(sides(pace.slices, 0));
  const old = before.n >= ENOUGH ? before.p95 : pace.before;
  if (old === undefined) return;
  const bar = Math.max(old * limit, old + FLOOR_MS);
  const late = (until: number): Times => {
    const times: Times = {};
    for (const { from, dots } of held)
      if (clock - from > bar && from < until) times[clock - from] = (times[clock - from] ?? 0) + dots;
    return times;
  };
  const half = (first: boolean) =>
    percentile([
      ...sides(
        recent.filter((s) => s.from < middle === first),
        1,
      ),
      late(first ? middle : clock),
    ]);
  const all = percentile([...sides(recent, 1), late(clock)]);
  if (all.n < ENOUGH) return;
  pace.judged = true;
  const [first, second] = [half(true), half(false)];
  if (all.p95 <= bar || second.n < SOME || second.p95 <= bar || (first.n >= SOME && first.p95 <= bar)) return;
  return { fresh: all.p95, old };
}

export function inHand(node: Node, version: Work["version"], scale: number): Held[] {
  const held = new Set(node.working);
  for (const call of node.calls.values()) held.add(call.work);
  return [...held].flatMap((work) =>
    work.version === version && work.versionAt !== undefined
      ? [{ from: work.versionAt, dots: unitsOf(work.message, scale) }]
      : [],
  );
}
