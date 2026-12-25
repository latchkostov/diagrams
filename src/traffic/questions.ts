import type { Decimal, TimeFormat } from "./cells";
import type { Column, Hint, Layout, Reading } from "./layout";
import type { Columns, CurveOptions, GapFill } from "./rows";

// What a person has to answer before a file is a curve, and how the file is read with their answers. Pure: the dialog
// and the tests go through here, so a question can't be asked in one and assumed in the other.

/** What a person changed or answered; everything else is the proposal read from the file. */
export interface Answers {
  time?: number;
  timeFormat?: TimeFormat;
  /** Not a column: every number column added up. Null: none, each row is one request. */
  value?: number | "all" | null;
  series?: number;
  decimal?: Decimal;
  gaps?: GapFill;
}

/** What to ask, in this order: the numbers can't be read before their times and signs are known. */
export type Ask = "unit" | "date" | "decimal" | "reading";

export interface Questions {
  asks: Ask[];
  time: Column;
  timeFormat: TimeFormat;
  value: number | "all" | null;
  values: number[];
  /** Number columns that aren't the time. */
  numbers: Column[];
  /** The cell behind the question of its decimal sign, answered or not. */
  decimalAsk?: string;
  /** What the file says its numbers count. Nothing: it's asked. */
  hint?: Hint;
  /** How to read the rows, once nothing before `reading` is open. */
  columns?: Columns;
  options: CurveOptions;
}

export const readingId = (r: Reading) => (r.kind === "rate" ? `rate-${r.per}` : r.kind);

export function questions(layout: Layout, answers: Answers): Questions {
  const time = layout.columns[answers.time ?? layout.time];
  const timeFormat = answers.timeFormat ?? time.times[0];
  const own = time.index === layout.time;
  const clock = own ? layout.clock : undefined;
  const numbers = layout.columns.filter((c) => c.numeric && c !== time && c.index !== clock?.index);
  const value = answers.value === undefined ? layout.value : answers.value;
  const values = value === "all" ? numbers.map((c) => c.index) : value === null ? [] : [value];
  const unclear = values.find((i) => layout.columns[i].decimalAsk);
  const asks: Ask[] = [];
  if (time.timeAsk && !time.timeAsk.quiet && !answers.timeFormat) asks.push(time.timeAsk.what);
  if (unclear !== undefined && !answers.decimal) asks.push("decimal");
  const ready = !asks.length;
  // The hint of all columns together is the first one's when none disagrees.
  const [hint, ...others] = values.map((i) => layout.hints.get(i));
  const agreed = hint && others.every((h) => h && readingId(h.reading) === readingId(hint.reading)) ? hint : undefined;
  if (!agreed) asks.push("reading");
  return {
    asks,
    time,
    timeFormat,
    value,
    values,
    numbers,
    decimalAsk: unclear === undefined ? undefined : layout.columns[unclear].decimalAsk,
    hint: agreed,
    columns: ready
      ? {
          delimiter: layout.delimiter,
          dataStart: layout.dataStart,
          time: { index: time.index, format: timeFormat, decimal: time.decimal },
          clock,
          end: own ? layout.end : undefined,
          values: values.map((index) => {
            const { decimal, decimalAsk } = layout.columns[index];
            return { index, decimal: decimalAsk ? answers.decimal! : decimal };
          }),
          labels: value === "all" ? [] : layout.labels.filter((i) => i !== time.index && !values.includes(i)),
        }
      : undefined,
    options: {
      series: answers.series,
      gaps: answers.gaps,
      periodSec: layout.periodSec,
      clock: timeFormat === "clock",
      local: own && layout.local,
    },
  };
}
