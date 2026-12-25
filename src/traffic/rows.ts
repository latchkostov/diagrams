import { parseNumber, parseTime, rowReader, type Decimal, type TimeFormat } from "./cells";
import { TrafficError, type Reading } from "./layout";

// From a file's rows to an even curve: every row's time and number (scanRows), then requests per second in equal steps
// (toCurve). Nothing here knows about columns' names or the page.

export interface Columns {
  delimiter: string;
  dataStart: number;
  time: { index: number; format: TimeFormat; decimal: Decimal };
  /** A column with the time of day beside one with only the day. */
  clock?: { index: number; format: TimeFormat };
  /** A column with the end of each row's time. */
  end?: number;
  /** One column, or several added up. None: each row is one request. */
  values: readonly { index: number; decimal: Decimal }[];
  labels: readonly number[];
}

export interface Rows {
  /** One entry per cell: its time in seconds, its number (NaN: none), and its series. In the file's order. */
  time: Float64Array;
  value: Float64Array;
  series: Uint32Array;
  /** When each entry's time ends, if the file says. */
  end?: Float64Array;
  /** Names of the series in a file with a row per time and series. */
  names: string[];
  /** Data rows read. */
  rows: number;
  /** Rows without a time in the chosen column (text, a line of totals, a second table's header). */
  skipped: number;
  /** Numbers below zero, read as zero. */
  negative: number;
}

/** More names than this are ids, not series. */
const MAX_SERIES = 5000;
/** How long reading may hold the page, in ms, before it lets it breathe. */
const SLICE_MS = 12;

/** Reads every row in short slices, so a file of a million rows never freezes the page. */
export async function scanRows(text: string, columns: Columns, signal?: AbortSignal): Promise<Rows> {
  const { delimiter, dataStart, time: at, clock, end: endAt, values: valuesAt, labels } = columns;
  let size = 4096;
  let time = new Float64Array(size);
  let value = new Float64Array(size);
  let series = new Uint32Array(size);
  let end = endAt === undefined ? undefined : new Float64Array(size);
  let used = 0;
  let rows = 0;
  let skipped = 0;
  let negative = 0;
  const names = new Map<string, number>();
  const reader = rowReader(text, delimiter, dataStart);
  const each = Math.max(1, valuesAt.length);
  let slice = performance.now();
  for (let cells = reader.next(); cells; cells = reader.next()) {
    if (++rows % 2048 === 0 && performance.now() - slice > SLICE_MS) {
      await new Promise((resolve) => setTimeout(resolve));
      signal?.throwIfAborted();
      slice = performance.now();
    }
    let t = parseTime(cells[at.index] ?? "", at.format, at.decimal);
    if (clock) t += parseTime(cells[clock.index] ?? "", clock.format, ".");
    if (!Number.isFinite(t)) {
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
    for (let i = 0; i < each; i++) {
      let n = valuesAt.length ? parseNumber(cells[valuesAt[i].index] ?? "", valuesAt[i].decimal) : 1;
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
        if (end) end = grow(end, new Float64Array(size));
      }
      time[used] = t;
      value[used] = n;
      if (end) end[used] = parseTime(cells[endAt!] ?? "", at.format, at.decimal);
      series[used++] = label * each + i;
    }
  }
  return {
    time: time.subarray(0, used),
    value: value.subarray(0, used),
    series: series.subarray(0, used),
    end: end?.subarray(0, used),
    names: [...names.keys()],
    rows,
    skipped,
    negative,
  };
}

/** A series that is the others added up already. */
export const totalSeries = (names: readonly string[]) =>
  names.length > 1 ? names.findIndex((n) => /^(?:grand )?total$|^sum$|^all$|^overall$/i.test(n.trim())) : -1;

export type GapFill = "line" | "zero";
/** A clock change in the file: its times from `at` on (in this curve's seconds) are `by` seconds from its clock. */
export interface ClockChange {
  at: number;
  by: number;
}

export interface Curve {
  /** The first row's time, in seconds. */
  start: number;
  /** Seconds each number of `rate` stands for. */
  step: number;
  /** Seconds one row stands for: `step`, or a multiple when the first or last row covers less than the others. */
  rowSec: number;
  /** Requests per second in each step; gaps are filled in. */
  rate: Float64Array;
  /** Runs of steps the file has no number for, and what stands in for them. */
  gaps: number;
  gapFill: GapFill;
  longestGapSec: number;
  /** Rows at the start or end that cover less time than the others, and don't say how much: not in the curve. */
  leftOut: number;
  clockChanges: ClockChange[];
  /** All requests of the curve. */
  total: number;
  peak: number;
  /** The step with the highest rate. */
  peakAt: number;
}

/** A curve longer than this has a wrong time in it (a year is half a million minutes). */
const MAX_STEPS = 4_000_000;
/** A last row this much shorter than the others, as a share of them, isn't just a late clock. */
const SHORT = 0.15;

/**
 * The usual distance between a series' rows. `even`: the rows stand that far apart, or a multiple of it (a gap), give or
 * take a little; the step is then their mean, so a clock that drifts a little stays in step over a whole day.
 */
function usualStep(times: Float64Array): { step: number; even: boolean } {
  const all: number[] = [];
  // A few thousand distances say enough.
  const every = Math.max(1, Math.floor(times.length / 5000));
  for (let i = 1; i < times.length; i += every) if (times[i] > times[i - 1]) all.push(times[i] - times[i - 1]);
  if (!all.length) return { step: 0, even: true };
  // The first and the last row can be cut short: the others say how long a row is.
  const steps = all.length > 2 ? all.slice(1, -1) : [...all];
  steps.sort((a, b) => a - b);
  const short = steps[Math.floor(steps.length / 4)];
  const fits = (s: number) => Math.abs(s / short - Math.max(1, Math.round(s / short))) < 0.1;
  const near = steps.filter(fits);
  const ends = steps.length < 2 && all.length > 2 ? [all[0], all[all.length - 1]] : [];
  const even =
    near.length >= steps.length * 0.7 &&
    (!ends.length || ends.some(fits)) &&
    // Requests in the same millisecond, then none for minutes: a log, whatever its smallest distance.
    (times[times.length - 1] - times[0]) / short < times.length * 20;
  if (!even) return { step: steps[Math.floor(steps.length / 2)], even };
  const sum = near.reduce((a, b) => a + b, 0);
  return { step: sum / near.reduce((a, b) => a + Math.round(b / short), 0), even };
}

const HOUR = 3600;
/** Whether clocks go forward somewhere on this Sunday: North America, Europe, New Zealand, Australia. */
function springsForward(second: number): boolean {
  const date = new Date(second * 1000);
  const [month, day] = [date.getUTCMonth() + 1, date.getUTCDate()];
  const on = (m: number, from: number) => month === m && day >= from && day < from + 7;
  return date.getUTCDay() === 0 && (on(3, 8) || on(3, 25) || on(9, 24) || on(10, 1));
}

/**
 * Times of a place's own clock, in the file's order, on one that never changes. One step back of an hour is the clock
 * change in autumn; a missing hour in the night of a spring change is that change. Any other jump stays as it is.
 */
function withoutClockChanges(times: Float64Array): ClockChange[] {
  let up = 0;
  for (let i = 1; i < times.length; i++) up += Math.sign(times[i] - times[i - 1]);
  // Newest first: walk it from the other end.
  const at = up < 0 ? (i: number) => times.length - 1 - i : (i: number) => i;
  const ahead: number[] = [];
  let backward = 0;
  for (let i = 1; i < times.length; i++) {
    const by = times[at(i)] - times[at(i - 1)];
    if (by > 0) ahead.push(by);
    else backward++;
  }
  // A file in no order has steps back everywhere.
  if (!ahead.length || backward > 2 + times.length / 1000) return [];
  const step = ahead.sort((a, b) => a - b)[Math.floor(ahead.length / 2)];
  if (step > HOUR) return [];
  const near = (a: number, b: number) => Math.abs(a - b) < step * 0.1;
  const changes: ClockChange[] = [];
  let shift = 0;
  let before = times[at(0)];
  for (let i = 1; i < times.length; i++) {
    const now = times[at(i)];
    const by = now - before;
    const hour = (now % 86_400) / HOUR;
    let change = 0;
    // Rows an hour apart repeat the hour itself: that is a change only at night, on a Sunday.
    if (near(by, step - HOUR) && (by < 0 || (hour < 4 && new Date(now * 1000).getUTCDay() === 0))) change = HOUR;
    else if (near(by, step + HOUR) && springsForward(now) && before % 86_400 < 3 * HOUR && hour <= 4) change = -HOUR;
    before = now;
    if (change) {
      shift += change;
      changes.push({ at: now + shift, by: shift });
    }
    times[at(i)] = now + shift;
  }
  return changes;
}

interface Group {
  /** Every time of the series, with or without a number. */
  all: Float64Array;
  times: Float64Array;
  values: Float64Array;
  changes: ClockChange[];
}

export interface CurveOptions {
  series?: number;
  gaps?: GapFill;
  periodSec?: number;
  /** Times of day only. */
  clock?: boolean;
  /** Times of a place's own clock, which can change (see `withoutClockChanges`). */
  local?: boolean;
}

/** The last rows grouped: every reading of a file starts from the same groups, and a million rows take a while. */
let grouped: { rows: Rows; key: string; groups: Group[] } | undefined;

/** Entries of the chosen series, each series together and in time order. */
function bySeries(rows: Rows, { series: only, clock = false, local = false }: CurveOptions): Group[] {
  const key = `${only} ${clock} ${local}`;
  if (grouped?.rows !== rows || grouped.key !== key) grouped = { rows, key, groups: group(rows, only, clock, local) };
  return grouped.groups;
}

function group({ time, value, series }: Rows, only: number | undefined, clock: boolean, local: boolean): Group[] {
  const sizes = new Map<number, number>();
  for (const s of series) sizes.set(s, (sizes.get(s) ?? 0) + 1);
  const parts = new Map<number, { t: Float64Array; v: Float64Array; used: number }>();
  for (const [s, size] of sizes)
    if (only === undefined || s === only)
      parts.set(s, { t: new Float64Array(size), v: new Float64Array(size), used: 0 });
  for (let i = 0; i < time.length; i++) {
    const part = parts.get(series[i]);
    if (!part) continue;
    part.t[part.used] = time[i];
    part.v[part.used++] = value[i];
  }
  return [...parts.values()].map(({ t: times, v: values }) => {
    // Times of day in file order: a jump back to the start is midnight.
    if (clock)
      for (let i = 1, day = 0, before = times[0]; i < times.length; i++) {
        const now = times[i];
        times[i] = now + (now < before - 43_200 ? ++day : day) * 86_400;
        before = now;
      }
    const changes = local ? withoutClockChanges(times) : [];
    if (times.some((x, i) => i > 0 && x < times[i - 1])) {
      const [t, v] = [times, values];
      const order = Uint32Array.from(t, (_, i) => i).sort((a, b) => t[a] - t[b] || a - b);
      [times, values] = [Float64Array.from(order, (i) => t[i]), Float64Array.from(order, (i) => v[i])];
    }
    if (!values.some(Number.isNaN)) return { all: times, times, values, changes };
    const filled = (_: number, i: number) => !Number.isNaN(values[i]);
    return { all: times, times: times.filter(filled), values: values.filter(filled), changes };
  });
}

/** Whether rows come at any moment, as in a log, instead of one for each step of time. */
export function isLog(rows: Rows, options: CurveOptions = {}): boolean {
  const groups = bySeries(rows, options);
  if (!groups.length) return false;
  const fullest = groups.reduce((a, b) => (b.all.length > a.all.length ? b : a)).all;
  let same = 0;
  for (let i = 1; i < fullest.length; i++) if (fullest[i] === fullest[i - 1]) same++;
  return !usualStep(fullest).even || same > fullest.length * 0.05;
}

/** Steps a log is counted in. */
const LOG_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, HOUR, 2 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR];

/**
 * Rows at any moment, each with a number of requests (or one): counted in steps long enough for about ten rows, so a
 * single request isn't a peak of its own, and short enough to leave a curve.
 */
function countLog(groups: Group[], start: number, end: number, each: boolean): Pick<Curve, "step" | "rate"> {
  const rows = groups.reduce((sum, g) => sum + (each ? g.all : g.times).length, 0);
  const wanted = Math.min(((end - start) / rows) * 10, (end - start) / 12);
  const step = wanted > 24 * HOUR ? 24 * HOUR : Math.max(1, ...LOG_STEPS.filter((s) => s <= wanted * 1.2));
  const size = Math.floor((end - start) / step) + 1;
  if (size > MAX_STEPS) throw new TrafficError("tooLong");
  const rate = new Float64Array(size);
  for (const { all, times, values } of groups) {
    if (each) for (const t of all) rate[Math.floor((t - start) / step)] += 1 / step;
    else for (let i = 0; i < times.length; i++) rate[Math.floor((times[i] - start) / step)] += values[i] / step;
  }
  return { step, rate };
}

/** The smallest number of equal parts of a row that both lengths are whole numbers of, within 1% of a row. */
function partsFor(...shares: number[]): number {
  for (let parts = 1; parts < 60; parts++)
    if (shares.every((s) => Math.abs(s * parts - Math.round(s * parts)) < 0.01 * parts && Math.round(s * parts) > 0))
      return parts;
  return 60;
}

/**
 * The rows as requests per second in equal steps, each number held for its step. Rates that share a step are averaged,
 * counts added; series are added up. A gap in rates is a straight line between its neighbours; where nothing was counted
 * there was no traffic. A first or last row that covers less time than the others is divided by the time it covers.
 */
export function toCurve(rows: Rows, reading: Reading, options: CurveOptions = {}): Curve {
  const each = reading.kind === "rows";
  const groups = bySeries(rows, options).filter((g) => each || g.times.length);
  if (!groups.length) throw new TrafficError("noNumbers");
  let start = Infinity;
  let end = -Infinity;
  for (const group of groups) {
    const times = each ? group.all : group.times;
    start = Math.min(start, times[0]);
    end = Math.max(end, times[times.length - 1]);
  }
  if (end === start) throw new TrafficError(groups.some((g) => g.all.length > 1) ? "sameTime" : "oneRow");
  const fullest = groups.reduce((a, b) => (b.all.length > a.all.length ? b : a));
  const usual = usualStep(fullest.all);
  const gapFill = options.gaps ?? (reading.kind === "count" ? "zero" : "line");
  const clockChanges = fullest.changes;
  if (each || (reading.kind === "count" && !usual.even && !options.periodSec)) {
    const { step, rate } = countLog(groups, start, end, each);
    return {
      start,
      step,
      rowSec: step,
      rate,
      ...NO_GAPS,
      gapFill: "zero",
      leftOut: 0,
      clockChanges,
      ...sums(rate, step),
    };
  }

  let step = usual.step || end - start;
  // The report says how long a row lasts: a sparse series has rows further apart than that.
  if (options.periodSec && options.periodSec < step) step = options.periodSec;
  if ((end - start) / step > MAX_STEPS) throw new TrafficError("tooLong");

  // The first or last row can stand between two steps: it covers only part of one. A first one starts when the data
  // does, up to the next row. A last one ends when the data does, and counts what came since the row before.
  const { all } = fullest;
  const off = (sec: number) => {
    const part = sec / step - Math.floor(sec / step);
    return part > SHORT && part < 1 - SHORT ? part : 0;
  };
  const enough = usual.even && all.length > 3;
  const lead = enough && start === all[0] ? off(all[1] - all[0]) : 0;
  let tail = enough && end === all[all.length - 1] ? off(end - all[all.length - 2]) : 0;
  let ends = false;
  if (!tail && rows.end && options.series === undefined) {
    const until = rows.end.reduce((most, t) => (t > most ? t : most), -Infinity);
    const share = (until - end) / step;
    if (share > 0.01 && share < 1 - SHORT) [tail, ends] = [share, true];
  }
  let leftOut = 0;
  // Rows named by their start and by their end in one file: neither length is known.
  const unknown = reading.kind === "count" && lead > 0 && tail > 0 && !ends;
  const parts = lead || tail ? partsFor(...[lead, tail].filter(Boolean)) : 1;
  const fine = step / parts;
  const [leadParts, tailParts] = [Math.round(lead * parts), Math.round(tail * parts)];
  /** The first row on the steps, and how many steps there are up to the last one that is on them. */
  const origin = lead ? start + lead * step : start;
  const steps = Math.round((end - (ends ? 0 : tail * step) - origin) / step) + 1;
  // What each row covers, in parts: [from, to).
  const isLead = (t: number) => lead > 0 && t < origin - (lead * step) / 2;
  const isTail = (t: number) => tail > 0 && (ends ? t > end - step / 2 : t > end - (tail * step) / 2);
  const index = (t: number) => Math.min(steps - 1, Math.max(0, Math.round((t - origin) / step)));
  const counted = reading.kind === "count";
  const total = reading.kind === "total";
  let size = leadParts + steps * parts;
  if (ends) size += tailParts - parts;
  else if (tail) size += total ? tailParts - parts : tailParts;
  if (total && !tail) size -= parts;
  if (size > MAX_STEPS) throw new TrafficError("tooLong");
  size = Math.max(1, size);
  const from = (t: number) => {
    if (isLead(t)) return 0;
    if (!isTail(t) || ends) return leadParts + index(t) * parts;
    // A count is for the time before it, so it comes after the last whole step; a rate starts at its own time.
    return counted ? leadParts + steps * parts : leadParts + (steps - 1) * parts + tailParts;
  };
  const to = (t: number, at: number) => {
    if (isLead(t)) return leadParts;
    if (isTail(t) && (counted || ends)) return Math.min(size, at + tailParts);
    // A last rate between two steps ends the one before.
    if (tail && !ends && !counted && index(t) === steps - 1 && !isTail(t)) return Math.min(size, at + tailParts);
    return Math.min(size, at + parts);
  };

  const rate = new Float64Array(size);
  const known = new Uint8Array(size);
  /** Steps that at least one series has no number for between two of its own. */
  const missing = new Uint8Array(size);
  const paint = (a: number, b: number, value: number) => {
    for (let s = a; s < b; s++) {
      rate[s] += value;
      known[s] = 1;
    }
  };
  for (const { times, values } of groups) {
    if (total) {
      for (let i = 1; i < times.length; i++) {
        // A counter that falls has started again from zero.
        const grew = values[i] < values[i - 1] ? values[i] : values[i] - values[i - 1];
        const a = Math.min(size - 1, from(times[i - 1]));
        const b = Math.max(a + 1, Math.min(size, from(times[i])));
        paint(a, b, grew / (b - a) / fine);
      }
      continue;
    }
    let last = { to: -1, value: 0 };
    for (let i = 0; i < times.length;) {
      const t = times[i];
      const a = from(t);
      let sum = 0;
      let n = 0;
      for (; i < times.length && from(times[i]) === a; i++, n++) sum += values[i];
      const b = to(t, a);
      if (unknown && (isLead(t) || isTail(t))) {
        leftOut++;
        continue;
      }
      const value = counted ? sum / ((b - a) * fine) : sum / n / (reading as { per: number }).per;
      if (last.to >= 0 && last.to < a) {
        const steps = (a - last.to) / parts;
        for (let s = last.to; s < a; s++) {
          if (!counted) missing[s] = 1;
          if (gapFill === "line" && !counted)
            rate[s] += last.value + ((value - last.value) * (Math.floor((s - last.to) / parts) + 1)) / (steps + 1);
        }
      }
      paint(a, b, value);
      last = { to: b, value };
    }
  }

  let gaps = 0;
  let longest = 0;
  for (let i = 0; i < size; i++) {
    const gap = (s: number) => s < size && (missing[s] || !known[s]);
    if (!gap(i)) continue;
    let b = i;
    while (gap(b)) b++;
    gaps++;
    longest = Math.max(longest, b - i);
    if (counted && gapFill === "line") {
      const [left, right] = [rate[i - 1] ?? 0, rate[b] ?? 0];
      for (let s = i; s < b; s++)
        rate[s] = left + ((right - left) * (Math.floor((s - i) / parts) + 1)) / ((b - i) / parts + 1);
    }
    i = b;
  }
  const kept = unknown ? rate.slice(leadParts, leadParts + steps * parts) : rate;
  return {
    start: unknown ? origin : counted && tail && !ends ? start - step : start,
    step: fine,
    rowSec: step,
    rate: kept,
    gaps: unknown ? Math.max(0, gaps - 2) : gaps,
    gapFill,
    longestGapSec: longest * fine,
    leftOut,
    clockChanges,
    ...sums(kept, fine),
  };
}

const NO_GAPS = { gaps: 0, longestGapSec: 0 };

function sums(rate: Float64Array, step: number): Pick<Curve, "total" | "peak" | "peakAt"> {
  let sum = 0;
  let peakAt = 0;
  for (let i = 0; i < rate.length; i++) {
    sum += rate[i];
    if (rate[i] > rate[peakAt]) peakAt = i;
  }
  return { total: sum * step, peak: rate[peakAt], peakAt };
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
