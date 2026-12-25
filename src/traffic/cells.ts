// The cells of a CSV file: its text, its separator, and what one cell says as a number or a time. Pure, no DOM.
// The layouts this copes with, and where each is documented: docs/research/traffic-csv.md.

/** A byte order mark decides; without one, UTF-8, or Windows-1252 when the bytes aren't valid UTF-8 (older Excel). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** A quoted cell may hold line breaks, but a stray quote must not swallow the rest of the file. */
const MAX_QUOTED = 20_000;

/** Reads one row of cells after another. Blank lines are skipped. */
export function rowReader(text: string, delimiter: string, start = 0) {
  const lineBreak = text.includes("\n") ? "\n" : "\r";
  let at = start;
  const line = (from: number): [end: number, next: number] => {
    const i = text.indexOf(lineBreak, from);
    return i < 0 ? [text.length, text.length] : [i > from && text[i - 1] === "\r" ? i - 1 : i, i + 1];
  };
  return {
    /** Where the next row starts. */
    position: () => at,
    next(): string[] | undefined {
      while (at < text.length) {
        const from = at;
        let [end, next] = line(from);
        at = next;
        let row = text.slice(from, end);
        if (!row.trim()) continue;
        if (!row.includes('"')) return row.split(delimiter);
        // An open quote: the row goes on in the next line.
        const [firstEnd, firstNext] = [end, next];
        while (oddQuotes(row) && next < text.length && end - from < MAX_QUOTED) {
          [end, next] = line(next);
          row = text.slice(from, end);
        }
        if (oddQuotes(row)) [end, next] = [firstEnd, firstNext];
        at = next;
        return splitQuoted(text.slice(from, end), delimiter);
      }
      return undefined;
    },
  };
}

function oddQuotes(s: string): boolean {
  let odd = false;
  for (let i = s.indexOf('"'); i >= 0; i = s.indexOf('"', i + 1)) odd = !odd;
  return odd;
}

function splitQuoted(row: string, delimiter: string): string[] {
  const cells: string[] = [];
  let at = 0;
  for (;;) {
    let i = at;
    while (row[i] === " " && delimiter !== " ") i++;
    if (row[i] === '"') {
      let cell = "";
      let from = i + 1;
      let end: number;
      for (;;) {
        end = row.indexOf('"', from);
        if (end < 0) end = row.length;
        cell += row.slice(from, end);
        if (row[end + 1] !== '"') break;
        cell += '"';
        from = end + 2;
      }
      const stop = row.indexOf(delimiter, end + 1);
      cells.push(cell);
      if (stop < 0) return cells;
      at = stop + 1;
    } else {
      const stop = row.indexOf(delimiter, at);
      cells.push(stop < 0 ? row.slice(at) : row.slice(at, stop));
      if (stop < 0) return cells;
      at = stop + 1;
    }
  }
}

/** The separator most lines agree on. A decimal comma makes commas look regular too, so commas come last. */
export function detectDelimiter(text: string): { delimiter: string; start: number } {
  const told = /^sep=(.)\r?\n/i.exec(text.slice(0, 20));
  if (told) return { delimiter: told[1], start: told[0].length };
  let best = { delimiter: ",", share: 0 };
  for (const delimiter of ["\t", ";", "|", ","]) {
    const reader = rowReader(text.slice(0, 200_000), delimiter);
    const widths = new Map<number, number>();
    let rows = 0;
    for (let row = reader.next(); row && rows < 100; row = reader.next(), rows++)
      if (row.length > 1) widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
    const share = rows ? Math.max(0, ...widths.values()) / rows : 0;
    if (share > best.share + 0.1) best = { delimiter, share };
  }
  return { delimiter: best.delimiter, start: 0 };
}

export type Decimal = "." | ",";

const EMPTY = /^(?:|-+|–|null|nil|none|nan|n\/?a|undefined|#n\/a|[-+]?inf(?:inity)?)$/i;
export const isEmptyCell = (cell: string) => EMPTY.test(cell.trim());

const NUMBER = /^([-+−]?)((?:\d[\d.,'’\s]*)|[.,]\d+)(?:[eE]([-+]?\d+))?(.*)$/;
/** Thousands in groups of three: "1,234,567", "1.234.567", "1 234 567". */
const GROUPED = /^\d{1,3}(?:([.,'’\s])\d{3})(?:\1\d{3})*$/;
/** What a request's unit starts with, after a scale: "K/s", "Kreq/s", "M rps". */
const REQUESTS = String.raw`(?:req|requests?|rp[smh]|q(?:ps|uer)|ops|tps|hits?|calls?|events?|msgs?|messages?)`;
/**
 * Short numbers: "1.25 K req/s", "2.4K/s", "3 Mil", "1.2k". Not "MB" or "ms". A B or a G is a billion only before
 * requests: "5 B" and "5 B/s" are bytes.
 */
const SCALE = new RegExp(
  String.raw`^(?:(k|K|Mil|M|Bil|Tri|T)(?=$|\s|\/|${REQUESTS}\b|${REQUESTS}\/)|(B|G)(?=\s*${REQUESTS}(?:\b|\/)))\s*`,
);
const SCALES: Record<string, number> = {
  k: 1e3,
  K: 1e3,
  M: 1e6,
  Mil: 1e6,
  B: 1e9,
  G: 1e9,
  Bil: 1e9,
  T: 1e12,
  Tri: 1e12,
};
/** "0x10" is an address or an id. */
const LITERAL = /^\s*0[xob]/i;

/** A cell's number and the unit after it, if any. NaN when it isn't one. */
export function parseMeasure(cell: string, decimal: Decimal): { value: number; unit: string } {
  const quick = plain(cell, decimal);
  if (quick === quick) return { value: quick, unit: "" };
  const none = { value: NaN, unit: "" };
  const m = NUMBER.exec(cell.trim());
  if (!m || LITERAL.test(cell)) return none;
  const digits = m[2].trim();
  const at = digits.lastIndexOf(decimal);
  let whole = digits;
  let fraction = "";
  if (at >= 0) {
    // Two decimal signs aren't a number: "30.05.2024", or a time.
    if (digits.indexOf(decimal) !== at) return none;
    whole = digits.slice(0, at);
    fraction = digits.slice(at + 1);
    if (fraction && !/^\d+$/.test(fraction)) return none;
  }
  if (whole && !/^\d+$/.test(whole) && !GROUPED.test(whole)) return none;
  let unit = m[4].trim();
  let scale = 1;
  const short = SCALE.exec(unit);
  if (short) {
    scale = SCALES[short[1] ?? short[2]];
    unit = unit.slice(short[0].length);
  }
  if (unit.length > 24 || (unit && !/^[%\p{L}µ/][\p{L}\p{N}%/ ._²-]*$/u.test(unit))) return none;
  const value = Number(`${whole.replace(/\D/g, "") || 0}.${fraction || 0}e${m[3] ?? 0}`) * scale;
  return { value: m[1] && m[1] !== "+" ? -value : value, unit };
}

/** The usual cell, plain digits: a million of these must be quick. NaN: it takes a closer look. */
function plain(cell: string, decimal: Decimal): number {
  const n = decimal === "." || !cell.includes(".") ? +cell : NaN;
  return n === n && /\d/.test(cell) && !LITERAL.test(cell) ? n : NaN;
}

export function parseNumber(cell: string, decimal: Decimal): number {
  const n = plain(cell, decimal);
  return n === n ? n : parseMeasure(cell, decimal).value;
}

/** Any number at all, whichever sign starts its decimals. */
export const isNumber = (cell: string) =>
  !Number.isNaN(parseNumber(cell, ".")) || !Number.isNaN(parseNumber(cell, ","));

/**
 * Which sign starts the decimals in a column. `unsure`: a cell like "1,234", which is 1234 or 1.234, when nothing else in
 * the column says which: a mistake would be a factor of 1,000, so the person is asked.
 */
export function detectDecimal(cells: Iterable<string>): { decimal: Decimal; unsure?: string } {
  let comma = 0;
  let dot = 0;
  /** Numbers of four digits and more without a sign: this column doesn't group its thousands. */
  let plain = 0;
  let either: string | undefined;
  for (const cell of cells) {
    if (cell.length < 3) continue;
    const digits = NUMBER.exec(cell.trim())?.[2].trim();
    if (!digits) continue;
    const commas = digits.split(",").length - 1;
    const dots = digits.split(".").length - 1;
    if (!commas && !dots) {
      if (/^\d{4,}$/.test(digits)) plain++;
      continue;
    }
    if (commas && dots) {
      if (digits.lastIndexOf(",") > digits.lastIndexOf(".")) comma++;
      else dot++;
    } else if (commas + dots > 1) {
      // Several of one sign: thousands, or a date.
      if (GROUPED.test(digits)) {
        if (commas) dot++;
        else comma++;
      }
    } else {
      const [whole, fraction] = digits.split(/[.,]/);
      // "0.250" and "1234.500" have no thousands.
      if (fraction.length !== 3 || !/^[1-9]\d{0,2}$/.test(whole)) {
        if (commas) comma++;
        else dot++;
      } else either ??= cell.trim();
    }
  }
  if (comma !== dot) return { decimal: comma > dot ? "," : "." };
  if (!either) return { decimal: "." };
  const sign = either.includes(",") ? "," : ".";
  return plain ? { decimal: sign } : { decimal: sign === "," ? "." : ",", unsure: either };
}

/**
 * How a time column is read. "dmy" and "mdy": 05/06/2024 is 5 June or May 6. "compact": 20240530, with or without a time.
 * "sheet": a spreadsheet's day number. "elapsed" (seconds) to "days": counted from the start.
 */
export type TimeFormat =
  | "dmy"
  | "mdy"
  | "compact"
  | "s"
  | "ms"
  | "us"
  | "ns"
  | "sheet"
  | "elapsedMs"
  | "elapsed"
  | "minutes"
  | "hours"
  | "days"
  | "clock";
const SECONDS: Partial<Record<TimeFormat, number>> = {
  s: 1,
  ms: 1e-3,
  us: 1e-6,
  ns: 1e-9,
  elapsedMs: 1e-3,
  elapsed: 1,
  minutes: 60,
  hours: 3600,
  days: 86_400,
};

const TIME = String.raw`(?:[T\s,:@]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?(?:\s*([ap])\.?m\b\.?)?)?`;
// What follows must be a zone (see `zoneOf`): "2026-01-12 Total" is a line of totals.
const REST = String.raw`\s*(\S.*)?$`;
const YMD = new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)${TIME}${REST}`, "i");
const NUMERIC = new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)${TIME}${REST}`, "i");
const DAY_NAME = String.raw`^(?:[a-z]{3,9}\.?,?\s+)?`;
const NAMED_DMY = new RegExp(
  String.raw`${DAY_NAME}(\d{1,2})[\s/-]([a-z]{3,9})\.?[\s/,-]+(\d{4}|\d{2})(?!\d)${TIME}${REST}`,
  "i",
);
const NAMED_MDY = new RegExp(
  String.raw`${DAY_NAME}([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})${TIME}${REST}`,
  "i",
);
const COMPACT = /^((?:19|20)\d{2})(\d{2})(\d{2})(?:T?(\d{2})(?:(\d{2})(\d{2})?)?(Z)?)?$/;
const CLOCK = /^(\d{1,3}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(?:([ap])\.?m\.?)?$/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Seconds, or NaN for a time that no clock shows. An hour over 12 is never AM or PM. */
const timeOfDay = (h = "0", m = "0", s = "0", fraction = "", half?: string) => {
  let hour = +h;
  if (half && hour >= 1 && hour <= 12) hour = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  return +m > 59 || +s > 60 ? NaN : hour * 3600 + +m * 60 + +s + (fraction ? +`0.${fraction}` : 0);
};

/**
 * Hours east of UTC of the zones exports name. Only a file that mixes two of them needs the number: the two names of one
 * place around a clock change. So a name that several places share has the one with a clock change (IST: Ireland's).
 */
const ZONES: Record<string, number> = {
  ...{ Z: 0, UTC: 0, GMT: 0, WET: 0, WEST: 1, BST: 1, IST: 1, CET: 1, CEST: 2, MET: 1, MEST: 2, EET: 2, EEST: 3 },
  ...{ EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7, AKST: -9, AKDT: -8 },
  ...{ HST: -10, HDT: -9, AST: -4, ADT: -3, NST: -3.5, NDT: -2.5, BRT: -3, ART: -3, CLT: -4, CLST: -3 },
  ...{ AEST: 10, AEDT: 11, ACST: 9.5, ACDT: 10.5, AWST: 8, NZST: 12, NZDT: 13 },
  ...{
    JST: 9,
    KST: 9,
    HKT: 8,
    SGT: 8,
    PHT: 8,
    WIB: 7,
    ICT: 7,
    PKT: 5,
    GST: 4,
    MSK: 3,
    TRT: 3,
    SAST: 2,
    WAT: 1,
    EAT: 3,
  },
};
const ZONE = /^(?:([A-Z]{1,4})(?![A-Z]))?\s*(?:([+-])(\d{2}):?(\d{2})?)?(?:\s+([A-Z]{1,4}))?\s*(?:\(.*\))?$/;

/** Seconds east of UTC. Undefined: this isn't a zone. */
function zoneOf(text: string): number | undefined {
  const m = ZONE.exec(/^(?:z|utc|gmt)\b/.test(text) ? text.toUpperCase() : text);
  if (!m || !(m[1] || m[2])) return undefined;
  for (const name of [m[1], m[5]]) if (name && !(name in ZONES)) return undefined;
  if (m[2]) return (m[2] === "-" ? -1 : 1) * (+m[3] * 3600 + +(m[4] ?? 0) * 60);
  return ZONES[m[1]] * 3600;
}

export interface CellDate {
  /** Seconds since 1970, UTC. A date without a zone counts as UTC. NaN: no such day in this order. */
  seconds: number;
  /** Seconds east of UTC, when the cell says. */
  offset?: number;
  /** A date with a time of day. */
  timed: boolean;
  /** Numbers only, year last: day and month can't be told apart when both are 12 or less. */
  order?: [first: number, second: number];
  /** That date as written, without its time. */
  written?: string;
}

const dayStart = (y: number, mo: number, d: number) => {
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date.getTime() / 1000 : NaN;
};

export function parseDate(cell: string, order: "dmy" | "mdy"): CellDate | undefined {
  // Most cells are plain numbers, and none of them is a date.
  if (!Number.isNaN(+cell)) return undefined;
  const text = cell.trim();
  let m: RegExpExecArray | null;
  let y: number, mo: number, d: number;
  let pair: CellDate["order"];
  if ((m = YMD.exec(text))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = NUMERIC.exec(text))) {
    pair = [+m[1], +m[2]];
    [d, mo] = order === "dmy" ? pair : [pair[1], pair[0]];
    y = +m[3];
  } else if ((m = NAMED_DMY.exec(text))) [d, mo, y] = [+m[1], month(m[2]), +m[3]];
  else if ((m = NAMED_MDY.exec(text))) [mo, d, y] = [month(m[1]), +m[2], +m[3]];
  else return undefined;
  const [, , , , h, min, s, fraction, half, rest] = m;
  const offset = rest ? zoneOf(rest) : undefined;
  if (rest && offset === undefined) return undefined;
  if (y < 100) y += y < 70 ? 2000 : 1900;
  const seconds = dayStart(y, mo, d) + timeOfDay(h, min, s, fraction, half) - (offset ?? 0);
  if (Number.isNaN(seconds) && !pair) return undefined;
  return { seconds, offset, timed: h !== undefined, order: pair, written: pair && /^[\d/.-]+/.exec(text)![0] };
}
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** "20240530", "2024053019", "20240530T194000Z". NaN when the digits are no date. */
function parseCompact(cell: string): number {
  const m = COMPACT.exec(cell.trim());
  return m && +(m[4] ?? 0) < 24 ? dayStart(+m[1], +m[2], +m[3]) + timeOfDay(m[4], m[5], m[6]) : NaN;
}

/** A cell's time in seconds: since 1970, or since the start for elapsed times and clock times. NaN when it has none. */
export function parseTime(cell: string, format: TimeFormat, decimal: Decimal): number {
  if (format === "dmy" || format === "mdy") return parseDate(cell, format)?.seconds ?? NaN;
  if (format === "compact") return parseCompact(cell);
  if (format === "clock") {
    const m = CLOCK.exec(cell.trim());
    return m ? timeOfDay(m[1], m[2], m[3], m[4], m[5]) : NaN;
  }
  const n = parseNumber(cell, decimal);
  // Day 25,569 of a spreadsheet is 1 January 1970. Its fractions are rounded, so round to the millisecond.
  if (format === "sheet") return Math.round((n - 25_569) * 86_400_000) / 1000;
  // Dividing keeps whole milliseconds exact.
  const per = SECONDS[format]!;
  return per < 1 ? n / Math.round(1 / per) : n * per;
}
