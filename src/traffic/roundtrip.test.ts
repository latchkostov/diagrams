import { describe, expect, it } from "vitest";
import { mulberry32 } from "../sim/rng";
import type { Decimal, TimeFormat } from "./cells";
import { readLayout, type Reading } from "./layout";
import { questions } from "./questions";
import { scanRows, toCurve } from "./rows";

// A made-up curve, written in every combination of how exports write times, units, steps, separators and decimals. The
// reader must give the same curve back or ask; and with the right answers it must always give it back.

const pad = (n: number, size = 2) => String(n).padStart(size, "0");
const parts = (sec: number) => {
  const d = new Date(sec * 1000);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    min: d.getUTCMinutes(),
    s: d.getUTCSeconds(),
  };
};
const clock = (sec: number) => {
  const { h, min, s } = parts(sec);
  return `${pad(h)}:${pad(min)}:${pad(s)}`;
};
const half = (sec: number) => {
  const { h, min, s } = parts(sec);
  return `${h % 12 || 12}:${pad(min)}:${pad(s)} ${h < 12 ? "AM" : "PM"}`;
};
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface Times {
  name: string;
  header: string;
  write(sec: number, i: number, step: number): string;
  /** The right answer when it's asked. */
  format: TimeFormat;
  /** Can this write a step of so many seconds? */
  can?(step: number): boolean;
}
const times: Times[] = [
  { name: "ISO", header: "time", format: "mdy", write: (t) => new Date(t * 1000).toISOString() },
  {
    name: "ISO with an offset",
    header: "time",
    format: "mdy",
    write: (t) => `${new Date((t - 18_000) * 1000).toISOString().slice(0, 19)}-05:00`,
  },
  {
    name: "plain",
    header: "Time",
    format: "mdy",
    write: (t) => new Date(t * 1000).toISOString().slice(0, 19).replace("T", " "),
  },
  {
    name: "Pacific time",
    header: "Time",
    format: "mdy",
    write: (t) => `${new Date((t - 28_800) * 1000).toISOString().slice(0, 19).replace("T", " ")} PST`,
  },
  {
    name: "day first",
    header: "date",
    format: "dmy",
    write: (t) => `${pad(parts(t).d)}/${pad(parts(t).m)}/${parts(t).y} ${clock(t)}`,
  },
  {
    name: "month first",
    header: "date",
    format: "mdy",
    write: (t) => `${parts(t).m}/${parts(t).d}/${parts(t).y} ${half(t)}`,
  },
  {
    name: "with dots",
    header: "Datum",
    format: "dmy",
    write: (t) => `${pad(parts(t).d)}.${pad(parts(t).m)}.${parts(t).y} ${clock(t)}`,
  },
  {
    name: "Kibana",
    header: "@timestamp",
    format: "mdy",
    write: (t) => `${MONTH[parts(t).m - 1]} ${parts(t).d}, ${parts(t).y} @ ${clock(t)}.000`,
  },
  { name: "epoch seconds", header: "ts", format: "s", write: String },
  { name: "epoch seconds with a fraction", header: "timestamp", format: "s", write: (t) => `${t}.781` },
  { name: "epoch milliseconds", header: "timestamp", format: "ms", write: (t) => `${t * 1000}` },
  { name: "epoch nanoseconds", header: "timestamp", format: "ns", write: (t) => `${t}000000000` },
  { name: "spreadsheet days", header: "Time", format: "sheet", write: (t) => (t / 86_400 + 25_569).toFixed(9) },
  {
    name: "compact",
    header: "Date",
    format: "compact",
    write: (t) => `${parts(t).y}${pad(parts(t).m)}${pad(parts(t).d)}${clock(t).replaceAll(":", "")}`,
  },
  {
    name: "compact hours",
    header: "Date + hour",
    format: "compact",
    can: (step) => step >= 3600,
    write: (t) => `${parts(t).y}${pad(parts(t).m)}${pad(parts(t).d)}${pad(parts(t).h)}`,
  },
  { name: "seconds from the start", header: "seconds", format: "elapsed", write: (_, i, step) => `${i * step}` },
  { name: "seconds without a word", header: "t", format: "elapsed", write: (_, i, step) => `${i * step}` },
  {
    name: "minutes without a word",
    header: "time",
    format: "minutes",
    write: (_, i, step) => `${(i * step) / 60}`,
    can: (step) => step >= 60,
  },
  {
    name: "Nth hour",
    header: "Nth hour",
    format: "hours",
    write: (_, i, step) => pad((i * step) / 3600, 4),
    can: (step) => step === 3600,
  },
  { name: "Nth day", header: "Nth day", format: "days", write: (_, i) => pad(i, 4), can: (step) => step === 86_400 },
];

interface Unit {
  name: string;
  header: string;
  reading: Reading;
  /** The number in the file for so many requests per second. */
  of(rate: number, step: number): number;
  after?: string;
}
const rate = (per: number): Reading => ({ kind: "rate", per });
const units: Unit[] = [
  { name: "per second, in the name", header: "req/s", reading: rate(1), of: (r) => r },
  { name: "per second, in the cells", header: "shop", after: " req/s", reading: rate(1), of: (r) => r },
  { name: "thousands per second", header: "shop", after: "K/s", reading: rate(1), of: (r) => r / 1000 },
  { name: "per minute", header: "requests per minute", reading: rate(60), of: (r) => r * 60 },
  { name: "per hour", header: "requests_per_hour", reading: rate(3600), of: (r) => r * 3600 },
  { name: "a count", header: "count", reading: { kind: "count" }, of: (r, step) => r * step },
  { name: "a rate that doesn't say", header: "value", reading: rate(1), of: (r) => r },
  { name: "a count that doesn't say", header: "requests", reading: { kind: "count" }, of: (r, step) => r * step },
];

const steps = [10, 60, 300, 3600, 86_400];
const delimiters = [",", ";", "\t", "|"];
const signs: { decimal: Decimal; group: string }[] = [
  { decimal: ".", group: "" },
  { decimal: ",", group: "" },
  { decimal: ".", group: "," },
  { decimal: ",", group: "." },
];
/** Digits after the sign: three are the ones that look like thousands. */
const digits = [0, 2, 3];

const START = Date.UTC(2026, 0, 12, 9) / 1000;
const ROWS = 14;

function written(n: number, places: number, { decimal, group }: (typeof signs)[number]) {
  const [whole, fraction] = n.toFixed(places).split(".");
  const grouped = group ? whole.replace(/\B(?=(\d{3})+$)/g, group) : whole;
  return fraction ? `${grouped}${decimal}${fraction}` : grouped;
}

async function check(time: Times, unit: Unit, step: number, seed: number) {
  const random = mulberry32(seed);
  // Small and large shops; never only rising, which a running total does too.
  const scale = 10 ** (random() * 4);
  const rates = Array.from({ length: ROWS }, (_, i) => scale * (1 + random() + (i % 3 ? 0 : 1)));
  const start = START + Math.floor(random() * 3) * 86_400 * 7;
  const seen = { given: 0, asked: 0 };
  for (const delimiter of delimiters)
    for (const sign of signs)
      for (const places of digits) {
        const quoted = (cell: string) => (cell.includes(delimiter) || cell.includes('"') ? `"${cell}"` : cell);
        // What the file says, after its own rounding.
        const cells = rates.map((r) => written(unit.of(r, step), places, sign) + (unit.after ?? ""));
        const numbers = rates.map((r) => Number(unit.of(r, step).toFixed(places)) / unit.of(1, step));
        if (!numbers.some((n) => n > 0)) continue;
        const text = [
          [time.header, unit.header].map(quoted).join(delimiter),
          ...cells.map((c, i) => [time.write(start + i * step, i, step), c].map(quoted).join(delimiter)),
        ].join("\n");
        let layout: ReturnType<typeof readLayout>;
        try {
          layout = readLayout(text);
        } catch (error) {
          throw new Error(`${String(error)}: ${JSON.stringify(text.slice(0, 200))}`, { cause: error });
        }
        const { asks, hint, columns: own, timeFormat } = questions(layout, {});
        const { columns, options } = questions(layout, { timeFormat: time.format, decimal: sign.decimal });
        const { times: formats, timeAsk } = layout.columns[layout.time];
        // One day whose day and month could be swapped is the only thing that may be named wrongly, and it is said.
        const named = timeAsk?.quiet
          ? formats.includes(time.format)
          : timeFormat === time.format || asks.includes("unit") || asks.includes("date");
        const wrong: string[] = [];
        if (layout.time !== 0 || layout.value !== 1) wrong.push("columns");
        if (!formats.includes(time.format) || !named) wrong.push(`time ${formats.join()}`);
        if (hint && JSON.stringify(hint.reading) !== JSON.stringify(unit.reading)) wrong.push("reading");
        const open = asks.length > 0;
        for (const read of open ? [columns!] : [own!, columns!]) {
          const curve = toCurve(await scanRows(text, read), unit.reading, options);
          if (Math.abs(curve.rowSec / step - 1) > 1e-3) wrong.push(`step ${curve.rowSec}`);
          if (curve.rate.length !== ROWS) wrong.push(`${curve.rate.length} rows`);
          const off = numbers.reduce((most, n, i) => Math.max(most, Math.abs(curve.rate[i] - n) / (n || 1)), 0);
          if (!(off < 1e-6 + Math.abs(curve.rowSec / step - 1) * 2)) wrong.push(`off by ${off}`);
        }
        if (wrong.length)
          expect.fail(`${time.name}, ${unit.name}, ${step} s, "${delimiter}", ${cells[0]}: ${wrong.join("; ")}`);
        seen[open ? "asked" : "given"]++;
      }
  return seen;
}

describe("a curve written and read again is the same, or a question", () => {
  it.each(times.map((t) => [t.name, t] as const))("%s", async (_, time) => {
    let [given, asked] = [0, 0];
    for (const [u, unit] of units.entries())
      for (const [s, step] of steps.entries()) {
        if (time.can && !time.can(step)) continue;
        const seen = await check(time, unit, step, 1000 + u * 10 + s);
        given += seen.given;
        asked += seen.asked;
      }
    // Neither a reader that always asks nor one that never does would pass.
    expect(asked).toBeGreaterThan(0);
    if (!/without a word/.test(time.name)) expect(given).toBeGreaterThan(0);
  });
});
