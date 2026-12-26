import type { TrafficShape } from "../model/types";
import { trafficWindow } from "../sim/simulation";

// A simulation's traffic over time as straight pieces, and as the options of k6's arrival-rate executors. Both start
// requests on a clock, however slow the answers are, which is what the simulation does too. Pure.

/** A straight piece of a curve: from `r0` to `r1` requests a second. Pieces of one load follow each other. */
export interface Piece {
  from: number;
  to: number;
  r0: number;
  r1: number;
}
export type Load =
  { kind: "curve"; pieces: Piece[] } | { kind: "burst"; atMs: number; spreadMs: number; count: number };

/** k6 has no "all at once": the shortest time a burst is spread over. */
export const MIN_BURST_MS = 100;
/** The constant executor's shortest duration. */
const MIN_CONSTANT_MS = 1000;

const positive = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, n) : 0);

/** `shape` with every rate times `factor`, until `endMs`, or undefined when it's nothing. It can be less than a request. */
export function loadOf(shape: TrafficShape, factor: number, endMs: number): Load | undefined {
  if (!(factor > 0)) return undefined;
  const window = trafficWindow(shape);
  if (shape.kind === "burst") {
    if (window.startMs >= endMs || !positive(shape.count)) return undefined;
    const count = Math.floor(positive(shape.count) * factor + 1e-9);
    const spreadMs = Math.round(positive(shape.spreadMs));
    // What's still to come when the simulation stops isn't sent there either.
    const kept = window.startMs + spreadMs > endMs ? (endMs - window.startMs) / spreadMs : 1;
    return {
      kind: "burst",
      atMs: Math.round(window.startMs),
      spreadMs: Math.round(spreadMs * kept),
      count: Math.round(count * kept),
    };
  }
  const pieces: Piece[] = [];
  const add = (from: number, to: number, r0: number, r1: number) => {
    const end = Math.min(to, endMs);
    if (end <= from) return;
    const last = end === to ? r1 : r0 + ((r1 - r0) * (end - from)) / (to - from);
    pieces.push({ from: Math.round(from), to: Math.round(end), r0: r0 * factor, r1: last * factor });
  };
  if (shape.kind === "constant")
    add(window.startMs, window.endMs, positive(shape.ratePerSec), positive(shape.ratePerSec));
  else if (shape.kind === "spike") {
    const base = positive(shape.baseRate);
    const peak = positive(shape.peakRate);
    const up = Math.min(window.endMs, positive(shape.atMs));
    const down = Math.min(window.endMs, up + positive(shape.peakMs));
    add(0, up, base, base);
    add(up, down, peak, peak);
    add(down, window.endMs, base, base);
  } else {
    let at = window.startMs;
    let rate = positive(shape.startRate);
    for (const stage of shape.stages) {
      const to = at + positive(stage.durationMs);
      const target = positive(stage.targetRate);
      add(at, to, rate, target);
      at = to;
      rate = target;
    }
  }
  const kept = pieces.filter((p) => p.to > p.from);
  while (kept.length && !kept[0].r0 && !kept[0].r1) kept.shift();
  while (kept.length && !kept.at(-1)!.r0 && !kept.at(-1)!.r1) kept.pop();
  return kept.length ? { kind: "curve", pieces: kept } : undefined;
}

const spreadOf = (load: Load & { kind: "burst" }) => Math.max(MIN_BURST_MS, load.spreadMs);

export const startOf = (load: Load) => (load.kind === "burst" ? load.atMs : load.pieces[0].from);
export const endOf = (load: Load) => (load.kind === "burst" ? load.atMs + spreadOf(load) : load.pieces.at(-1)!.to);

/** How many requests it sends. */
export const countOf = (load: Load): number =>
  load.kind === "burst"
    ? load.count
    : Math.floor(load.pieces.reduce((sum, p) => sum + ((p.r0 + p.r1) * (p.to - p.from)) / 2000, 0) + 1e-9);

/** The highest rate, a second. */
export const peakOf = (load: Load): number =>
  load.kind === "burst"
    ? (load.count * 1000) / spreadOf(load)
    : Math.max(...load.pieces.map((p) => Math.max(p.r0, p.r1)));

/** The rate `tMs` into the test. At a jump, the higher side. */
function rateAt(load: Load, tMs: number): number {
  if (load.kind === "burst") return tMs >= load.atMs && tMs <= endOf(load) ? peakOf(load) : 0;
  let rate = 0;
  for (const p of load.pieces)
    if (tMs >= p.from && tMs <= p.to) rate = Math.max(rate, p.r0 + ((p.r1 - p.r0) * (tMs - p.from)) / (p.to - p.from));
  return rate;
}

/** The highest rate of all of them together. */
export function peakTogether(loads: readonly Load[]): number {
  // Straight pieces are highest at an end. Two that only touch there count together: for one instant, on the safe side.
  const times = new Set(
    loads.flatMap((l) => (l.kind === "burst" ? [l.atMs] : l.pieces.flatMap((p) => [p.from, p.to]))),
  );
  return Math.max(0, ...[...times].map((t) => loads.reduce((sum, l) => sum + rateAt(l, t), 0)));
}

/** The one rate of a load that never changes, or undefined. */
export function steadyRate(load: Load): number | undefined {
  if (load.kind === "burst") return undefined;
  const [first] = load.pieces;
  return load.pieces.every((p) => p.r0 === first.r0 && p.r1 === first.r0) ? first.r0 : undefined;
}

export type Executor = { startTime?: string } & (
  | { executor: "constant-arrival-rate"; rate: number; timeUnit: string; duration: string }
  | {
      executor: "ramping-arrival-rate";
      startRate: number;
      timeUnit: string;
      stages: { target: number; duration: string }[];
    }
);

/** k6's durations: "90s", "1500ms". */
const duration = (ms: number) => (ms % 1000 ? `${ms}ms` : `${ms / 1000}s`);

/** k6 takes whole rates. The shortest power of ten of seconds in which each is within 0.1% of a whole number. */
export function timeUnitFor(rates: readonly number[]): number {
  for (let seconds = 1; seconds < 1e6; seconds *= 10)
    if (rates.every((r) => Math.abs(Math.round(r * seconds) - r * seconds) <= r * seconds * 0.001 + 1e-9))
      return seconds;
  return 1e6;
}

export function executorOf(load: Load): Executor {
  const at = startOf(load);
  const start = at > 0 ? { startTime: duration(at) } : {};
  if (load.kind === "burst") {
    const spread = spreadOf(load);
    if (spread >= MIN_CONSTANT_MS)
      return {
        ...start,
        executor: "constant-arrival-rate",
        rate: load.count,
        timeUnit: duration(spread),
        duration: duration(spread),
      };
    // Half a request more than there are, then nothing: the last one can't be lost to rounding.
    const target = Math.round(((load.count + 0.5) * 10_000) / spread);
    return {
      ...start,
      executor: "ramping-arrival-rate",
      startRate: target,
      timeUnit: "10s",
      stages: [
        { target, duration: duration(spread) },
        { target: 0, duration: "0s" },
        { target: 0, duration: "1s" },
      ],
    };
  }
  const { pieces } = load;
  const unit = timeUnitFor(pieces.flatMap((p) => [p.r0, p.r1]));
  const whole = (rate: number) => Math.round(rate * unit);
  const steady = steadyRate(load);
  const length = pieces.at(-1)!.to - pieces[0].from;
  if (steady !== undefined && length >= MIN_CONSTANT_MS)
    return {
      ...start,
      executor: "constant-arrival-rate",
      rate: Math.max(1, whole(steady)),
      timeUnit: duration(unit * 1000),
      duration: duration(length),
    };
  const stages: { target: number; duration: string }[] = [];
  let rate = whole(pieces[0].r0);
  for (const p of pieces) {
    // A stage of no time is a jump.
    if (whole(p.r0) !== rate) stages.push({ target: whole(p.r0), duration: "0s" });
    stages.push({ target: whole(p.r1), duration: duration(p.to - p.from) });
    rate = whole(p.r1);
  }
  return {
    ...start,
    executor: "ramping-arrival-rate",
    startRate: whole(pieces[0].r0),
    timeUnit: duration(unit * 1000),
    stages,
  };
}
