import { expect, it, describe } from "vitest";
import { decodeText, detectDecimal, detectDelimiter, parseMeasure, parseNumber, parseTime } from "./cells";
import { readLayout, readingHint, TrafficError, type Reading } from "./layout";
import { scanRows, toCurve, type GapFill } from "./rows";
import { SAMPLE_START, samples, shopRate, utf16 } from "./samples";

const TOTAL = Array.from({ length: 1440 }, (_, i) => shopRate(i * 60) * 60).reduce((a, b) => a + b);
const PEAK = 312;

async function read(
  text: string,
  over: { value?: number; reading?: Reading; gaps?: GapFill; series?: number; values?: number[] } = {},
) {
  const layout = readLayout(text);
  const value = over.value ?? layout.value;
  const timeFormat = layout.columns[layout.time].times[0];
  const rows = await scanRows(text, { ...layout, timeFormat, values: over.values ?? [value] });
  const hint = layout.hints.get(value);
  const reading = over.reading ?? hint?.reading;
  const curve =
    reading &&
    toCurve(rows, reading, {
      series: over.series,
      gaps: over.gaps,
      periodSec: layout.periodSec,
      clock: timeFormat === "clock",
    });
  return { layout, rows, hint, curve: curve!, timeFormat, value: layout.columns[value] };
}

const problem = async (text: string) => {
  try {
    await read(text, { reading: { kind: "rate", per: 1 } });
  } catch (error) {
    return error instanceof TrafficError ? error.problem : error;
  }
  return undefined;
};

describe("a day from each export", () => {
  it.each([
    ["grafana", { kind: "rate", per: 1 }, 1],
    ["grafanaFormatted", { kind: "rate", per: 1 }, 10],
    ["grafanaExcel", { kind: "rate", per: 1 }, 1],
    ["cloudwatch", { kind: "count" }, 1],
    ["cloudfront", { kind: "count" }, 1],
    ["logsInsights", { kind: "count" }, 1],
    ["datadog", { kind: "rate", per: 1 }, 1],
    ["prometheus", { kind: "total" }, 1],
    ["spreadsheet", { kind: "rate", per: 60 }, 1],
  ] as const)("%s: the right column, reading, peak, time and total", async (name, reading, times) => {
    const { curve, hint, rows } = await read(samples[name]());
    expect(hint?.reading).toEqual(reading);
    expect(rows.skipped).toBe(0);
    expect(curve.gaps).toBe(0);
    // An hourly file can't show the exact peak.
    expect(curve.peak / (PEAK * times)).toBeGreaterThan(name === "cloudfront" ? 0.9 : 0.995);
    expect(curve.peak / (PEAK * times)).toBeLessThan(1.005);
    expect(curve.total / (TOTAL * times)).toBeCloseTo(1, 2);
    const at = new Date((curve.start + curve.peakAt * curve.step) * 1000).toISOString();
    expect(at.slice(0, 13)).toMatch(name === "cloudfront" ? /^2024-05-30T(19|20)$/ : /^2024-05-30T19$/);
  });

  it("takes the requests, not the latency or errors beside them", async () => {
    expect((await read(samples.grafana())).value.name).toBe('rate(http_requests_total{job="shop"}[5m])');
    expect((await read(samples.cloudfront())).value.name).toBe("Requests");
    expect((await read(samples.datadog())).value.name).toContain("hits");
  });

  it("names a column from a report's own rows when there's no header", async () => {
    const { value, layout } = await read(samples.cloudwatch());
    expect(value.name).toBe("RequestCount");
    expect(layout.periodSec).toBe(300);
  });

  it("adds up a file with a row per group, or takes one", async () => {
    const both = await read(samples.datadogGroups(), { reading: { kind: "rate", per: 1 } });
    expect(both.rows.names).toEqual(["region:eu", "region:us"]);
    expect(both.hint).toBeUndefined();
    expect(both.curve.peak).toBeCloseTo(PEAK, 0);
    const us = await read(samples.datadogGroups(), { reading: { kind: "rate", per: 1 }, series: 1 });
    expect(us.curve.peak).toBeCloseTo(PEAK / 4, 0);
  });

  it("reads UTF-16 with tabs, a UTF-8 mark and Windows-1252", async () => {
    expect((await read(decodeText(utf16(samples.grafanaExcel())))).curve.peak).toBeCloseTo(PEAK, 0);
    expect(decodeText(new TextEncoder().encode("\ufeffTime,requests"))).toBe("Time,requests");
    expect(decodeText(Uint8Array.of(0x5a, 0xe4, 0x68))).toBe("Zäh");
  });
});

describe("what the numbers count", () => {
  it.each([
    ["requests", "req/s", 1],
    ["Requests per second", "", 1],
    ["requests/sec", "", 1],
    ["rps", "", 1],
    ["sum(rate(http_requests_total[5m]))", "", 1],
    ["requests per minute", "", 60],
    ["rpm", "", 60],
    ["orders/min", "", 60],
    ["requests_per_hour", "", 3600],
    ["increase(http_requests_total[5m])", "", 300],
    ["increase(http_requests_total[1h])", "", 3600],
  ])("%s %s is a rate over %i s", (name, unit, per) => {
    expect(readingHint(name, unit)?.reading).toEqual({ kind: "rate", per });
  });
  it.each(["RequestCount", "count(*)", "hits", "sum:web.hits{*}.as_count()", "number of requests"])(
    "%s is a count per row",
    (name) => expect(readingHint(name, "")?.reading).toEqual({ kind: "count" }),
  );
  it.each(["requests", "value", "shop", "http_requests_total", "traffic", "Series A"])(
    "%s alone says nothing: the person is asked",
    (name) => expect(readingHint(name, "")).toBeUndefined(),
  );

  it("the same numbers as rates and as counts differ by exactly the row's length", async () => {
    const text = "time,requests\n0,60\n60,120\n120,60\n180,60";
    const rate = (await read(text, { reading: { kind: "rate", per: 1 } })).curve;
    const minute = (await read(text, { reading: { kind: "rate", per: 60 } })).curve;
    const count = (await read(text, { reading: { kind: "count" } })).curve;
    expect([rate.peak, minute.peak, count.peak]).toEqual([120, 2, 2]);
    expect(count.total).toBe(300);
    expect(rate.total).toBe(18_000);
  });

  it("a counter becomes what it grew by, through a restart and a gap", async () => {
    const { curve } = await read("ts,http_requests_total\n0,100\n60,160\n120,30\n300,210", {
      reading: { kind: "total" },
    });
    expect([...curve.rate].map((r) => Math.round(r * 60))).toEqual([60, 30, 60, 60, 60]);
    expect(curve.total).toBeCloseTo(270);
  });
});

describe("numbers and separators", () => {
  it.each([
    ["1,234.5", ".", 1234.5],
    ["1.234,5", ",", 1234.5],
    ["1 234,5", ",", 1234.5],
    ["1,5", ",", 1.5],
    ["1.25 K req/s", ".", 1250],
    ["3 Mil", ".", 3e6],
    ["1.2e+03", ".", 1200],
    ["-4", ".", -4],
    [".5", ".", 0.5],
  ] as const)("%s with %s is %d", (cell, decimal, value) => expect(parseNumber(cell, decimal)).toBeCloseTo(value));
  it.each(["", " ", "null", "NaN", "abc", "12:30", "30.05.2024", "2024-05-30", "1.2.3", "10.0.0.1"])(
    "%j is no number",
    (cell) => expect(parseNumber(cell, ".")).toBeNaN(),
  );
  it("keeps units apart", () => {
    expect(parseMeasure("312 ms", ".")).toEqual({ value: 312, unit: "ms" });
    expect(parseMeasure("5 MB", ".")).toEqual({ value: 5, unit: "MB" });
    expect(parseMeasure("40%", ".")).toEqual({ value: 40, unit: "%" });
  });
  it("finds the decimal sign, and says when it can't", () => {
    expect(detectDecimal(["1,5", "1.234"], ";")).toEqual({ decimal: ",", unsure: false });
    expect(detectDecimal(["1,234", "12,500"], ",")).toEqual({ decimal: ".", unsure: true });
    expect(detectDecimal(["1,234", "12.5"], ",")).toEqual({ decimal: ".", unsure: false });
    expect(detectDecimal(["1,234"], ";")).toEqual({ decimal: ",", unsure: true });
  });
  it("finds the separator", () => {
    expect(detectDelimiter("a;b\n1,5;2,5\n3,5;4,5").delimiter).toBe(";");
    expect(detectDelimiter("a\tb\n1,5\t2").delimiter).toBe("\t");
    expect(detectDelimiter('t,"a;b"\n1,2\n3,4').delimiter).toBe(",");
    expect(detectDelimiter("sep=;\na;b")).toEqual({ delimiter: ";", start: 6 });
  });
});

describe("times", () => {
  const at = Date.UTC(2024, 4, 30, 19, 40) / 1000;
  it.each([
    ["2024-05-30T19:40:00Z", "mdy"],
    ["2024-05-30T21:40:00+02:00", "mdy"],
    ["2024-05-30 19:40:00.000", "mdy"],
    ["2024-05-30 19:40:00 +0000 UTC", "mdy"],
    ["2024/05/30 19:40", "mdy"],
    ["30.05.2024 19:40", "dmy"],
    ["30/05/2024 19:40:00", "dmy"],
    ["5/30/2024 7:40:00 PM", "mdy"],
    ["5/30/24 7:40 pm", "mdy"],
    ["Thu May 30 2024 19:40:00 GMT+0000 (Coordinated Universal Time)", "mdy"],
    ["May 30, 2024 @ 19:40:00.000", "mdy"],
    ["30 May 2024 19:40", "mdy"],
    ["30/May/2024:19:40:00 +0000", "mdy"],
    [String(at), "s"],
    [`${at}000`, "ms"],
    [String(at / 86_400 + 25_569), "sheet"],
  ] as const)("%s", (cell, format) => expect(parseTime(cell, format, ".")).toBeCloseTo(at, 2));
  it("a day that doesn't exist is no time", () => {
    expect(parseTime("2024-02-31", "mdy", ".")).toBeNaN();
    expect(parseTime("5/30/2024", "dmy", ".")).toBeNaN();
  });
  const formats = (cells: string[], name = "time") =>
    readLayout([`${name},rps`, ...cells.map((c, i) => `${c},${i}.5`)].join("\n")).columns[0].times[0];
  it("tells what kind of time a column is", () => {
    expect(formats(["1717027200", "1717027500", "1717027800"])).toBe("s");
    expect(formats(["1717027200000", "1717027500000"])).toBe("ms");
    expect(formats(["45442.0", "45442.0034722", "45442.0069444"])).toBe("sheet");
    expect(formats(["0", "300", "600"], "seconds")).toBe("elapsed");
    expect(formats(["0", "5", "10"], "minutes")).toBe("minutes");
    expect(formats(["00:00", "00:05", "00:10"])).toBe("clock");
    expect(formats(["13/06/2024", "14/06/2024"])).toBe("dmy");
    expect(formats(["06/13/2024", "06/14/2024"])).toBe("mdy");
    // Both could be: two days in June are likelier than the first of three months.
    expect(formats(["01/06/2024", "02/06/2024", "03/06/2024"])).toBe("dmy");
    expect(formats(["06/01/2024", "06/02/2024", "06/03/2024"])).toBe("mdy");
  });
  it("a clock that goes past midnight goes on", async () => {
    const { curve } = await read("time,rps\n23:50,1\n23:55,2\n00:00,3\n00:05,4");
    expect([...curve.rate]).toEqual([1, 2, 3, 4]);
    expect(curve.step).toBe(300);
  });
});

describe("rows that aren't tidy", () => {
  it("sorts, averages repeated rates, adds repeated counts", async () => {
    const text = "time,value\n120,30\n0,10\n60,20\n60,40";
    expect([...(await read(text, { reading: { kind: "rate", per: 1 } })).curve.rate]).toEqual([10, 30, 30]);
    expect([...(await read(text, { reading: { kind: "count" } })).curve.rate]).toEqual([10 / 60, 1, 0.5]);
  });
  it("bridges missing rows and empty cells, or reads them as no traffic", async () => {
    const text = "time,rps\n0,10\n60,\n120,null\n180,40\n240,40\n420,10\n480,10";
    const line = (await read(text)).curve;
    expect([...line.rate]).toEqual([10, 20, 30, 40, 40, 30, 20, 10, 10]);
    expect(line).toMatchObject({ gaps: 2, longestGapSec: 120, gapFill: "line" });
    expect([...(await read(text, { gaps: "zero" })).curve.rate]).toEqual([10, 0, 0, 40, 40, 0, 0, 10, 10]);
  });
  it("counts at uneven times have nothing in between", async () => {
    const { curve } = await read("time,count\n0,5\n7,5\n10,5\n25,5\n26,5\n59,5");
    expect(curve.gapFill).toBe("zero");
    expect(curve.total).toBeCloseTo(30);
  });
  it("no header, quoted cells with separators and line breaks, text rows in between", async () => {
    const text =
      '2024-05-30 00:00,"1,200","a, b"\n2024-05-30 00:01,"1,300","line\nbreak"\ntotal,,\n2024-05-30 00:02,"1,250",x';
    const { layout, rows, curve } = await read(text, { reading: { kind: "rate", per: 1 } });
    expect(layout.columns.map((c) => c.name)).toEqual(["", "", ""]);
    expect(layout.columns[1].letter).toBe("B");
    expect(layout.decimalUnsure).toBe(true);
    expect(rows).toMatchObject({ rows: 4, skipped: 1 });
    expect([...curve.rate]).toEqual([1200, 1300, 1250]);
  });
  it("a stray quote doesn't swallow the file", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => `${i * 60},${i === 3 ? '"5' : 5},ok`);
    const { rows: read1 } = await read(`time,rps,note\n${rows.join("\n")}`);
    expect(read1.rows).toBe(2000);
  });
  it("negative numbers are zero, and counted", async () => {
    const { rows, curve } = await read("time,rps\n0,5\n60,-3\n120,5");
    expect(rows.negative).toBe(1);
    expect([...curve.rate]).toEqual([5, 0, 5]);
  });
  it("adds columns up", async () => {
    const { curve } = await read("time,web rps,app rps\n0,1,2\n60,3,4", { values: [1, 2] });
    expect([...curve.rate]).toEqual([3, 7]);
  });
  it("all zero is a curve with nothing in it", async () => {
    expect((await read("time,rps\n0,0\n60,0\n120,0")).curve).toMatchObject({ peak: 0, total: 0 });
  });
  it.each([
    ["", "empty"],
    ["5\n6\n7", "oneColumn"],
    ["just some text\nand another line", "oneColumn"],
    ["name,city\nAnn,Oslo\nBo,Rome", "noNumbers"],
    ["name,amount\nAnn,5\nBo,-7\nCy,3", "noTimes"],
    ["time,rps\n2024-05-30,5", "oneRow"],
    ["time,rps\n2024-05-30,5\n2024-05-30,6", "sameTime"],
    ["time,rps\n1970-01-01 00:00:00,5\n2024-05-30 00:00:01,5\n2024-05-30 00:00:02,5\n2024-05-30 00:00:03,5", "tooLong"],
  ])("%j says why it can't be read: %s", async (text, why) => expect(await problem(text)).toBe(why));

  it("a million rows, in slices that can be stopped", async () => {
    const rows = new Array<string>(1_000_000);
    for (let i = 0; i < rows.length; i++) rows[i] = `${SAMPLE_START + i},${i % 100}`;
    const text = `timestamp,rps\n${rows.join("\n")}`;
    const { curve, rows: seen } = await read(text);
    expect(seen.rows).toBe(1_000_000);
    expect(curve.total).toBe(49_500_000);
    const stop = new AbortController();
    const layout = readLayout(text);
    const scan = scanRows(text, { ...layout, timeFormat: "s", values: [1] }, stop.signal);
    stop.abort();
    await expect(scan).rejects.toThrow();
  });
});
