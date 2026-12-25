import {
  detectDecimal,
  detectDelimiter,
  isEmptyCell,
  isNumber,
  parseDate,
  parseMeasure,
  parseNumber,
  parseTime,
  rowReader,
  type Decimal,
  type TimeFormat,
} from "./cells";

// What a file's columns are: which holds the time, which the traffic, and what its numbers count. Everything here is a
// proposal the dialog shows and lets a person change. One rule: an answer is given only when the file says it in words
// (a unit, `as_rate()`, a statistic, a period) or can't be read another way. Everything else is a question (`TimeAsk`,
// `Column.decimalAsk`, a value column without a hint), asked with one of the file's own cells.

/** What the numbers say. `per`: over how many seconds one number counts ("requests per minute" is 60). */
export type Reading =
  | { kind: "rate"; per: number }
  /** Each row counts what came in its time: how long that is, the rows say. */
  | { kind: "count" }
  /** A counter that only grows: what counts is how much it grew. */
  | { kind: "total" }
  /** Each row is one request (an access log, an export of orders). */
  | { kind: "rows" };

export interface TimeAsk {
  /** Which of day and month comes first, or what a plain number counts. */
  what: "date" | "unit";
  /** The cell that can be read two ways. */
  example: string;
  /** Every answer gives the same curve, and only its dates differ: shown with an answer, not asked. */
  quiet: boolean;
}

export interface Column {
  index: number;
  /** The header's name, or "" when there's none. */
  name: string;
  /** A name shared with another column, or missing: the letter a spreadsheet would show tells them apart. */
  letter: string;
  numeric: boolean;
  decimal: Decimal;
  /** The cell with the highest number, as written: what the file is asked about. */
  example: string;
  /** A cell like "1,234", when nothing in the column says whether that is 1234 or 1.234. */
  decimalAsk?: string;
  /** Time formats this column's cells can be read as, best first. Empty: not a time. */
  times: TimeFormat[];
  timeAsk?: TimeAsk;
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
  /** Where the first data row starts in the text. */
  dataStart: number;
  columns: Column[];
  time: number;
  /** A column with the time of day, or the hour, beside a column with only the day. */
  clock?: { index: number; format: TimeFormat };
  /** A column with the end of each row's time. */
  end?: number;
  /** The column proposed as the traffic. Null: none looks like it. */
  value: number | null;
  /** Columns that together name a row's series (several rows share one time). */
  labels: number[];
  hints: Map<number, Hint>;
  /** The export says how long one row lasts. */
  periodSec?: number;
  /** The times are a place's own, without a zone: a clock change can be in them. */
  local: boolean;
}

export type Problem =
  "empty" | "oneColumn" | "noTimes" | "noNumbers" | "oneRow" | "sameTime" | "tooLong" | "manySeries" | "sideways";
export class TrafficError extends Error {
  readonly problem: Problem;
  constructor(problem: Problem) {
    super(problem);
    this.problem = problem;
  }
}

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
  if (more) {
    // The last rows for certain: a file of one day must not turn out to have two.
    const tail = text.length - ((read - start) / SAMPLE) * 200;
    for (const wanted of [text.length / 2, tail]) {
      const from = text.indexOf("\n", Math.max(read, Math.floor(wanted)));
      if (from < 0) break;
      const reader = rowReader(text, delimiter, from + 1);
      take(reader, wanted === tail ? 1000 : 200);
      read = reader.position();
    }
  }
  return { rows, head };
}

const letterOf = (index: number): string =>
  (index >= 26 ? letterOf(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + (index % 26));

const TIME_NAME = /time|date|stamp|bucket|\bbin\(|^ts$|^t$|hour|day|minute|elapsed|zeit|datum|uhr|fecha|hora|heure/i;
const DAY_NAME = /date|day|datum|tag\b|fecha|\bdía|\bdia\b|jour/i;
const ELAPSED_NAME = /elapsed|offset|since|second|\bsecs?\b/i;
const EPOCHS: readonly TimeFormat[] = ["s", "ms", "us", "ns"];

/** Plain numbers as times. Several formats: the file doesn't say which, so the first cell is the question. */
function numberFormats(cells: string[], name: string, decimal: Decimal): TimeFormat[] {
  const numbers = cells.map((c) => parseNumber(c, decimal)).filter((n) => !Number.isNaN(n));
  if (numbers.length < cells.length * 0.8 || new Set(numbers).size < Math.min(2, numbers.length)) return [];
  const low = numbers.reduce((a, b) => Math.min(a, b));
  const high = numbers.reduce((a, b) => Math.max(a, b));
  if (low < 0) return [];
  const named = TIME_NAME.test(name) || ELAPSED_NAME.test(name);
  const grows = numbers.every((n, i) => !i || n >= numbers[i - 1]);
  const inOrder = grows || numbers.every((n, i) => !i || n <= numbers[i - 1]);
  // Seconds between 1998 and 2103, and the finer units, a thousand times larger each. A shop's daily requests can be as
  // many, but they neither come in order nor are called a time.
  if (named || inOrder)
    for (const [i, format] of EPOCHS.entries()) {
      const unit = 1000 ** i;
      if (low >= 9e8 * unit && high < 4.2e9 * unit) return [format];
    }
  if (/milli|(?:_|\b)ms\b/i.test(name)) return ["elapsedMs"];
  if (/second|(?:_|\b)secs?\b|_s$|\(s\)/i.test(name)) return ["elapsed"];
  // A spreadsheet's day number: 30,000 is 1982, 60,000 is 2064, and a time of day is its fraction, a whole second.
  if (low > 30_000 && high < 60_000) {
    const whole = numbers.every((n) => Math.abs(n * 86_400 - Math.round(n * 86_400)) < 0.01);
    if (whole && (DAY_NAME.test(name) || cells.some((c) => /[.,]\d{3}/.test(c)))) return ["sheet"];
  }
  if (/(?:\b|_)(?:days?|tage?)(?:\b|_)/i.test(name)) return ["days"];
  if (/hour|stunde|\bheure|\bhora/i.test(name)) return ["hours"];
  if (/(?:\b|_)min(?:ute)?s?\b/i.test(name)) return ["minutes"];
  if (!named && !grows) return [];
  const units: TimeFormat[] = ["elapsed", "minutes", "hours", "days", "elapsedMs"];
  return low > 30_000 && high < 60_000 ? [...units, "sheet"] : units;
}

/** The ways a column of cells can be a time, best first, and what to ask when there are several. */
function timeFormats(cells: string[], name: string, decimal: Decimal): Pick<Column, "times" | "timeAsk"> {
  const filled = cells.filter((c) => !isEmptyCell(c));
  if (!filled.length) return { times: [] };
  const enough = (n: number) => n >= filled.length * 0.8;
  const dates = filled.flatMap((c) => parseDate(c, "dmy") ?? []);
  if (enough(dates.length)) {
    const pairs = dates.filter((d) => d.order);
    if (pairs.some((d) => d.order![0] > 12)) return { times: ["dmy"] };
    if (!pairs.length || pairs.some((d) => d.order![1] > 12)) return { times: ["mdy"] };
    // Dots are how day-first countries write a date.
    if (pairs.some((d) => d.written!.includes("."))) return { times: ["dmy"] };
    const either = pairs.find((d) => d.order![0] !== d.order![1]);
    if (!either) return { times: ["mdy"] };
    // One day either way: only its name depends on the answer.
    const days = new Set(pairs.map((d) => d.written));
    return {
      times: ["mdy", "dmy"],
      timeAsk: { what: "date", example: either.written!, quiet: days.size === 1 && pairs.length === dates.length },
    };
  }
  const clocks = filled.filter((c) => !Number.isNaN(parseTime(c, "clock", decimal)));
  if (enough(clocks.length)) return { times: ["clock"] };
  if (enough(filled.filter((c) => !Number.isNaN(parseTime(c, "compact", decimal))).length))
    return { times: ["compact"] };
  const times = numberFormats(filled, name, decimal);
  if (times.length < 2) return { times };
  const example = filled.find((c) => parseNumber(c, decimal) > 0) ?? filled[0];
  return { times, timeAsk: { what: "unit", example, quiet: false } };
}

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };
// "per" and the units as the spreadsheets of a few languages write them too: "pro Minute", "por hora", "par seconde".
const PER = String.raw`(?:\/\s*|(?:\b|_)(?:per|pro|por|par|al)[ _-]?)`;
const RATES: readonly (readonly [RegExp, number])[] = [
  [
    new RegExp(
      String.raw`${PER}s(?:e[ckg]\w*)?\b|persecond|\b(?:rps|qps|tps|mps|cps|ops|wps)\b|reqps|\bi?rate\(|as_rate`,
      "i",
    ),
    1,
  ],
  [new RegExp(String.raw`${PER}m(?:in\w*)?\b|perminute|\b(?:rpm|opm|cpm|tpm|epm)\b|reqpm`, "i"), 60],
  [new RegExp(String.raw`${PER}(?:h|hrs?|hours?|std|stunde|hora|heure|ora)\b|perhour|\brph\b`, "i"), 3600],
  [new RegExp(String.raw`${PER}(?:d|days?|tag|dia|día|jour|giorno)\b|perday`, "i"), 86_400],
];
const WINDOW = /(?:increase|count_over_time)\(.*\[(\d+)([smhd])\]/i;
/** What a request can be called. */
const TRAFFIC =
  "requests?|hits?|events?|calls?|orders?|visits?|messages?|invocations?|records?|rows?|logs?|transactions?|page ?views?";
/** "count", "count(*)", "Event count", "Count of records", "count_", "(Sum)". Not "request_count" or "RequestCount". */
const COUNT = new RegExp(
  String.raw`as_count\b|^count_?$|\bcount\(\*?\)|^(?:${TRAFFIC}) count$|^count of (?:${TRAFFIC})$|\(sum\)|\bnumber of (?:${TRAFFIC})|^anzahl\b`,
  "i",
);
/** A counter by its name. Nothing says that of "request_count": Google Cloud's counts each minute anew. */
const RUNNING = /_total\b|cumulative|running total/i;
/** Prometheus' own names for a histogram's count: its unit comes before. */
const HISTOGRAM = /_(?:seconds|bytes)_count\b/i;
const AVERAGE = /average|avg|mean|minimum|maximum|^p\d|percentile/i;
/** What one number of these measures isn't a request, whatever else the name says. */
const NOT_TRAFFIC = new RegExp(
  [
    "status|code|percent|pct|%|latency|duration|response.?time|processing.?time|time.?taken|bytes|size|length",
    "memory|usage|price|amount|revenue|cost",
    String.raw`(?:\b|_)(?:ratio|port|id|ids|cpu|mem|age|err|p\d\d|[45]xx)\b`,
    "errors?|fail",
    String.raw`^(?:index|row|year|month|week|weekday|day|hour|minute|second|#|no\.?)$`,
  ].join("|"),
  "i",
);
/** "orderId", "targetPort": words run together. */
const NOT_TRAFFIC_TAIL = /[a-z](?:Id|ID|Port)$/;
const NOT_TRAFFIC_UNIT = /^(?:%|ms|µs|us|ns|s|m|min|h|d|[kmgt]?i?(?:b|bit|byte)s?(?:\/s|ps)?|°c?)$/i;

/** A query without its filters and groups: `rate(http_requests_total{status="200"}[5m])` is about requests. */
const bare = (name: string) => name.replace(/\{[^}]*\}|\[[^\]]*\]|\b(?:by|without)\s*\([^)]*\)/gi, "");

export function isTraffic(name: string, unit: string): boolean {
  if (NOT_TRAFFIC_UNIT.test(unit)) return false;
  const words = bare(name);
  return HISTOGRAM.test(words) || !(NOT_TRAFFIC.test(words) || NOT_TRAFFIC_TAIL.test(words));
}

/** What a name or a unit says about its numbers, when it says one thing. `sign` is the part that says it. */
export function readingHint(name: string, unit: string): Hint | undefined {
  if (NOT_TRAFFIC_UNIT.test(unit)) return undefined;
  for (const words of [unit, name]) {
    const found = RATES.filter(([pattern]) => pattern.test(bare(words)));
    if (found.length > 1) return undefined;
    if (found.length) return { reading: { kind: "rate", per: found[0][1] }, sign: words };
  }
  const window = WINDOW.exec(name);
  if (window) return { reading: { kind: "rate", per: +window[1] * UNIT_SECONDS[window[2].toLowerCase()] }, sign: name };
  return COUNT.test(name) ? { reading: { kind: "count" }, sign: name } : undefined;
}

const PERIODS: Record<string, number> = { second: 1, sec: 1, minute: 60, min: 60, hour: 3600, hr: 3600, day: 86_400 };
const WORDS: Record<string, number> = { one: 1, five: 5, ten: 10, fifteen: 15, thirty: 30 };
/** "300", "5m", "5 minutes", "ONE_MINUTE". */
function periodOf(cell: string): number | undefined {
  const m = /^(\d+|[a-z]+)[\s_]*([a-z]*)$/i.exec(cell.trim());
  if (!m) return undefined;
  const n = WORDS[m[1].toLowerCase()] ?? Number(m[1]);
  const unit = m[2].toLowerCase();
  const seconds = n * (unit ? (UNIT_SECONDS[unit] ?? PERIODS[unit.replace(/s$/, "")] ?? NaN) : 1);
  return seconds > 0 ? seconds : undefined;
}

/** How likely a column is the traffic, by its name and unit: exports often carry errors and latency beside it. */
function trafficScore(name: string, unit: string): number {
  let score = 0;
  if (/req|rps|qps|hits|traffic|throughput|invocation|visit|call|message|order|event/i.test(name)) score += 4;
  if (/count|sum|total|rate|number/i.test(name)) score += 1;
  if (/\/\s*(?:s|m|h|sec|min)/i.test(unit) || /^(?:rps|req)/i.test(unit)) score += 4;
  return score;
}

/** Whether a column only grows, apart from restarts, within each of the file's series; and by how many steps. */
function growth(body: string[][], series: string[], index: number, decimal: Decimal) {
  const last = new Map<string, number>();
  let falls = 0;
  let rises = 0;
  for (const [i, row] of body.entries()) {
    const value = parseNumber(row[index] ?? "", decimal);
    if (Number.isNaN(value)) continue;
    const before = last.get(series[i]);
    if (before !== undefined && value < before) falls++;
    if (before !== undefined && value > before) rises++;
    last.set(series[i], value);
  }
  return { grows: falls <= body.length * 0.05, falls, rises };
}
/** A count that has only risen this many times in a row may as well be a running total. */
const SUSPICIOUS_RISES = 8;

/** Whether a cell can be a time by itself, or a plain number that may be one. */
const timeLike = (cell: string) =>
  !isEmptyCell(cell) && (!!parseDate(cell, "dmy") || parseTime(cell, "clock", ".") >= 0 || isNumber(cell));
/** A cell that is a moment whatever its column is called. */
const isMoment = (cell: string) => !!parseDate(cell, "dmy") || /^1\d{9}(?:\d{3})?(?:\.\d+)?$/.test(cell.trim());

/** Which rows are data, and the first of them. Reports start with rows of names and values instead. */
function findData(rows: { cells: string[] }[], head: number) {
  const beside = (cells: string[], is: (cell: string) => boolean) =>
    cells.some((c, i) => timeLike(c) && cells.some((v, j) => j !== i && is(v)));
  // A time and, in another cell, a number; else a log: rows with a moment and no number at all.
  for (const isData of [(cells: string[]) => beside(cells, isNumber), (cells: string[]) => cells.some(isMoment)]) {
    const data = rows.map((r) => isData(r.cells));
    for (let i = 0; i < head; i++) {
      if (!data[i]) continue;
      const next = data.slice(i, Math.min(head, i + 12));
      if (next.filter(Boolean).length * 2 >= next.length) return { data, first: i };
    }
  }
  return undefined;
}

export function readLayout(text: string): Layout {
  if (!text.trim()) throw new TrafficError("empty");
  const { delimiter, start } = detectDelimiter(text);
  const { rows, head } = sample(text, delimiter, start);
  // One row per series, with the times beside each other: no column holds them.
  const across = ({ cells }: { cells: string[] }) => {
    const times = cells.filter((c) => !!parseDate(c, "dmy")).length;
    return times > 2 && times >= cells.length * 0.6;
  };
  const times = rows.slice(0, 20).findIndex(across);
  if (times >= 0 && rows[times + 1] && !across(rows[times + 1])) throw new TrafficError("sideways");
  const found = findData(rows, head);
  if (!found) {
    const cells = rows.flatMap((r) => r.cells);
    if (rows.every((r) => r.cells.length < 2)) throw new TrafficError("oneColumn");
    throw new TrafficError(cells.some(isNumber) ? "noTimes" : "noNumbers");
  }
  const { data, first } = found;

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
  const PERIOD = /^(?:period|granularity|interval|resolution)/i;
  const periods = told(PERIOD);
  let periodSec = periods && periodOf(periods[1]);

  const units: string[] = [];
  const columns: Column[] = [];
  for (let index = 0; index < width; index++) {
    const cells = body.map((row) => row[index] ?? "");
    const filled = cells.filter((c) => !isEmptyCell(c));
    const name = (names[index] ?? "").trim();
    const { decimal, unsure } = detectDecimal(filled);
    const measures = filled.map((c) => parseMeasure(c, decimal)).filter((m) => !Number.isNaN(m.value));
    const numeric = measures.length > 0 && measures.length >= filled.length * 0.8;
    // Numbers in two units can't be read as one.
    const said = new Set(measures.map((m) => m.unit).filter(Boolean));
    units.push(numeric && said.size === 1 ? [...said][0] : "");
    let [most, example] = [-Infinity, ""];
    if (numeric)
      for (const cell of filled) {
        const n = parseNumber(cell, decimal);
        if (n > most) [most, example] = [n, cell.trim()];
      }
    const times = timeFormats(cells, name, decimal);
    columns.push({
      index,
      name,
      letter: letterOf(index),
      numeric: numeric && !times.times.some((f) => f === "dmy" || f === "mdy"),
      decimal,
      example,
      decimalAsk: numeric ? unsure : undefined,
      ...times,
      texts: numeric ? 0 : new Set(filled).size,
    });
    // A column of its own says how long each row is.
    if (!periodSec && numeric && /^(?:period|granularity|interval)/i.test(name) && new Set(filled).size === 1)
      periodSec = periodOf(filled[0]);
  }

  const isDate = (c: Column) => ["dmy", "mdy", "compact"].includes(c.times[0]);
  const isEpoch = (c: Column) => EPOCHS.includes(c.times[0]);
  const isNamed = (c: Column) => TIME_NAME.test(c.name) || ELAPSED_NAME.test(c.name);
  const isEnd = (c: Column) => /(?:^|[^a-z])end|End[A-Z]|^to$/.test(c.name) || /^end/i.test(c.name);
  const candidates = [
    ...columns.filter((c) => c.times.length && !isEnd(c)),
    ...columns.filter((c) => c.times.length && isEnd(c)),
  ];
  const distinct = (c: Column) => new Set(body.slice(0, 50).map((row) => row[c.index])).size > 1;
  const time =
    candidates.find((c) => isDate(c) && distinct(c)) ??
    candidates.find(isDate) ??
    candidates.find((c) => isEpoch(c) && isNamed(c)) ??
    candidates.find((c) => c.times[0] === "clock") ??
    candidates.find(isNamed) ??
    candidates.find(isEpoch) ??
    candidates[0];
  if (!time) throw new TrafficError("noTimes");
  // Days without a time of day, and the clock or the hour in a column of its own.
  const dayOnly =
    isDate(time) &&
    body.every((row) => {
      const cell = (row[time.index] ?? "").trim();
      return time.times[0] === "compact" ? cell.length === 8 : !parseDate(cell, "dmy")?.timed;
    });
  const beside = dayOnly
    ? columns.find(
        (c) =>
          c !== time &&
          (c.times[0] === "clock" || (/^(?:hour|stunde|hora|heure)/i.test(c.name) && c.times[0] === "hours")),
      )
    : undefined;
  const clock = beside && { index: beside.index, format: beside.times[0] };
  const end = columns.find((c) => c !== time && isEnd(c) && c.times[0] && c.times[0] === time.times[0]);

  const { hints, scores } = findTraffic({ columns, units, body, stats, periodSec });
  const values = columns.filter(
    (c) =>
      c.numeric &&
      c !== time &&
      c !== beside &&
      c !== end &&
      scores[c.index] > -Infinity &&
      !isDate(c) &&
      !(isEpoch(c) && isNamed(c)),
  );
  const value = values.length ? values.reduce((a, b) => (scores[b.index] > scores[a.index] ? b : a)) : undefined;

  // Several rows for one time, told apart by text: one row per series ("long" files).
  const stamps = body.map((row) => `${row[time.index]} ${beside ? row[beside.index] : ""}`);
  const repeated = !!value && new Set(stamps).size < stamps.length * 0.9;
  const labels = repeated
    ? columns
        .filter((c) => c !== time && c !== beside && !c.numeric && c.texts > 1 && c.texts < body.length * 0.9)
        .filter((c) => !isDate(c) && c.times[0] !== "clock")
        .map((c) => c.index)
    : [];
  const written = time.times[0] === "sheet" || isDate(time);
  return {
    delimiter,
    dataStart: first ? rows[first - 1].at : start,
    columns,
    time: time.index,
    clock,
    end: end?.index,
    value: value?.index ?? null,
    labels,
    hints,
    periodSec,
    local:
      written &&
      !/\b(?:utc|gmt)\b|utc$/i.test(time.name) &&
      !body.some(
        (row) => parseDate(row[time.index] ?? "", "dmy")?.offset !== undefined || /Z\s*$/.test(row[time.index] ?? ""),
      ),
  };
}

/** Which columns can be the traffic, and what the file says each counts. */
function findTraffic({
  columns,
  units,
  body,
  stats,
  periodSec,
}: {
  columns: Column[];
  units: string[];
  body: string[][];
  stats: string[] | undefined;
  periodSec: number | undefined;
}) {
  const hints = new Map<number, Hint>();
  const names = columns.map((c) => c.name);
  /** The one text a column repeats: in a file with a row per series, it can name the number beside it. */
  const repeats = columns.map((c) => (c.texts === 1 && !c.times.length ? (body[0][c.index] ?? "").trim() : ""));
  /** A `_count` with its histogram's `_sum` or buckets beside it, or named as Prometheus names one. */
  const histogram = (name: string) =>
    HISTOGRAM.test(name) ||
    (/_count$/.test(name) && ["_sum", "_bucket"].some((tail) => names.includes(name.replace(/_count$/, tail))));
  const texts = columns.filter((c) => c.texts > 1 && !c.times.length);
  const series = body.map((row) => texts.map((c) => row[c.index]).join("\n"));
  const scores = columns.map(({ index, name, numeric, decimal }) => {
    if (!numeric) return -Infinity;
    const unit = units[index];
    const stat = (stats?.[index] ?? stats?.[1] ?? "").trim();
    const { grows, falls, rises } = growth(body, series, index, decimal);
    const suspicious = !falls && rises >= SUSPICIOUS_RISES;
    const told = [name, ...repeats].filter(Boolean);
    const counter = told.find((c) => RUNNING.test(c) || histogram(c));
    // A rate or a count of a counter names the counter too: "rate(http_requests_total[5m])".
    let hint = told.map((c, i) => readingHint(c, i ? "" : unit)).find(Boolean) ?? readingHint("", unit);
    if (!hint && counter && grows) hint = { reading: { kind: "total" }, sign: counter };
    if (stat && hint?.reading.kind !== "rate")
      hint = /^(?:sum|samplecount|sample count|n)$/i.test(stat)
        ? { reading: { kind: "count" }, sign: stat }
        : undefined;
    if (!hint && !stat && !counter && periodSec && !AVERAGE.test(name) && /request|hits|count|invocations/i.test(name))
      hint = { reading: { kind: "count" }, sign: name };
    if (hint?.reading.kind === "count" && suspicious) hint = undefined;
    if (hint) hints.set(index, hint);
    if (!(isTraffic(name, unit) || histogram(name)) || /_(?:sum|bucket)$/.test(name)) return -Infinity;
    // A column that names itself traffic wins, then the one with more in it.
    const values = body.map((row) => parseNumber(row[index] ?? "", decimal)).filter((n) => !Number.isNaN(n));
    return (
      trafficScore(name, unit) +
      (values.length / Math.max(1, body.length)) * 2 +
      (values.some((n) => n) ? 1 : 0) +
      (histogram(name) ? 4 : 0)
    );
  });
  return { hints, scores };
}

/** The clock the file's own times show, as seconds east of UTC, so 19:40 in the file reads 19:40 here. */
export function clockOffset(text: string, layout: Layout, time: number, format: TimeFormat): number {
  const reader = rowReader(text, layout.delimiter, layout.dataStart);
  for (let i = 0; i < 20; i++) {
    const cells = reader.next();
    if (!cells) break;
    const date = parseDate(cells[time] ?? "", format === "dmy" ? "dmy" : "mdy");
    if (date) return date.offset ?? 0;
  }
  return 0;
}
