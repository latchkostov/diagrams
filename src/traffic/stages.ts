import type { TrafficShape } from "../model/types";
import type { Curve } from "./rows";

// A curve of any length as a handful of traffic stages (straight lines between corner points). The best corners for
// each number of stages are found exactly, over at most CELLS equal steps, then the heights are fitted. Two things are
// kept rather than fitted: the highest rate at its time, and the total. Pure.

const CELLS = 480;
/** The simulation's clock ticks every 10 ms: a corner between two ticks would never be played. */
const TICK = 10;
export const MIN_STAGES = 2;
export const MAX_STAGES = 40;
/** How far off the curve the stages may be, on average, before more are used; and how many at most, unasked. */
const CLOSE = 0.05;
const AUTO_STAGES = 16;

type Ramp = Extract<TrafficShape, { kind: "ramp" }>;

/** The part of the curve to play, in seconds from its start. */
export interface Span {
  from: number;
  to: number;
}

export interface Fit {
  shape: Ramp;
  /** The curve the stages stand for, averaged over equal steps (for the chart). */
  cells: Float64Array;
  /** Mean distance between the stages and every row of the file in the span, as a share of the file's mean. */
  off: number;
  /** Of the file, over the span. */
  peak: number;
  /** Seconds from the curve's start to the middle of its highest step. */
  peakAt: number;
  /** The same moment as a share of what is played, 0 to 1. */
  peakShare: number;
  /** Requests in the span at the file's rates and length. */
  total: number;
  /** The highest rate and the total the stages reach, the total as if played at full length. */
  stagesPeak: number;
  stagesTotal: number;
}

/** Requests from the curve's start until `t` seconds. */
function area({ rate, step }: Curve) {
  const sums = new Float64Array(rate.length + 1);
  for (let i = 0; i < rate.length; i++) sums[i + 1] = sums[i] + rate[i] * step;
  return (t: number) => {
    const at = Math.min(rate.length, Math.max(0, t / step));
    const i = Math.min(rate.length - 1, Math.floor(at));
    return sums[i] + (at - i) * rate[i] * step;
  };
}

export const lengthOf = (curve: Curve) => curve.rate.length * curve.step;

/** The `length` seconds with the most requests. */
export function busiest(curve: Curve, length: number): Span {
  const whole = lengthOf(curve);
  if (length >= whole) return { from: 0, to: whole };
  const until = area(curve);
  let best = { from: 0, sum: -1 };
  for (let i = 0; i <= curve.rate.length; i++)
    for (const from of [i * curve.step, i * curve.step - length]) {
      if (from < 0 || from + length > whole) continue;
      const sum = until(from + length) - until(from);
      if (sum > best.sum * (1 + 1e-9)) best = { from, sum };
    }
  return { from: best.from, to: best.from + length };
}

/** Four digits are plenty to edit by hand, and within 0.05% of the number. */
const tidy = (n: number) => (n > 0 ? Number(n.toPrecision(4)) : 0);

export function toStages(curve: Curve, span: Span, playMs: number, stages?: number): Fit {
  const { from, to } = span;
  const until = area(curve);
  const covered = Math.max(1, Math.round((to - from) / curve.step));
  const n = Math.min(CELLS, covered, Math.max(1, Math.floor(playMs / TICK / 4)));
  const width = (to - from) / n;
  const cells = new Float64Array(n);
  for (let i = 0; i < n; i++) cells[i] = Math.max(0, until(from + (i + 1) * width) - until(from + i * width)) / width;

  let peakStep = Math.min(curve.rate.length - 1, Math.floor(from / curve.step + 1e-9));
  for (let i = peakStep; i < curve.rate.length && i * curve.step < to - 1e-6; i++)
    if (curve.rate[i] > curve.rate[peakStep]) peakStep = i;
  const peak = curve.rate[peakStep];
  const middle = (peakStep + 0.5) * curve.step;
  const peakAt = Math.min(to, Math.max(from, middle));
  const total = until(to) - until(from);
  const known = { cells, peak, peakAt, peakShare: (peakAt - from) / (to - from), total };
  const target = total / width;
  if (!(peak > 0)) return { ...known, ...measure([0, n], [0, 0], cells, playMs, width), stagesPeak: 0, stagesTotal: 0 };

  // Corners can stand at either end and in the middle of every step, and must stand at the highest one.
  const top = Math.min(n - 1, Math.floor((peakAt - from) / width)) + 1;
  const corners = n + 2;
  const place = (j: number) => (j === 0 ? 0 : j === n + 1 ? n : j - 0.5);
  const heights = new Float64Array(corners);
  for (let j = 0; j < corners; j++) {
    const i = Math.min(n - 1, Math.max(0, j - 1));
    heights[j] = (cells[Math.max(0, i - 1)] + 2 * cells[i] + cells[Math.min(n - 1, i + 1)]) / 4 / peak;
  }
  heights[top] = 1;
  const most = Math.min(stages ?? AUTO_STAGES, MAX_STAGES, n + 1);
  const least = Math.min(MIN_STAGES, n + 1);
  const chain = bestCorners(cells, peak, heights, place, top, most);

  const solve = (count: number): Fit => {
    let picked = chain(count);
    // A narrow peak alone can hold more than the whole total: put corners right beside it, so the rest can fall to zero.
    let fit = fitHeights(picked);
    if (!fit.exact) {
      picked = [...new Set([...picked, top - 1, top + 1])].filter((j) => j >= 0 && j < corners).sort((a, b) => a - b);
      fit = fitHeights(picked);
    }
    return { ...known, ...fit };
  };
  const fitHeights = (picked: number[]) => {
    const tick = (n * TICK) / playMs;
    const xs = picked.map((j) => Math.round(place(j) / tick) * tick);
    const { ys, exact } = heightsFor(xs, picked.indexOf(top), peak, cells, target);
    return { ...measure(xs, ys, cells, playMs, width), exact };
  };
  const plain = (fit: Fit & { exact?: boolean }): Fit => {
    const { exact: _exact, ...rest } = fit;
    return { ...rest, off: offFile(curve, span, playMs, fit.shape) };
  };
  if (stages) return plain(solve(most));
  let best = solve(most);
  const goal = Math.max(CLOSE, best.off * 1.1);
  for (let count = least; count < most; count++) {
    const fit = solve(count);
    if (fit.off <= goal) {
      best = fit;
      break;
    }
  }
  return plain(best);
}

/** How far the stages are off the file's own steps, not their averages: a file of seconds can jump within one. */
function offFile({ rate, step }: Curve, { from, to }: Span, playMs: number, { startRate = 0, stages }: Ramp): number {
  const first = Math.floor(from / step + 1e-9);
  const last = Math.min(rate.length, Math.ceil(to / step - 1e-9));
  let [gap, all] = [0, 0];
  let [k, at, before] = [0, 0, startRate];
  for (let i = first; i < last; i++) {
    const ms = ((Math.min(to, (i + 1) * step) + Math.max(from, i * step)) / 2 - from) * (playMs / (to - from));
    while (k < stages.length - 1 && at + stages[k].durationMs <= ms) {
      at += stages[k].durationMs;
      before = stages[k++].targetRate;
    }
    const { durationMs, targetRate } = stages[k];
    gap += Math.abs(before + ((targetRate - before) * (ms - at)) / durationMs - rate[i]);
    all += rate[i];
  }
  return all ? gap / all : 0;
}

/** For every number of stages up to `most`, the corners with the least squared distance to the cells. */
function bestCorners(
  cells: Float64Array,
  peak: number,
  heights: Float64Array,
  place: (j: number) => number,
  top: number,
  most: number,
): (stages: number) => number[] {
  const n = cells.length;
  const size = n + 2;
  // Sums over the cells before i, for the distance of any straight line in one step.
  const [y1, xy, y2, x1, x2] = Array.from({ length: 5 }, () => new Float64Array(n + 1));
  for (let i = 0; i < n; i++) {
    const [x, y] = [i + 0.5, cells[i] / peak];
    y1[i + 1] = y1[i] + y;
    xy[i + 1] = xy[i] + x * y;
    y2[i + 1] = y2[i] + y * y;
    x1[i + 1] = x1[i] + x;
    x2[i + 1] = x2[i] + x * x;
  }
  /** The line from corner a to corner b, over the cells between them and b's own. */
  const distance = (a: number, b: number) => {
    const [xa, ya] = [place(a), heights[a]];
    const slope = (heights[b] - ya) / (place(b) - xa);
    const base = ya - slope * xa;
    const [i, j] = [a, Math.min(n, b)];
    const over = (sums: Float64Array) => sums[j] - sums[i];
    return Math.max(
      0,
      over(y2) -
        2 * slope * over(xy) -
        2 * base * over(y1) +
        slope * slope * over(x2) +
        2 * slope * base * over(x1) +
        base * base * (j - i),
    );
  };
  const costs = new Float64Array(size * size);
  for (let b = 1; b < size; b++) for (let a = 0; a < b; a++) costs[a * size + b] = distance(a, b);
  let row = new Float64Array(size).fill(Infinity);
  row[0] = 0;
  const from: Int16Array[] = [];
  const cost: number[] = [Infinity];
  for (let k = 1; k <= most; k++) {
    const next = new Float64Array(size).fill(Infinity);
    const back = new Int16Array(size);
    for (let b = k; b < size; b++)
      // No line passes over the highest corner.
      for (let a = b > top ? Math.max(top, k - 1) : k - 1; a < b; a++) {
        const c = row[a] + costs[a * size + b];
        if (c < next[b]) {
          next[b] = c;
          back[b] = a;
        }
      }
    row = next;
    from.push(back);
    cost.push(next[size - 1]);
  }
  return (stages) => {
    // With few steps, or the highest at an end, some counts have no way through: take the nearest that has.
    let k = Math.min(stages, most);
    while (k < most && cost[k] === Infinity) k++;
    const out = [size - 1];
    for (; k > 0; k--) out.unshift(from[k - 1][out[0]]);
    return out;
  };
}

/** Heights at the corners that fit the cells best, with the highest one fixed and the total kept. */
function heightsFor(xs: number[], top: number, peak: number, cells: Float64Array, target: number) {
  const m = xs.length;
  // Least squares for straight lines between corners: each corner only meets its neighbours, so three diagonals.
  const [low, mid, high, right] = Array.from({ length: 4 }, () => new Float64Array(m));
  for (let i = 0, k = 0; i < cells.length; i++) {
    const x = i + 0.5;
    while (k < m - 2 && xs[k + 1] <= x) k++;
    const w = Math.min(1, Math.max(0, (x - xs[k]) / (xs[k + 1] - xs[k])));
    mid[k] += (1 - w) * (1 - w);
    high[k] += w * (1 - w);
    low[k + 1] += w * (1 - w);
    mid[k + 1] += w * w;
    right[k] += (1 - w) * cells[i];
    right[k + 1] += w * cells[i];
  }
  for (let k = 0; k < m; k++) {
    // A corner no cell leans on stays near the curve instead of anywhere.
    const near = cells[Math.min(cells.length - 1, Math.floor(xs[k]))];
    mid[k] += 1e-4;
    right[k] += 1e-4 * near;
  }
  mid[top] = 1;
  low[top] = high[top] = 0;
  right[top] = peak;
  for (let k = 1; k < m; k++) {
    const f = low[k] / mid[k - 1];
    mid[k] -= f * high[k - 1];
    right[k] -= f * right[k - 1];
  }
  const ys = new Array<number>(m);
  for (let k = m - 1; k >= 0; k--) ys[k] = (right[k] - (k < m - 1 ? high[k] * ys[k + 1] : 0)) / mid[k];
  for (let k = 0; k < m; k++) ys[k] = k === top ? peak : Math.min(peak, Math.max(0, ys[k]));

  // The total: move the other corners toward the top, or toward zero, all by the same share of their room.
  const weight = (k: number) => ((xs[k + 1] ?? xs[k]) - (xs[k - 1] ?? xs[k])) / 2;
  let sum = 0;
  let room = 0;
  for (let k = 0; k < m; k++) sum += ys[k] * weight(k);
  const missing = target - sum;
  for (let k = 0; k < m; k++) if (k !== top) room += (missing > 0 ? peak - ys[k] : ys[k]) * weight(k);
  const share = room > 0 ? Math.min(1, Math.abs(missing) / room) : 0;
  const exact = Math.abs(Math.abs(missing) - share * room) <= target * 1e-6;
  for (let k = 0; k < m; k++) if (k !== top) ys[k] += share * (missing > 0 ? peak - ys[k] : -ys[k]);
  // Still too much: the peak is too short to show at this length. The total stays, and the difference is reported.
  if (!exact && missing < 0) ys[top] = target / weight(top);
  return { ys, exact };
}

/** The stages as saved, and how they compare after rounding. */
function measure(xs: number[], ys: number[], cells: Float64Array, playMs: number, width: number) {
  const points = xs.map((x, k) => ({ at: Math.round((x * playMs) / cells.length), rate: tidy(ys[k]) }));
  // A corner on a straight line adds a stage to edit and nothing to the curve.
  for (let k = points.length - 2; k > 0; k--) {
    const [a, b, c] = [points[k - 1], points[k], points[k + 1]];
    const on = a.rate + ((c.rate - a.rate) * (b.at - a.at)) / (c.at - a.at);
    if (b.at <= a.at || Math.abs(on - b.rate) < 1e-9) points.splice(k, 1);
  }
  // On a very short run the last two can share a tick: a stage of no length plays nothing.
  while (points.length > 2 && points[points.length - 1].at <= points[points.length - 2].at) points.pop();
  const shape: Ramp = {
    kind: "ramp",
    startRate: points[0].rate,
    stages: points.slice(1).map((p, k) => ({ durationMs: p.at - points[k].at, targetRate: p.rate })),
  };
  let gap = 0;
  let all = 0;
  for (let i = 0, k = 0; i < cells.length; i++) {
    const at = ((i + 0.5) * playMs) / cells.length;
    while (k < points.length - 2 && points[k + 1].at <= at) k++;
    const [a, b] = [points[k], points[k + 1]];
    gap += Math.abs(a.rate + ((b.rate - a.rate) * (at - a.at)) / (b.at - a.at) - cells[i]);
    all += cells[i];
  }
  let sum = 0;
  for (let k = 1; k < points.length; k++)
    sum += ((points[k].rate + points[k - 1].rate) / 2) * (points[k].at - points[k - 1].at);
  return {
    shape,
    off: all ? gap / all : 0,
    stagesPeak: Math.max(...points.map((p) => p.rate)),
    stagesTotal: (sum / playMs) * width * cells.length,
  };
}
