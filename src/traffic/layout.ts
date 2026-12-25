import {
  detectDecimal,
  detectDelimiter,
  isEmptyCell,
  parseDate,
  parseMeasure,
  parseNumber,
  parseTime,
  rowReader,
  zoneOffset,
  type Decimal,
  type TimeFormat,
} from "./cells";

// What a file's columns are: which holds the time, which the traffic, and what its numbers count. Everything here is a
// proposal the dialog shows and lets a person change; nothing depends on one vendor's names.

/** What the numbers say. `per`: over how many seconds one number counts ("requests per minute" is 60). */
export type Reading =
  | { kind: "rate"; per: number }
  /** Each row counts what came since the row before: how long that is, the rows say. */
  | { kind: "count" }
  /** A counter that only grows: what counts is how much it grew. */
  | { kind: "total" };

export interface Column {
  index: number;
  /** The header's name, or "" when there's none. */
  name: string;
  /** A name shared with another column, or missing: the letter a spreadsheet would show tells them apart. */
  letter: string;
  numeric: boolean;
  /** Time formats this column's cells can be read as, best first. Empty: not a time. */
  times: TimeFormat[];
  /** Different texts seen, for a column that may name the series of its row. */
  texts: number;
}

export interface Hint {
  reading: Reading;
  /** What in the file says so, quoted to the person: "req/s", "Sum", "count(*)". */
  sign: string;
}

export interface Layout {
  delimiter: string;
  decimal: Decimal;
  /** "1,234" could be 1234 or 1.234, and nothing in the file says which. */
  decimalUnsure: boolean;
  /** Where the first data row starts in the text. */
  dataStart: number;
  columns: Column[];
  time: number;
  /** The column proposed as the traffic. */
  value: number;
  /** Columns that together name a row's series (several rows share one time). */
  labels: number[];
  hints: Map<number, Hint>;
  /** The export says how long one row lasts. */
  periodSec?: number;
}

export type Problem =
  "empty" | "oneColumn" | "noTimes" | "noNumbers" | "oneRow" | "sameTime" | "tooLong" | "manySeries";
export class TrafficError extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem);
    this.problem = problem;
  }
}

const isNumber = (cell: string, decimal: Decimal) => !Number.isNaN(parseNumber(cell, decimal));

const SAMPLE = 1000;
export const MAX_COLUMNS = 400;

/** The start of the file, and a little of its middle and end: a column can be empty for the first hours. */
function sample(text: string, delimiter: string, start: number) {
  const rows: { at: number; cells: string[] }[] = [];
  const take = (reader: ReturnType<typeof rowReader>, count: number) => {
    for (let i = 0; i < count; i++) {
      const cells = reader.next();
      if (!cells) return false;
      rows.push({ at: reader.position(), cells: cells.length > MAX_COLUMNS ? cells.slice(0, MAX_COLUMNS) : cells });
    }
    return true;
  };
  const first = rowReader(text, delimiter, start);
  const more = take(first, SAMPLE);
  const head = rows.length;
  let read = first.position();
  if (more)
    for (const share of [0.5, 0.97]) {
      const from = text.indexOf("\n", Math.max(read, Math.floor(text.length * share)));
      if (from < 0) break;
      const reader = rowReader(text, delimiter, from + 1);
      take(reader, 200);
      read = reader.position();
    }
  return { rows, head };
}

const letterOf = (index: number): string =>
  (index >= 26 ? letterOf(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + (index % 26));

const TIME_NAME = /time|date|stamp|bucket|\bbin\(|^ts$|^t$|hour|day|minute|elapsed|zeit|datum|uhr|fecha|hora|heure/i;
const ELAPSED_NAME = /elapsed|offset|since|second|\bsecs?\b/i;

/** The ways a column of cells can be a time, best first. */
function timeFormats(cells: string[], name: string, decimal: Decimal): TimeFormat[] {
  const filled = cells.filter((c) => !isEmptyCell(c));
  if (!filled.length) return [];
  const enough = (n: number) => n >= filled.length * 0.8;
  const dates = filled.map((c) => parseDate(c, "dmy"));
  if (enough(dates.filter(Boolean).length)) {
    const pairs = dates.flatMap((d) => (d?.order ? [d.order] : []));
    if (!pairs.length) return ["mdy"];
    if (pairs.some(([a]) => a > 12)) return ["dmy", "mdy"];
    if (pairs.some(([, b]) => b > 12)) return ["mdy", "dmy"];
    // Dots are a day-first habit. Else the reading that keeps the rows closer together: 01/06 and 02/06 are two days
    // in June, not the first of January and of February.
    if (filled.some((c) => /^\d{1,2}\.\d{1,2}\./.test(c.trim()))) return ["dmy", "mdy"];
    const span = (order: "dmy" | "mdy") => {
      const t = filled.map((c) => parseTime(c, order, decimal)).filter((n) => !Number.isNaN(n));
      return Math.max(...t) - Math.min(...t);
    };
    return span("dmy") < span("mdy") ? ["dmy", "mdy"] : ["mdy", "dmy"];
  }
  if (enough(filled.filter((c) => !Number.isNaN(parseTime(c, "clock", decimal))).length)) return ["clock"];
  const numbers = filled.map((c) => parseNumber(c, decimal)).filter((n) => !Number.isNaN(n));
  if (!enough(numbers.length) || new Set(numbers).size < Math.min(2, numbers.length)) return [];
  const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
  if (low < 0) return [];
  // Between 1973 and 5138 for seconds; the finer units are a thousand times larger each.
  if (low >= 1e8 && high < 1e11) return ["s", "elapsed"];
  if (low >= 1e11 && high < 1e14) return ["ms", "elapsed"];
  if (low >= 1e14 && high < 1e17) return ["us"];
  if (low >= 1e17) return ["ns"];
  const named = TIME_NAME.test(name) || ELAPSED_NAME.test(name);
  const grows = numbers.every((n, i) => !i || n >= numbers[i - 1]);
  if (!named && !grows) return [];
  // A spreadsheet's day number: 30,000 is 1982, 60,000 is 2064, and a time of day is its fraction.
  if (low > 30_000 && high < 60_000 && numbers.some((n) => n % 1)) return ["sheet", "elapsed", "minutes"];
  const minutes = /min/i.test(name);
  return minutes ? ["minutes", "elapsed", "sheet"] : ["elapsed", "minutes", "sheet"];
}

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };
// "per" and the units as the spreadsheets of a few languages write them too: "pro Minute", "por hora", "par seconde".
const PER = String.raw`(?:\/\s*|(?:\b|_)(?:per|pro|por|par|al)[ _-]?)`;
const SECOND = new RegExp(
  String.raw`${PER}s(?:e[ckg]\w*)?\b|persecond|\b(?:rps|qps|tps|mps|cps|ops|iops|wps)\b|reqps|\bi?rate\(|as_rate`,
  "i",
);
const MINUTE = new RegExp(String.raw`${PER}m(?:in\w*)?\b|perminute|\b(?:rpm|opm|cpm|tpm|epm)\b|reqpm`, "i");
const HOUR = new RegExp(String.raw`${PER}(?:h|hrs?|hours?|std|stunde|hora|heure|ora)\b|perhour|\brph\b`, "i");
const DAY = new RegExp(String.raw`${PER}(?:d|days?|tag|dia|día|jour|giorno)\b|perday`, "i");
const WINDOW = /(?:increase|delta|count_over_time|sum_over_time)\(.*\[(\d+)([smhd])\]/i;
const COUNT =
  /as_count|\bcount(?:\b|_)|(?:^|[a-z])Count\b|\bhits\b|invocations|\bnumber of\b|numberof|\bsum\b|anzahl|\bn\b/i;
const RUNNING = /_total\b|(?<!as)_count\b|cumulative|running total/i;
const AVERAGE = /average|avg|mean|minimum|maximum|^p\d|percentile/i;

/** What a name or a unit says about its numbers. `sign` is the part that says it. */
export function readingHint(name: string, unit: string): Hint | undefined {
  const words = `${unit} ${name}`;
  for (const [pattern, per] of [
    [SECOND, 1],
    [MINUTE, 60],
    [HOUR, 3600],
    [DAY, 86_400],
  ] as const) {
    const m = pattern.exec(words);
    if (m) return { reading: { kind: "rate", per }, sign: pattern.test(unit) ? unit : name };
  }
  const window = WINDOW.exec(name);
  if (window) return { reading: { kind: "rate", per: +window[1] * UNIT_SECONDS[window[2].toLowerCase()] }, sign: name };
  if (COUNT.test(name) && !RUNNING.test(name)) return { reading: { kind: "count" }, sign: name };
  return undefined;
}

const PERIODS: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86_400 };
const WORDS: Record<string, number> = { one: 1, five: 5, ten: 10, fifteen: 15, thirty: 30 };
/** "300", "5m", "5 minutes", "ONE_MINUTE". */
function periodOf(cell: string): number | undefined {
  const m = /^(\d+|[a-z]+)[\s_]*([a-z]*)$/i.exec(cell.trim());
  if (!m) return undefined;
  const n = WORDS[m[1].toLowerCase()] ?? Number(m[1]);
  const unit = m[2].toLowerCase().replace(/s$/, "");
  const seconds = n * (unit ? (PERIODS[unit] ?? UNIT_SECONDS[unit[0]] ?? NaN) : 1);
  return seconds > 0 ? seconds : undefined;
}

/** How likely a column is the traffic, by its name and unit: exports often carry errors and latency beside it. */
function trafficScore(name: string, unit: string): number {
  let score = 0;
  if (/req|rps|qps|hits|traffic|throughput|invocation|visit|call|message|order|event/i.test(name)) score += 4;
  if (/count|sum|total|rate|number/i.test(name)) score += 1;
  if (/\/\s*(?:s|m|h|sec|min)/i.test(unit) || /^(?:rps|req)/i.test(unit)) score += 4;
  if (/err|fail|latency|duration|response.?time|percent|pct|ratio|cpu|mem|byte|size|[45]xx|\bp\d\d|%|age/i.test(name))
    score -= 6;
  if (/^(?:%|ms|µs|us|ns|s|min|[kmgt]?i?b(?:ytes?|its?)?(?:\/s)?|°c?)$/i.test(unit)) score -= 6;
  if (/^(?:id|index|row|#|no\.?)$/i.test(name)) score -= 4;
  return score;
}

/** Whether a column only grows, apart from restarts, within each of the file's series. */
function neverFalls(body: string[][], index: number, decimal: Decimal): boolean {
  const last = new Map<string, number>();
  let falls = 0;
  for (const row of body) {
    const value = parseNumber(row[index] ?? "", decimal);
    if (Number.isNaN(value)) continue;
    const series = row
      .filter((c, i) => i !== index && Number.isNaN(parseNumber(c, decimal)) && !parseDate(c, "dmy"))
      .join("\n");
    if (value < (last.get(series) ?? 0)) falls++;
    last.set(series, value);
  }
  return falls <= body.length * 0.05;
}

export function readLayout(text: string): Layout {
  if (!text.trim()) throw new TrafficError("empty");
  const { delimiter, start } = detectDelimiter(text);
  const { rows, head } = sample(text, delimiter, start);
  const { decimal, unsure } = detectDecimal(
    rows.flatMap((r) => r.cells),
    delimiter,
  );
  const timeLike = (cell: string) => {
    if (isEmptyCell(cell)) return false;
    if (parseDate(cell, "dmy") || parseTime(cell, "clock", decimal) >= 0) return true;
    return parseNumber(cell, decimal) >= 0;
  };
  // A data row has a time and, in another cell, a number. Reports start with rows of names and values instead.
  const isData = (cells: string[]) =>
    cells.some((c, i) => timeLike(c) && cells.some((v, j) => j !== i && isNumber(v, decimal)));
  const data = rows.map((r) => isData(r.cells));
  let first = -1;
  for (let i = 0; i < head && first < 0; i++) {
    if (!data[i]) continue;
    const next = data.slice(i, Math.min(head, i + 12));
    if (next.filter(Boolean).length * 2 >= next.length) first = i;
  }
  if (first < 0) {
    const cells = rows.flatMap((r) => r.cells);
    if (rows.every((r) => r.cells.length < 2)) throw new TrafficError("oneColumn");
    throw new TrafficError(cells.some((c) => isNumber(c, decimal)) ? "noTimes" : "noNumbers");
  }

  const body = rows.filter((_, i) => i >= first && data[i]).map((r) => r.cells);
  const width = body.reduce((max, cells) => Math.max(max, cells.length), 0);
  const before = rows.slice(0, first).map((r) => r.cells);
  // The row above the data names it, unless it's one of the report's own "Period, 300" rows.
  const last = before.at(-1);
  const isHeader = !!last && last.length >= Math.min(2, width) && last.every((c) => !c.trim() || Number.isNaN(+c));
  const about = isHeader ? before.slice(0, -1) : before;
  const told = (pattern: RegExp) => about.find((cells) => cells.length > 1 && pattern.test(cells[0].trim()));
  const names = isHeader ? last : (told(/^(?:full )?label$|^metric ?name$|^name$/i) ?? []);
  const stats = told(/^stat(?:istic)?s?$/i);
  const periods = told(/^(?:period|granularity|interval|resolution)/i);
  const periodSec = periods && periodOf(periods[1]);

  const columns: Column[] = [];
  const hints = new Map<number, Hint>();
  const scores: number[] = [];
  for (let index = 0; index < width; index++) {
    const cells = body.map((row) => row[index] ?? "");
    const filled = cells.filter((c) => !isEmptyCell(c));
    const name = (names[index] ?? "").trim();
    const measures = filled.map((c) => parseMeasure(c, decimal)).filter((m) => !Number.isNaN(m.value));
    const numeric = measures.length > 0 && measures.length >= filled.length * 0.8;
    const unit = numeric ? (measures.find((m) => m.unit)?.unit ?? "") : "";
    columns.push({
      index,
      name,
      letter: letterOf(index),
      numeric,
      times: timeFormats(cells, name, decimal),
      texts: numeric ? 0 : new Set(filled).size,
    });
    const stat = (stats?.[index] ?? stats?.[1] ?? "").trim();
    let hint = readingHint(name, unit);
    if (!hint && /^(?:sum|samplecount|sample count|n)$/i.test(stat)) hint = { reading: { kind: "count" }, sign: stat };
    if (!hint && periodSec && !stat && !AVERAGE.test(name) && /request|hits|count/i.test(name))
      hint = { reading: { kind: "count" }, sign: name };
    if (numeric && hint) hints.set(index, hint);
    if (numeric && !hints.has(index)) {
      // In a file with a row per series, a text beside the number names it.
      const said = [name, ...(body[0] ?? []).filter((c, i) => i !== index && !isNumber(c, decimal))];
      const beside = said.map((c) => readingHint(c, "")).find(Boolean);
      const counter = said.find((c) => RUNNING.test(c));
      if (beside) hints.set(index, beside);
      else if (counter && neverFalls(body, index, decimal))
        hints.set(index, { reading: { kind: "total" }, sign: counter });
    }
    // A column that names itself traffic wins, then the one with more in it.
    scores.push(
      numeric
        ? trafficScore(name, unit) +
            (filled.length / Math.max(1, body.length)) * 2 +
            (measures.some((m) => m.value) ? 1 : 0)
        : -Infinity,
    );
  }

  const isDate = (c: Column) => c.times[0] === "dmy" || c.times[0] === "mdy";
  const isEpoch = (c: Column) => ["s", "ms", "us", "ns"].includes(c.times[0]);
  const candidates = columns.filter((c) => c.times.length);
  const time =
    candidates.find((c) => isDate(c) && c.texts > 1) ??
    candidates.find(isDate) ??
    candidates.find(isEpoch) ??
    candidates.find((c) => c.times[0] === "clock") ??
    candidates.find((c) => TIME_NAME.test(c.name) || ELAPSED_NAME.test(c.name)) ??
    candidates[0];
  if (!time) throw new TrafficError("noTimes");
  const values = columns.filter((c) => c.numeric && c !== time);
  if (!values.length) throw new TrafficError("noNumbers");
  const value = values.reduce((best, c) => (scores[c.index] > scores[best.index] ? c : best));

  // Several rows for one time, told apart by text: one row per series ("long" files).
  const stamps = body.map((row) => row[time.index]);
  const repeated = new Set(stamps).size < stamps.length * 0.9;
  const labels = repeated
    ? columns
        .filter((c) => c !== time && !c.numeric && c.texts > 1 && c.texts < body.length * 0.9 && !isDate(c))
        .map((c) => c.index)
    : [];
  return {
    delimiter,
    decimal,
    decimalUnsure:
      unsure &&
      body.some((row) => {
        const cell = row[value.index] ?? "";
        return /\d/.test(cell) && parseNumber(cell, ".") !== parseNumber(cell, ",");
      }),
    dataStart: first ? rows[first - 1].at : start,
    columns,
    time: time.index,
    value: value.index,
    labels,
    hints,
    periodSec,
  };
}

/** The clock the file's own times show, as seconds east of UTC, so 19:40 in the file reads 19:40 here. */
export function clockOffset(text: string, layout: Layout, time: number): number {
  const cells = rowReader(text, layout.delimiter, layout.dataStart).next();
  return zoneOffset(parseDate(cells?.[time] ?? "", "dmy")?.zone) ?? 0;
}
