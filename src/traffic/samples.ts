// Made-up exports of one small shop's day, in the layouts docs/research/traffic-csv.md describes. For tests and the Lab.

const DAY = 86_400;
/** 30 May 2024, 00:00 UTC. */
export const SAMPLE_START = 1_717_027_200;

/** Requests per second at a time of day: a quiet night, a lunch bump and an evening peak at 19:40. */
export function shopRate(second: number): number {
  const hour = (second % DAY) / 3600;
  const bump = (at: number, width: number, height: number) => height * Math.exp(-(((hour - at) / width) ** 2));
  return 12 + bump(12.5, 2.2, 110) + bump(19 + 2 / 3, 1.6, 300);
}

const every = (step: number, seconds = DAY) => Array.from({ length: seconds / step }, (_, i) => i * step);
const iso = (second: number) => new Date((SAMPLE_START + second) * 1000).toISOString();
const plain = (second: number) => iso(second).slice(0, 19).replace("T", " ");
const lines = (rows: string[], newline = "\n") => rows.join(newline);

export const samples = {
  /** Panel ▸ Inspect ▸ Data ▸ Download CSV, series joined by time. */
  grafana: () =>
    lines(
      [
        '"Time","rate(http_requests_total{job=""shop""}[5m])","p95 latency","errors/s"',
        ...every(300).map((s) => `${plain(s)},${shopRate(s).toFixed(4)},${(80 + shopRate(s) / 5).toFixed(2)},0.1`),
      ],
      "\r\n",
    ),
  /** The same with Formatted data: units in the cells. */
  grafanaFormatted: () =>
    lines(
      [
        'sep=,\r\n"Time","shop"',
        ...every(300).map((s) => {
          const r = shopRate(s) * 10;
          return `${plain(s)},${r >= 1000 ? `${(r / 1000).toFixed(2)} K req/s` : `${r.toFixed(1)} req/s`}`;
        }),
      ],
      "\r\n",
    ),
  /** Download for Excel: tabs (and UTF-16 bytes, see `utf16`). */
  grafanaExcel: () =>
    lines(['"Time"\t"req/s"', ...every(300).map((s) => `${plain(s)}\t${shopRate(s).toFixed(3)}`)], "\r\n"),
  /** A metric graph: rows of names and values above the data, requests per 5 minutes. */
  cloudwatch: () =>
    lines([
      "Full label,RequestCount",
      "Label,RequestCount",
      "Namespace,AWS/ApplicationELB",
      "Statistic,Sum",
      "Period,300",
      "",
      ...every(300).map((s) => `${plain(s).replaceAll("-", "/")},${Math.round(shopRate(s) * 300)}`),
    ]),
  cloudfront: () =>
    lines([
      "Version,1.0",
      "Report,Metrics",
      "DistributionID,E1EXAMPLE",
      `StartDateUTC,${iso(0)}`,
      `EndDateUTC,${iso(DAY)}`,
      `GeneratedTimeUTC,${iso(DAY)}`,
      "Granularity,ONE_HOUR",
      "",
      "DistributionID,FriendlyName,TimeBucket,Requests,BytesDownloaded,TotalErrorRatePct",
      ...every(3600).map(
        (s) =>
          `E1EXAMPLE,shop.example,${iso(s)},${Math.round(shopRate(s) * 3600)},${Math.round(shopRate(s) * 9e6)},0.4`,
      ),
    ]),
  logsInsights: () =>
    lines(["bin(5m),count(*)", ...every(300).map((s) => `${plain(s)}.000,${Math.round(shopRate(s) * 300)}`)].reverse())
      .split("\n")
      .sort((a) => (a.startsWith("bin") ? -1 : 0))
      .join("\n"),
  /** One column per series. */
  datadog: () =>
    lines([
      "time,sum:trace.web.request.hits{service:shop}.as_rate(),avg:trace.web.request.duration{service:shop}",
      ...every(300).map((s) => `${iso(s)},${shopRate(s).toFixed(3)},0.08`),
    ]),
  /** One row per time and group. */
  datadogGroups: () =>
    lines([
      "timestamp,group,value",
      ...every(300).flatMap((s) => [
        `${(SAMPLE_START + s) * 1000},region:eu,${(shopRate(s) * 0.75).toFixed(3)}`,
        `${(SAMPLE_START + s) * 1000},region:us,${(shopRate(s) * 0.25).toFixed(3)}`,
      ]),
    ]),
  /** A tool on top of the HTTP API: labels, value, Unix seconds with a fraction. The counter itself, not its rate. */
  prometheus: () => {
    let sum = 81_000;
    return lines([
      "__name__,job,value,timestamp",
      ...every(60).map((s) => {
        const row = `http_requests_total,shop,${Math.round(sum)},${SAMPLE_START + s}.781`;
        sum += shopRate(s) * 60;
        return row;
      }),
    ]);
  },
  /** A German spreadsheet: semicolons, decimal commas, dots in dates and thousands. */
  spreadsheet: () => {
    const german = new Intl.NumberFormat("de", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return lines(
      [
        "Uhrzeit;Anfragen pro Minute",
        ...every(900).map((s) => {
          const [y, m, d] = plain(s).slice(0, 10).split("-");
          return `${d}.${m}.${y} ${plain(s).slice(11, 16)};${german.format(shopRate(s) * 60)}`;
        }),
      ],
      "\r\n",
    );
  },
} satisfies Record<string, () => string>;

export function utf16(text: string): Uint8Array {
  return new Uint8Array(Uint16Array.from(`\ufeff${text}`, (c) => c.charCodeAt(0)).buffer);
}
