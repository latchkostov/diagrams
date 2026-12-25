import { describe, expect, it } from "vitest";
import { detectDecimal, isNumber, parseDate, parseMeasure, parseNumber, parseTime } from "./cells";

const utc = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min) / 1000;

describe("a number with a scale and a unit", () => {
  const scales = { "": 1, k: 1e3, K: 1e3, M: 1e6, Mil: 1e6, Bil: 1e9, T: 1e12, Tri: 1e12 };
  const units = ["", "/s", "/min", "/m", "/h", "req/s", "req/min", "requests/s", "rps", "rpm", "ops/s", "qps"];
  const table = Object.entries(scales).flatMap(([scale, times]) =>
    units.flatMap((unit) =>
      [`2.4${scale}${unit}`, `2.4 ${scale}${unit}`, `2.4${scale} ${unit}`, `2.4 ${scale} ${unit}`].map(
        (cell) => [cell.trim(), 2.4 * times, unit] as const,
      ),
    ),
  );
  it.each(table)("%s", (cell, value, unit) => {
    const read = parseMeasure(cell, ".");
    expect(read.value / value).toBeCloseTo(1, 9);
    expect(read.unit).toBe(unit);
  });
  it.each([
    ["5 B", 5, "B"],
    ["5 B/s", 5, "B/s"],
    ["5B/s", 5, "B/s"],
    ["5 kB/s", 5, "kB/s"],
    ["5 MB", 5, "MB"],
    ["5 GB/s", 5, "GB/s"],
    ["5 Mbps", 5, "Mbps"],
    ["5 ms", 5, "ms"],
    ["5 m", 5, "m"],
    ["5 B req/s", 5e9, "req/s"],
    ["5 G req/s", 5e9, "req/s"],
  ])("%s keeps its unit", (cell, value, unit) => expect(parseMeasure(cell, ".")).toEqual({ value, unit }));
  it.each(["0x10", "0b10", "0o7", " 0x10"])("%s isn't a number", (cell) => {
    expect(parseNumber(cell, ".")).toBeNaN();
    expect(isNumber(cell)).toBe(false);
  });
});

describe("AM, PM and zones", () => {
  it.each([
    ["2026-01-12 09:05:00 PST", utc(2026, 1, 12, 17, 5), -8],
    ["2026-01-12 09:05:00 PDT", utc(2026, 1, 12, 16, 5), -7],
    ["2026-01-12 14:05:00 AST", utc(2026, 1, 12, 18, 5), -4],
    ["2026-01-12 14:05 AEST", utc(2026, 1, 12, 4, 5), 10],
    ["2026-01-12 14:05 PKT", utc(2026, 1, 12, 9, 5), 5],
    ["2026-01-12 02:05 PM PST", utc(2026, 1, 12, 22, 5), -8],
    ["2026-01-12 2:05PM", utc(2026, 1, 12, 14, 5), undefined],
    ["2026-01-12 2:05 p.m.", utc(2026, 1, 12, 14, 5), undefined],
    ["2026-01-12 12:05 AM", utc(2026, 1, 12, 0, 5), undefined],
    ["2026-01-12 14:05 PM", utc(2026, 1, 12, 14, 5), undefined],
    ["2026-01-12 14:05 AM", utc(2026, 1, 12, 14, 5), undefined],
    ["2026-01-12T14:05Z", utc(2026, 1, 12, 14, 5), 0],
    ["2026-01-12 14:05 UTC", utc(2026, 1, 12, 14, 5), 0],
    ["2026-01-12 14:05 UTC+01:00", utc(2026, 1, 12, 13, 5), 1],
    ["2026-01-12 14:05 +0100 CET", utc(2026, 1, 12, 13, 5), 1],
    ["2026-07-12 14:05 CEST", utc(2026, 7, 12, 12, 5), 2],
  ])("%s", (cell, seconds, hours) => {
    const date = parseDate(cell, "mdy");
    expect(date?.seconds).toBe(seconds);
    expect(date?.offset).toBe(hours === undefined ? undefined : hours * 3600);
  });
  it.each(["Total", "Sum", "Avg", "Mean", "Max", "Min", "TOTAL", "SUM", "AVG", "MAX", "p", "a"])(
    "a line of totals (%s) is no time",
    (word) => {
      expect(parseDate(`2026-01-12 ${word}`, "mdy")).toBeUndefined();
      expect(parseDate(`2026-01-12 10:00 ${word}`, "mdy")).toBeUndefined();
      expect(parseDate(`01/12/2026 ${word}`, "mdy")).toBeUndefined();
      expect(parseDate(`Jan 12, 2026 ${word}`, "mdy")).toBeUndefined();
    },
  );
});

describe("dates without separators", () => {
  it.each([
    ["20260112", utc(2026, 1, 12)],
    ["2026011213", utc(2026, 1, 12, 13)],
    ["202601121305", utc(2026, 1, 12, 13, 5)],
    ["20260112T130500Z", utc(2026, 1, 12, 13, 5)],
  ])("%s", (cell, seconds) => expect(parseTime(cell, "compact", ".")).toBe(seconds));
  it.each(["20261301", "20260230", "2026011224", "1768223100", "12"])("%s is none", (cell) =>
    expect(parseTime(cell, "compact", ".")).toBeNaN(),
  );
});

describe("the decimal sign of a column", () => {
  it.each([
    [["1,5", "1.234"], ","],
    [["1,234", "12.5"], "."],
    [["1,234.5"], "."],
    [["1.234.567"], ","],
    [["0.250", "1.234"], "."],
    [["0,250", "1,234"], ","],
    [["1500", "1.234"], "."],
    [["1500", "1,234"], ","],
    [["600", "700"], "."],
  ] as const)("%j starts its decimals with %s", (cells, decimal) => expect(detectDecimal(cells)).toEqual({ decimal }));
  it.each([
    [["900", "1,234", "12,500"], "1,234"],
    [["1.234"], "1.234"],
    [["12.345 req/s"], "12.345 req/s"],
  ])("%j could be either: the cell is the question", (cells, unsure) =>
    expect(detectDecimal(cells).unsure).toBe(unsure),
  );
});
