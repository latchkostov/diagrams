import { expect, it, describe } from "vitest";
import { decodeText, detectDelimiter, parseMeasure, parseNumber, parseTime } from "./cells";
import { clockOffset, isTraffic, readLayout, readingHint, TrafficError, type Reading } from "./layout";
import { questions, type Answers } from "./questions";
import { isLog, scanRows, toCurve } from "./rows";
import { SAMPLE_START, samples, shopRate, utf16 } from "./samples";

const TOTAL = Array.from({ length: 1440 }, (_, i) => shopRate(i * 60) * 60).reduce((a, b) => a + b);
const PEAK = 312;

/** The reading given wins over the file's own; the first answer stands for what would be asked. */
async function read(text: string, { reading: told, ...answers }: Answers & { reading?: Reading } = {}) {
  const layout = readLayout(text);
  const { asks } = questions(layout, {});
  const time = layout.columns[layout.time];
  const { columns, options, hint, timeFormat } = questions(layout, {
    timeFormat: time.timeAsk && time.times[0],
    decimal: ".",
    ...answers,
  });
  const rows = await scanRows(text, columns!);
  const reading = told ?? hint?.reading;
  const value = layout.columns[typeof answers.value === "number" ? answers.value : layout.value!];
  return { layout, asks, rows, hint, curve: reading! && toCurve(rows, reading, options), timeFormat, value };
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
  it.each([
    "count",
    "count(*)",
    "count_",
    "Event count",
    "Count of records",
    "sum:web.hits{*}.as_count()",
    "number of requests",
    "Total Requests (Sum)",
  ])("%s is a count per row", (name) => expect(readingHint(name, "")?.reading).toEqual({ kind: "count" }));
  it.each([
    "requests",
    "value",
    "shop",
    "http_requests_total",
    "traffic",
    "Series A",
    "hits",
    "totalRequests",
    "RequestCount",
    "request_count",
    "sum:web.hits{*}",
    "count(up)",
    "count(distinct user)",
    "sum(http_requests_total)",
    "requests per second, by the minute: 5/min",
  ])("%s alone says nothing: the person is asked", (name) => expect(readingHint(name, "")).toBeUndefined());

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
  const column = (cells: string[], name = "time") =>
    readLayout([`${name},rps`, ...cells.map((c, i) => `${c},${i}.5`)].join("\n")).columns[0];
  it.each([
    [["1717027200", "1717027500"], "time", "s"],
    [["1717027200000", "1717027500000"], "time", "ms"],
    [["45442.0", "45442.0034722", "45442.0069444"], "time", "sheet"],
    [["46034", "46035", "46036"], "Date", "sheet"],
    [["20260101", "20260102"], "Date", "compact"],
    [["2026010100", "2026010101"], "Date + hour", "compact"],
    [["0", "300", "600"], "seconds", "elapsed"],
    [["0", "300", "600"], "elapsed_ms", "elapsedMs"],
    [["0", "5", "10"], "minutes", "minutes"],
    [["0", "1", "2"], "Nth hour", "hours"],
    [["0000", "0001", "0002"], "Nth day", "days"],
    [["00:00", "00:05", "00:10"], "time", "clock"],
    [["13/06/2024", "14/06/2024"], "time", "dmy"],
    [["06/13/2024", "06/14/2024"], "time", "mdy"],
    [["01.06.2024", "02.06.2024"], "time", "dmy"],
    [["01/01/2024 10:00", "01/01/2024 11:00"], "time", "mdy"],
  ] as const)("%j called %s can only be read as %s: no choice", (cells, name, format) => {
    const { times, timeAsk } = column([...cells], name);
    expect(times).toEqual([format]);
    expect(timeAsk).toBeUndefined();
  });
  it("asks about a date with two readings, with one of the file's own", () => {
    const { times, timeAsk } = column(["01/01/2024", "01/06/2024 10:00", "02/06/2024 10:00"]);
    expect(times).toEqual(["mdy", "dmy"]);
    expect(timeAsk).toEqual({ what: "date", example: "01/06/2024", quiet: false });
  });
  it("one day either way changes only its name: said, not asked", () => {
    expect(column(["12/01/2026 13:05", "12/01/2026 13:10"]).timeAsk).toEqual({
      what: "date",
      example: "12/01/2026",
      quiet: true,
    });
  });
  it("one day at the start of a long file isn't the whole file", async () => {
    const day = (d: string, n: number) =>
      Array.from(
        { length: n },
        (_, i) =>
          `${d}/01/2026 ${String(Math.floor(i / 60) % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")},5`,
      );
    const text = ["time,req/s", ...day("11", 1440), ...day("12", 1440), ...day("13", 30)].join("\n");
    expect(readLayout(text).columns[0].times).toEqual(["dmy"]);
  });
  it.each(["day", "date", "hour", "time", "t", "timestamp", "elapsed"])(
    "0, 1, 2 in a column called %s never means seconds unasked",
    (name) => {
      const { times, timeAsk } = column(["0", "1", "2"], name);
      if (!timeAsk) expect(times).toEqual([name === "day" ? "days" : "hours"]);
      else expect(timeAsk).toMatchObject({ what: "unit", example: "1" });
    },
  );
  it("a clock that goes past midnight goes on", async () => {
    const { curve } = await read("time,rps\n23:50,1\n23:55,2\n00:00,3\n00:05,4");
    expect([...curve.rate]).toEqual([1, 2, 3, 4]);
    expect(curve.step).toBe(300);
  });
});

const stamp = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 19).replace("T", " ");
describe("clock changes", () => {
  const PER = 300;
  /** Five-minute counts of a steady 10/s in a place's own time: `from` to `to` in UTC, with its offset at each. */
  const local = (from: number, to: number, offset: (t: number) => number, zone?: (t: number) => string) => {
    const rows = ["time,count"];
    for (let t = from; t < to; t += PER) rows.push(`${stamp(t + offset(t) * 3600)}${zone ? ` ${zone(t)}` : ""},3000`);
    return rows;
  };
  const autumn = Date.UTC(2026, 10, 1, 6) / 1000;
  const spring = Date.UTC(2026, 2, 8, 7) / 1000;
  const cases = [
    ["autumn", local(autumn - 7200, autumn + 7200, (t) => (t < autumn ? -4 : -5))],
    [
      "autumn, named",
      local(
        autumn - 7200,
        autumn + 7200,
        (t) => (t < autumn ? -4 : -5),
        (t) => (t < autumn ? "EDT" : "EST"),
      ),
    ],
    ["spring", local(spring - 7200, spring + 7200, (t) => (t < spring ? -5 : -4))],
    [
      "spring, named",
      local(
        spring - 7200,
        spring + 7200,
        (t) => (t < spring ? -5 : -4),
        (t) => (t < spring ? "EST" : "EDT"),
      ),
    ],
  ] as const;
  it.each(cases)("%s: four steady hours stay four steady hours", async (_, rows) => {
    for (const text of [rows.join("\n"), [rows[0], ...rows.slice(1).reverse()].join("\n")]) {
      const { curve } = await read(text);
      expect(curve.rate.length).toBe(48);
      expect([Math.min(...curve.rate), curve.peak]).toEqual([10, 10]);
      expect(curve.total).toBe(144_000);
      expect(curve.gaps).toBe(0);
    }
  });
  it("hourly rows that repeat an hour on that night are two hours", async () => {
    const rows = ["2026-11-01 00:00", "2026-11-01 01:00", "2026-11-01 01:00", "2026-11-01 02:00"];
    const { curve } = await read(["time,count", ...rows.map((t) => `${t},36000`)].join("\n"));
    expect([...curve.rate]).toEqual([10, 10, 10, 10]);
    // On a Tuesday afternoon they are one hour, twice.
    const same = ["2026-11-03 14:00", "2026-11-03 15:00", "2026-11-03 15:00", "2026-11-03 16:00"];
    expect([...(await read(["time,count", ...same.map((t) => `${t},36000`)].join("\n"))).curve.rate]).toEqual([
      10, 20, 10,
    ]);
  });
  it.each([
    ["in UTC", (t: string) => `${t}Z`, "2026-03-08"],
    ["on a day without a change", (t: string) => t, "2026-03-10"],
  ])("a missing hour %s is a gap like any other", async (_, write, day) => {
    const times = ["01:45", "01:50", "01:55", "03:00", "03:05", "03:10"].map((t) => write(`${day}T${t}:00`));
    const { curve } = await read(["time,req/s", ...times.map((t) => `${t},10`)].join("\n"));
    expect(curve).toMatchObject({ gaps: 1, longestGapSec: 3600, clockChanges: [] });
  });
});

describe("a first or last row that covers less time", () => {
  const at = (rows: [string, number][], name = "count") =>
    [`time,${name}`, ...rows.map(([t, n]) => `2026-01-12T${t}:00Z,${n}`)].join("\n");
  it("a last one is divided by the time since the row before", async () => {
    const three = await read(
      at([
        ["10:00", 3000],
        ["10:05", 3000],
        ["10:10", 3000],
        ["10:13", 1800],
      ]),
    );
    expect([three.curve.peak, Math.min(...three.curve.rate), three.curve.total]).toEqual([10, 10, 10_800]);
    // It ends when the data does.
    expect(three.curve.start + three.curve.rate.length * three.curve.step).toBe(Date.UTC(2026, 0, 12, 10, 13) / 1000);
    expect(three.curve.rowSec).toBe(300);
  });
  it("both at once: neither length is known, so both are left out", async () => {
    const { curve } = await read(
      at([
        ["10:03", 1200],
        ["10:05", 3000],
        ["10:10", 3000],
        ["10:15", 3000],
        ["10:17", 1200],
      ]),
    );
    expect(curve).toMatchObject({ leftOut: 2, peak: 10, total: 9000, gaps: 0 });
  });
  it("a rate is right however long it lasts", async () => {
    const { curve } = await read(
      at(
        [
          ["10:00", 10],
          ["10:05", 10],
          ["10:10", 10],
          ["10:12", 50],
        ],
        "req/s",
      ),
    );
    expect(curve.peak).toBe(50);
    expect(curve.total).toBe(10 * 720 + 50 * 300);
  });
  it("a counter's last growth too", async () => {
    const { curve } = await read(
      at(
        [
          ["10:00", 0],
          ["10:05", 3000],
          ["10:10", 6000],
          ["10:12", 7200],
        ],
        "http_requests_total",
      ),
    );
    expect([curve.peak, curve.total]).toEqual([10, 7200]);
  });
});

describe("one row per request", () => {
  it("bursts are bursts: nothing is made up between them", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => {
      const at = SAMPLE_START + Math.floor(i / 100) * 180 + (i % 100) / 1000;
      return `${new Date(at * 1000).toISOString()},1`;
    });
    const { curve, rows: seen } = await read(`timestamp,count\n${rows.join("\n")}`);
    expect(isLog(seen)).toBe(true);
    expect(curve.total).toBeCloseTo(2000);
    // A burst of 100 in a step of 30 s, counted 3.4 times in a minute on average.
    expect(curve.rowSec).toBe(15);
    expect(curve.peak).toBeCloseTo(100 / 15);
    expect(curve.rate.filter((r) => r > 0)).toHaveLength(20);
  });
  it("an export of orders: neither its numbers nor its prices are requests", async () => {
    const text = [
      "Order Id,Created at,Total price,Quantity,Status code",
      ...Array.from(
        { length: 90 },
        (_, i) => `${5000 + i},${stamp(SAMPLE_START + i * 40 + ((i * 7) % 30))},19.95,1,200`,
      ),
    ].join("\n");
    const { layout, asks } = await read(text, { value: null, reading: { kind: "rows" } });
    expect(asks).toEqual(["reading"]);
    expect(layout.value === null || layout.columns[layout.value].name).toBe("Quantity");
  });
  it.each([
    "status",
    "sc-status",
    "status_code",
    "code",
    "target_port",
    "clientPort",
    "bytes",
    "sc-bytes",
    "duration",
    "user_id",
    "userId",
    "id",
  ])("a column called %s is never proposed", (name) => {
    const text = [`time,${name}`, "2026-01-12T10:00:00Z,200", "2026-01-12T10:00:07Z,404", "2026-01-12T10:00:09Z,200"];
    expect(readLayout(text.join("\n")).value).toBeNull();
  });
  it.each(["error_rate", "traffic"])("percentages (%s) are never proposed", (name) => {
    expect(readLayout(`time,${name}\n2026-01-12T10:00:00Z,1.5%\n2026-01-12T10:01:00Z,2.5%`).value).toBeNull();
  });
});

describe("words that look like more than they say", () => {
  it.each([
    ["operations per second", ""],
    ["registrations", ""],
    ['rate(http_requests_total{status="200"}[5m])', ""],
    ['sum by (code) (rate(http_requests_total{path="/s"}[5m]))', ""],
    ["page views", ""],
  ])("%s can be traffic", (name, unit) => expect(isTraffic(name, unit)).toBe(true));
  it("a histogram's count is a running total when the file shows it is one", () => {
    const rows = "\n0,1,10\n60,2,20\n120,3,30";
    expect(readLayout(`seconds,shop_sum,shop_count${rows}`).hints.get(2)?.reading.kind).toBe("total");
    expect(readLayout(`seconds,shop_size,shop_count${rows}`).hints.get(2)).toBeUndefined();
  });
  it("a count that only ever rises may be a running total: asked", () => {
    const rows = Array.from({ length: 12 }, (_, i) => `2026-01-12T10:${10 + i}:00Z,${1000 + i * 70}`);
    expect(readLayout(["time,count", ...rows].join("\n")).hints.size).toBe(0);
  });
  it("two units in one column aren't one", () => {
    expect(readLayout("time,shop\n2026-01-12 10:00,5 req/s\n2026-01-12 10:01,9 req/min").hints.size).toBe(0);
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
    expect(layout.columns[1].decimalAsk).toBe("1,200");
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
  it("a series' own gap in a file of rates is a gap", async () => {
    const text = "seconds,shop,req/s\n0,a,10\n0,b,5\n60,a,10\n120,a,10\n120,b,5";
    expect((await read(text)).curve).toMatchObject({ gaps: 1, longestGapSec: 60, peak: 15, total: 2700 });
    expect((await read(text, { gaps: "zero" })).curve).toMatchObject({ gaps: 1, total: 2400 });
  });
  it("a day and its hours in two columns", async () => {
    const text = "Date,Time,req/s\n2026-01-12,23:00,1\n2026-01-13,00:00,2\n2026-01-13,01:00,3";
    expect([...(await read(text)).curve.rate]).toEqual([1, 2, 3]);
  });
  it("knows the clock of an American file", () => {
    const text = "time,req/s\n05/30/2024 19:40:00 -05:00,10\n05/30/2024 19:45:00 -05:00,20";
    expect(clockOffset(text, readLayout(text), 0, "mdy")).toBe(-18_000);
  });
  it("adds columns up", async () => {
    const { curve } = await read("time,web rps,app rps\n0,1,2\n60,3,4", { value: "all" });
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
    ["Label,2026-01-12 10:00,2026-01-12 10:05,2026-01-12 10:10\nRequestCount,3000,6000,3000", "sideways"],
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
    const scan = scanRows(text, questions(layout, {}).columns!, stop.signal);
    stop.abort();
    await expect(scan).rejects.toThrow();
  });
});
