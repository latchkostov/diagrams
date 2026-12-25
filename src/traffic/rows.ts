import { parseNumber, parseTime, rowReader, type Decimal, type TimeFormat } from "./cells";
import { TrafficError, type Reading } from "./layout";

// From a file's rows to an even curve: every row's time and number (scanRows), then requests per second in equal steps
// (toCurve). Nothing here knows about columns' names or the page.

export interface Columns {
  delimiter: string;
  decimal: Decimal;
  dataStart: number;
  time: number;
  timeFormat: TimeFormat;
  /** One column, or several added up. */
  values: readonly number[];
  labels: readonly number[];
}

export interface Rows {
  /** One entry per cell: its time in seconds, its number (NaN: none), and its series. In the file's order. */
  time: Float64Array;
  value: Float64Array;
  series: Uint32Array;
  /** Names of the series in a file with a row per time and series. */
  names: string[];
  /** Data rows read. */
  rows: number;
  /** Rows without a time or without a number in the chosen columns (text, a second table's header). */
  skipped: number;
  /** Numbers below zero, read as zero. */
  negative: number;
}

/** More names than this are ids, not series. */
const MAX_SERIES = 5000;
/** How long reading may hold the page, in ms, before it lets it breathe. */
const SLICE_MS = 12;

/** Reads every row in short slices, so a file of a million rows never freezes the page. */
export async function scanRows(
  text: string,
  { delimiter, decimal, dataStart, time: timeAt, timeFormat, values: valuesAt, labels }: Columns,
  signal?: AbortSignal,
): Promise<Rows> {
  let size = 4096;
  let time = new Float64Array(size);
  let value = new Float64Array(size);
  let series = new Uint32Array(size);
  let used = 0;
  let rows = 0;
  let skipped = 0;
  let negative = 0;
  const names = new Map<string, number>();
  const reader = rowReader(text, delimiter, dataStart);
  let slice = performance.now();
  for (let cells = reader.next(); cells; cells = reader.next()) {
    if (++rows % 2048 === 0 && performance.now() - slice > SLICE_MS) {
      await new Promise((resolve) => setTimeout(resolve));
      signal?.throwIfAborted();
      slice = performance.now();
    }
    const at = parseTime(cells[timeAt] ?? "", timeFormat, decimal);
    if (!Number.isFinite(at)) {
      skipped++;
      continue;
    }
    let label = 0;
    if (labels.length) {
      const name = labels.map((i) => cells[i] ?? "").join(" · ");
      label = names.get(name) ?? names.size;
      if (label === names.size) names.set(name, label);
      if (label >= MAX_SERIES) throw new TrafficError("manySeries");
    }
    for (let i = 0; i < valuesAt.length; i++) {
      let n = parseNumber(cells[valuesAt[i]] ?? "", decimal);
      // An empty cell is a gap, not a zero: its time still says how far apart the rows are.
      if (!Number.isFinite(n)) n = NaN;
      else if (n < 0) {
        negative++;
        n = 0;
      }
      if (used === size) {
        size *= 2;
        const grow = <T extends Float64Array | Uint32Array>(from: T, to: T) => (to.set(from), to);
        time = grow(time, new Float64Array(size));
        value = grow(value, new Float64Array(size));
        series = grow(series, new Uint32Array(size));
      }
      time[used] = at;
      value[used] = n;
      series[used++] = label * valuesAt.length + i;
    }
  }
  return {
    time: time.subarray(0, used),
    value: value.subarray(0, used),
    series: series.subarray(0, used),
    names: [...names.keys()],
    rows,
    skipped,
    negative,
  };
}

export type GapFill = "line" | "zero";

export interface Curve {
  /** The first row's time, in seconds. */
  start: number;
  /** Seconds each number stands for. */
  step: number;
  /** Requests per second in each step; gaps are filled in. */
  rate: Float64Array;
  /** Runs of steps the file has no number for, and what stands in for them. */
  gaps: number;
  gapFill: GapFill;
  longestGapSec: number;
  /** All requests of the curve. */
  total: number;
  peak: number;
  /** The step with the highest rate. */
  peakAt: number;
}

/** A curve longer than this has a wrong time in it (a year is half a million minutes). */
const MAX_STEPS = 4_000_000;

/**
 * The usual distance between a series' rows. `even`: the rows stand that far apart, or a multiple of it (a gap), give or
 * take a little; the step is then their mean, so a clock that drifts a little stays in step over a whole day.
 */
function usualStep(times: Float64Array): { step: number; even: boolean } {
  const steps: number[] = [];
  // A few thousand distances say enough.
  const every = Math.max(1, Math.floor(times.length / 5000));
  for (let i = 1; i < times.length; i += every) if (times[i] > times[i - 1]) steps.push(times[i] - times[i - 1]);
  if (!steps.length) return { step: 0, even: true };
  steps.sort((a, b) => a - b);
  const short = steps[Math.floor(steps.length / 4)];
  const near = steps.filter((s) => Math.abs(s / short - Math.max(1, Math.round(s / short))) < 0.1);
  if (near.length < steps.length * 0.7) return { step: steps[Math.floor(steps.length / 2)], even: false };
  const sum = near.reduce((a, b) => a + b, 0);
  return { step: sum / near.reduce((a, b) => a + Math.round(b / short), 0), even: true };
}

/** Entries of the chosen series, each series together and in time order. */
function bySeries({ time, value, series }: Rows, only: number | undefined, clock: boolean) {
  const groups = new Map<number, { t: number[]; v: number[] }>();
  for (let i = 0; i < time.length; i++) {
    if (only !== undefined && series[i] !== only) continue;
    let group = groups.get(series[i]);
    if (!group) groups.set(series[i], (group = { t: [], v: [] }));
    group.t.push(time[i]);
    group.v.push(value[i]);
  }
  return [...groups.values()].map(({ t, v }) => {
    let times = Float64Array.from(t);
    let values = Float64Array.from(v);
    // Times of day in file order: a jump back to the start is midnight.
    if (clock)
      for (let i = 1, day = 0; i < t.length; i++) times[i] = t[i] + (t[i] < t[i - 1] - 43_200 ? ++day : day) * 86_400;
    if (times.some((x, i) => i > 0 && x < times[i - 1])) {
      const order = Uint32Array.from(times, (_, i) => i).sort((a, b) => times[a] - times[b] || a - b);
      [times, values] = [Float64Array.from(order, (i) => times[i]), Float64Array.from(order, (i) => values[i])];
    }
    const filled = Array.from(values.keys()).filter((i) => !Number.isNaN(values[i]));
    const only = (from: Float64Array) =>
      filled.length < from.length ? Float64Array.from(filled, (i) => from[i]) : from;
    return { all: times, times: only(times), values: only(values) };
  });
}

/**
 * The rows as requests per second in equal steps, each number held for its step. Rates that share a step are averaged,
 * counts added; series are added up. A gap is a straight line between its neighbours, or no traffic: which is the likelier
 * by default (counts at uneven times, a log for instance, have nothing in between).
 */
export function toCurve(
  rows: Rows,
  reading: Reading,
  options: { series?: number; gaps?: GapFill; periodSec?: number; clock?: boolean } = {},
): Curve {
  const groups = bySeries(rows, options.series, !!options.clock).filter((g) => g.times.length);
  if (!groups.length) throw new TrafficError("noNumbers");
  let start = Infinity;
  let end = -Infinity;
  for (const { times } of groups) {
    start = Math.min(start, times[0]);
    end = Math.max(end, times[times.length - 1]);
  }
  if (end === start) throw new TrafficError(groups.some((g) => g.times.length > 1) ? "sameTime" : "oneRow");
  const fullest = groups.reduce((a, b) => (b.all.length > a.all.length ? b : a)).all;
  const usual = usualStep(fullest);
  let step = usual.step || end - start;
  // The report says how long a row lasts: a sparse series has rows further apart than that.
  if (options.periodSec && options.periodSec < step) step = options.periodSec;
  const total = reading.kind === "total";
  const count = Math.round((end - start) / step) + (total ? 0 : 1);
  if (count > MAX_STEPS) throw new TrafficError("tooLong");
  const size = Math.max(1, count);
  const rate = new Float64Array(size);
  const known = new Uint8Array(size);
  const slot = (t: number) => Math.min(size - 1, Math.round((t - start) / step));

  for (const { times, values } of groups) {
    if (total) {
      for (let i = 1; i < times.length; i++) {
        // A counter that falls has started again from zero.
        const grew = values[i] < values[i - 1] ? values[i] : values[i] - values[i - 1];
        const from = slot(times[i - 1]);
        const to = Math.max(from + 1, Math.round((times[i] - start) / step));
        for (let s = from; s < Math.min(to, size); s++) {
          rate[s] += grew / (to - from) / step;
          known[s] = 1;
        }
      }
      continue;
    }
    for (let i = 0; i < times.length;) {
      const at = slot(times[i]);
      let sum = 0;
      let n = 0;
      for (; i < times.length && slot(times[i]) === at; i++, n++) sum += values[i];
      rate[at] += reading.kind === "count" ? sum / step : sum / n / reading.per;
      known[at] = 1;
    }
  }

  const gapFill = options.gaps ?? (reading.kind === "count" && !usual.even ? "zero" : "line");
  let gaps = 0;
  let longest = 0;
  for (let i = 0; i < size; i++) {
    if (known[i]) continue;
    let to = i;
    while (to < size && !known[to]) to++;
    gaps++;
    longest = Math.max(longest, to - i);
    if (gapFill === "line") {
      const [left, right] = [rate[i - 1] ?? 0, rate[to] ?? 0];
      for (let j = i; j < to; j++) rate[j] = left + ((right - left) * (j - i + 1)) / (to - i + 1);
    }
    i = to;
  }
  let sum = 0;
  let peakAt = 0;
  for (let i = 0; i < size; i++) {
    sum += rate[i];
    if (rate[i] > rate[peakAt]) peakAt = i;
  }
  return {
    start,
    step,
    rate,
    gaps,
    gapFill,
    longestGapSec: longest * step,
    total: sum * step,
    peak: rate[peakAt],
    peakAt,
  };
}

/** The same curve when one number counts over `per` seconds instead of one. */
export const perSeconds = (curve: Curve, per: number): Curve => ({
  ...curve,
  rate: curve.rate.map((n) => n / per),
  total: curve.total / per,
  peak: curve.peak / per,
});

/** Whether the numbers could be a running total: over time they (almost) never fall. */
export function onlyGrows({ time, value, series }: Rows, only?: number): boolean {
  const last = new Map<number, number>();
  let [up, down] = [0, 0];
  for (let i = 0; i < time.length; i++) {
    if (Number.isNaN(value[i]) || (only !== undefined && series[i] !== only)) continue;
    const before = last.get(series[i]);
    last.set(series[i], i);
    if (before === undefined) continue;
    // A file can list the newest row first.
    const grew = (value[i] - value[before]) * (time[i] - time[before]);
    if (grew > 0) up++;
    else if (grew < 0) down++;
  }
  return up > 0 && down <= (up + down) * 0.02;
}
