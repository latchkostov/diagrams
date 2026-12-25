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
  for (const delimiter of ["\t", ";", ",", "|"]) {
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
/** Grafana's short numbers: "1.25 K req/s", "3 Mil", "1.2k". Not "MB" or "ms". */
const SCALE = /^(k|K|Mil|M|Bil|B|Tri|T)(?=$|\s|[a-z]+\/)\s*/;
const SCALES: Record<string, number> = { k: 1e3, K: 1e3, M: 1e6, Mil: 1e6, B: 1e9, Bil: 1e9, T: 1e12, Tri: 1e12 };

/** A cell's number and the unit after it, if any. NaN when it isn't one. */
export function parseMeasure(cell: string, decimal: Decimal): { value: number; unit: string } {
  const none = { value: NaN, unit: "" };
  const m = NUMBER.exec(cell.trim());
  if (!m) return none;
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
  // "5 B" alone is five bytes; Grafana writes a plain billion as "Bil".
  if (short && unit !== "B") {
    scale = SCALES[short[1]];
    unit = unit.slice(short[0].length);
  }
  if (unit.length > 24 || (unit && !/^[%\p{L}µ/][\p{L}\p{N}%/ ._²-]*$/u.test(unit))) return none;
  const value = Number(`${whole.replace(/\D/g, "") || 0}.${fraction || 0}e${m[3] ?? 0}`) * scale;
  return { value: m[1] && m[1] !== "+" ? -value : value, unit };
}

export function parseNumber(cell: string, decimal: Decimal): number {
  // The usual cell, plain digits: a million of these must be quick.
  const n = decimal === "." || !cell.includes(".") ? +cell : NaN;
  return n === n && /\d/.test(cell) ? n : parseMeasure(cell, decimal).value;
}

/**
 * Which sign starts the decimals. `unsure`: the file has numbers like "1,234", which are 1234 or 1.234, and nothing
 * else in it says which: a mistake would be a factor of 1,000, so the person is asked.
 */
export function detectDecimal(cells: Iterable<string>, delimiter: string): { decimal: Decimal; unsure: boolean } {
  let comma = 0;
  let dot = 0;
  let either = 0;
  for (const cell of cells) {
    const digits = NUMBER.exec(cell.trim())?.[2].trim();
    if (!digits) continue;
    const commas = digits.split(",").length - 1;
    const dots = digits.split(".").length - 1;
    if (!commas && !dots) continue;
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
      if (fraction.length !== 3 || whole.length > 3 || whole === "0" || !whole) {
        if (commas) comma++;
        else dot++;
      } else if (commas || delimiter === ";") either += commas ? 1 : -1;
    }
  }
  if (comma !== dot) return { decimal: comma > dot ? "," : ".", unsure: false };
  // A semicolon between cells is what a spreadsheet writes where the comma is the decimal sign.
  return { decimal: either > 0 && delimiter === ";" ? "," : ".", unsure: either !== 0 };
}

/** How a time column is read. "dmy" and "mdy": 05/06/2024 is 5 June or May 6. "sheet": a spreadsheet's day number. */
export type TimeFormat = "dmy" | "mdy" | "s" | "ms" | "us" | "ns" | "sheet" | "elapsed" | "minutes" | "clock";
const PER_SECOND: Partial<Record<TimeFormat, number>> = {
  s: 1,
  ms: 1e3,
  us: 1e6,
  ns: 1e9,
  elapsed: 1,
  minutes: 1 / 60,
};

const TIME = String.raw`(?:[T\s,:@]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*([ap])?\.?(?:m\.?)?)?`;
const ZONE = String.raw`\s*(Z|(?:UTC|GMT)?\s*[+-]\d{2}:?(?:\d{2})?|[A-Z]{2,5})?(?:\s+[A-Z]{2,5})?(?:\s*\(.*\))?$`;
const YMD = new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})${TIME}${ZONE}`, "i");
const NUMERIC = new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})${TIME}${ZONE}`, "i");
const DAY_NAME = String.raw`^(?:[a-z]{3,9}\.?,?\s+)?`;
const NAMED_DMY = new RegExp(
  String.raw`${DAY_NAME}(\d{1,2})[\s/-]([a-z]{3,9})\.?[\s/,-]+(\d{4}|\d{2})${TIME}${ZONE}`,
  "i",
);
const NAMED_MDY = new RegExp(
  String.raw`${DAY_NAME}([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})${TIME}${ZONE}`,
  "i",
);
const CLOCK = /^(\d{1,3}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(?:([ap])\.?m\.?)?$/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const timeOfDay = (h = "0", m = "0", s = "0", fraction = "", half?: string) => {
  let hour = +h;
  if (half) hour = (hour % 12) + (half.toLowerCase() === "p" ? 12 : 0);
  return hour * 3600 + +m * 60 + +s + (fraction ? +`0.${fraction}` : 0);
};

/** Seconds east of UTC, or undefined when the cell doesn't say. */
export function zoneOffset(zone: string | undefined): number | undefined {
  if (!zone) return undefined;
  const m = /([+-])(\d{2}):?(\d{2})?/.exec(zone);
  if (m) return (m[1] === "-" ? -1 : 1) * (+m[2] * 3600 + +(m[3] ?? 0) * 60);
  return /^(?:z|utc|gmt)$/i.test(zone) ? 0 : undefined;
}

export interface CellDate {
  /** Seconds since 1970, UTC. A date without a zone counts as UTC. */
  seconds: number;
  zone?: string;
  /** Numbers only, year last: day and month can't be told apart when both are 12 or less. */
  order?: [first: number, second: number];
}

export function parseDate(cell: string, order: "dmy" | "mdy"): CellDate | undefined {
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
  if (y < 100) y += y < 70 ? 2000 : 1900;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return pair && { seconds: NaN, order: pair };
  const [, , , , h, min, s, fraction, half, zone] = m;
  return {
    seconds: date.getTime() / 1000 + timeOfDay(h, min, s, fraction, half) - (zoneOffset(zone) ?? 0),
    zone,
    order: pair,
  };
}
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** A cell's time in seconds: since 1970, or since the start for elapsed times and clock times. NaN when it has none. */
export function parseTime(cell: string, format: TimeFormat, decimal: Decimal): number {
  if (format === "dmy" || format === "mdy") return parseDate(cell, format)?.seconds ?? NaN;
  if (format === "clock") {
    const m = CLOCK.exec(cell.trim());
    return m ? timeOfDay(m[1], m[2], m[3], m[4], m[5]) : NaN;
  }
  const n = parseNumber(cell, decimal);
  // Day 25,569 of a spreadsheet is 1 January 1970. Its fractions are rounded, so round to the millisecond.
  if (format === "sheet") return Math.round((n - 25_569) * 86_400_000) / 1000;
  return n / PER_SECOND[format]!;
}
