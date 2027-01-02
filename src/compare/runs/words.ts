import { driverName, formatDay, formatMoney, formatQuantity, unknownText } from "../../cost/format";
import { t } from "../../i18n";
import { formatDuration, formatList, formatNumber } from "../../i18n/format";
import { stencilLabel } from "../../i18n/stencils";
import { isolate } from "../../live/bidi";
import { getStencil } from "../../stencils/registry";
import { flat, literal } from "../exportText";
import type { Judged, Missing, RunRow, Values, Verdict } from "./judge";
import { SIDES, type Refused, type Remark, type Side, type Traffic, type Versions } from "./plan";
import type { RunsEnd } from "./play";
import type { Amount, MonthlyUse, UseRow } from "./use";

// The comparison of two versions' runs in words: the table on screen and the copied one say the same.

/** One line of the table. */
export interface Line extends Record<Side, string> {
  key: string;
  label: string;
  verdict?: string;
  tone?: Verdict;
  /** Why there's no verdict. */
  note?: string;
}

const number = (n: number, digits = 0) => isolate(formatNumber(n, { maximumFractionDigits: digits }));

/** What something is called: the newer version's name, or the older one's for what only that has. */
export function namesIn({ older, newer }: Versions): (id: string) => string {
  const names = new Map<string, string>();
  for (const d of [older, newer]) {
    for (const g of d.groups ?? []) names.set(g.id, g.label.trim() || t("chrome.untitledBoundary"));
    for (const n of d.nodes) names.set(n.id, n.label.trim() || stencilLabel(getStencil(n.stencil)));
  }
  for (const d of [older, newer])
    for (const e of d.edges)
      names.set(
        e.id,
        e.label?.trim() ||
          t("compareRuns.connection", {
            from: isolate(names.get(e.from) ?? e.from),
            to: isolate(names.get(e.to) ?? e.to),
          }),
      );
  return (id) => isolate(names.get(id) ?? id);
}

/** "240 ms", or "240 ms to 310 ms" where the two runs read differently. */
function range(values: Values, text: (value: number) => string): string {
  const [low, high] = [Math.min(...values), Math.max(...values)].map(text);
  return low === high ? low : t("compareRuns.range", { low, high });
}
const count = (n: number) => number(Math.round(n));
/** A share of all that was sent. Some is never shown as none. */
const share = (part: number) => {
  const shown = (fraction: number) =>
    isolate(formatNumber(fraction, { style: "percent", maximumFractionDigits: fraction < 0.1 ? 1 : 0 }));
  return part > 0 && part < 0.001 ? t("compareRuns.under", { value: shown(0.001) }) : shown(part);
};
const duration = (ms: number) => isolate(formatDuration(Math.round(ms)));

const verdictText = (verdict: Verdict): string =>
  ({
    better: () => t("compareRuns.better"),
    worse: () => t("compareRuns.worse"),
    same: () => t("compareRuns.same"),
    unclear: () => t("compareRuns.unclear"),
  })[verdict]();

function rowLabel(row: RunRow, name: (id: string) => string): string {
  switch (row.kind) {
    case "short":
      return t("compareRuns.short");
    case "open":
      return t("compareRuns.open");
    case "finished":
      return t("compareRuns.finished");
    case "deadLettered":
      return t("compareRuns.deadLettered");
    case "standIns":
      return t("compareRuns.standIns");
    case "backlog":
      return t("compareRuns.backlog");
    case "time":
      return timeLabel(row.percentile, name(row.node));
    case "expectation":
      return t("compareRuns.expectation", { label: isolate(row.label) });
  }
}
const timeLabel = (percentile: "p50" | "p95", name: string) =>
  percentile === "p50" ? t("compareRuns.p50", { name }) : t("compareRuns.p95", { name });

function cell(row: RunRow, side: Side, sent: number, name: (id: string) => string): string {
  if (row.kind === "expectation") return row[side] ? t("compareRuns.met") : t("compareRuns.notMet");
  const values = row[side];
  if (row.kind === "time") return range(values, duration);
  if (row.kind === "finished") return range(values, (n) => number(n, n < 10 ? 1 : 0));
  const text = range(values, count);
  if (row.kind === "short" || row.kind === "open")
    return t("compareRuns.ofAll", { count: text, share: range(values, (n) => share(n / sent)) });
  const at = row.kind === "backlog" && Math.max(...values) >= 0.5 ? row.at[side] : undefined;
  return at === undefined ? text : t("compareRuns.at", { count: text, name: name(at) });
}

export const linesOf = ({ rows, sent }: Judged, name: (id: string) => string): Line[] =>
  rows.map((row) => ({
    key:
      row.kind === "time"
        ? `${row.percentile}-${row.node}`
        : row.kind === "expectation"
          ? `expectation-${rows.filter((r) => r.kind === "expectation").indexOf(row)}`
          : row.kind,
    label: rowLabel(row, name),
    older: cell(row, "older", sent, name),
    newer: cell(row, "newer", sent, name),
    ...(row.verdict && { verdict: verdictText(row.verdict), tone: row.verdict }),
    ...(row.kind === "time" && row.held && { note: t("compareRuns.held") }),
  }));

const reasonOf = (amount: Amount) => ("why" in amount ? amount.why : undefined);
const amountLabel = (row: UseRow) =>
  t("compareRuns.useOf", {
    what: isolate(stencilLabel(getStencil(row.stencil))),
    unit: driverName(row.driver, row.kind),
  });

/** Monthly use: what differs and is known in both versions, the cost first. */
export function monthlyLines(use: MonthlyUse): Line[] {
  const amount = (a: Amount) => ("quantity" in a ? isolate(formatQuantity(a.quantity)) : t("compareRuns.none"));
  const money = (value: number) => isolate(formatMoney(value, use.cost!.currency));
  return [
    ...(use.cost
      ? [
          {
            key: "cost",
            label: t("compareRuns.cost", { date: isolate(formatDay(use.cost.asOf)) }),
            older: money(use.cost.older),
            newer: money(use.cost.newer),
          },
        ]
      : []),
    ...use.rows.flatMap((row) =>
      SIDES.some((side) => reasonOf(row[side]))
        ? []
        : [
            {
              key: `use-${row.stencil}-${row.driver}`,
              label: amountLabel(row),
              older: amount(row.older),
              newer: amount(row.newer),
            },
          ],
    ),
  ];
}

/** What kept monthly use from being told: each reason once, with the kinds of component it's about. */
function monthlyGaps(use: MonthlyUse): string[] {
  const gaps = new Map<string, Set<string>>();
  for (const row of use.rows) {
    const reasons = SIDES.map((side) => reasonOf(row[side]));
    // Nothing gets there in either version, or it isn't there in one: that is no gap.
    if (reasons.every((why, i) => why === "noTraffic" || (why === undefined && "none" in row[SIDES[i]]))) continue;
    const why = reasons.find((r) => r !== undefined);
    if (why === undefined) continue;
    const reason = why === "limit" ? t("compareRuns.useLimit") : unknownText(why);
    gaps.set(reason, (gaps.get(reason) ?? new Set()).add(isolate(stencilLabel(getStencil(row.stencil)))));
  }
  return [
    ...[...gaps].map(([reason, what]) => t("compareRuns.useGap", { what: listed([...what]), reason })),
    ...(use.unpriced ? [t("compareRuns.unpriced")] : []),
    ...(use.notCounted.length ? [t("compareRuns.noRule", { names: listed(use.notCounted.map(isolate)) })] : []),
  ];
}

/** Names before "and 4 more". */
const NAMES = 6;
const listed = (names: string[]) =>
  formatList(
    names.length > NAMES + 1
      ? [...names.slice(0, NAMES), t("compareRuns.more", { count: names.length - NAMES })]
      : names,
  );

export function trafficName(saved: Traffic["saved"]): string {
  if (!saved) return t("compareRuns.freePlay");
  return saved.from === "both"
    ? saved.title
    : t("compareRuns.trafficIn", { title: isolate(saved.title), side: saved.from });
}

export function refusalText({ saved, refusal }: Refused, name: (id: string) => string): string {
  const title = isolate(trafficName(saved));
  switch (refusal.why) {
    case "sender":
      return t("compareRuns.refusedSender", { title, name: name(refusal.id), side: refusal.in });
    case "changed":
      return t("compareRuns.refusedChange", { title, name: name(refusal.id), side: refusal.in });
    case "mix":
      return t("compareRuns.refusedMix", { title, name: name(refusal.id) });
    case "invalid":
      return t("compareRuns.refusedInvalid", { title, side: refusal.in, reason: refusal.text });
    case "none":
      return saved ? t("compareRuns.refusedEmpty", { title }) : t("compareRuns.refusedNone", { title });
  }
}

/** What to know about the traffic that was played. */
function remarkText(remark: Remark, name: (id: string) => string): string {
  switch (remark.kind) {
    case "silent":
      return remark.why === "only"
        ? t("compareRuns.silentOnly", { name: name(remark.id), side: remark.in })
        : t("compareRuns.silentMix", { name: name(remark.id) });
    case "rate":
      return t("compareRuns.rate", {
        name: name(remark.id),
        older: number(remark.older, 2),
        newer: number(remark.newer, 2),
      });
    case "settings":
      return t("compareRuns.settings", { names: listed([...new Set(remark.ids.map(name))]) });
    case "expectation":
      return t("compareRuns.expectationOnly", { label: isolate(remark.label), side: remark.in });
    case "model":
      return t("compareRuns.model");
  }
}

function missingText(missing: Missing, name: (id: string) => string): string {
  switch (missing.kind) {
    case "time":
      return missing.why === "few"
        ? t("compareRuns.timeFew", { what: timeLabel(missing.percentile!, name(missing.node)) })
        : t("compareRuns.timeSince", { name: name(missing.node) });
    case "times":
      return missing.in ? t("compareRuns.timesIn", { side: missing.in }) : t("compareRuns.times");
    case "finished":
      return t("compareRuns.atOnce");
    case "expectation": {
      const label = isolate(missing.label);
      if (missing.why === "disagree") return t("compareRuns.expectationDisagree", { label, side: missing.in });
      return missing.why === "pending"
        ? t("compareRuns.expectationPending", { label, side: missing.in })
        : t("compareRuns.expectationUnmeasured", { label, side: missing.in });
    }
  }
}

/** Everything the table says, and everything it can't. */
export interface Report {
  lead: string;
  lines: Line[];
  use: Line[];
  /** What to know to read the table. */
  remarks: string[];
  /** What wasn't compared, and why. */
  missing: string[];
  steady: boolean;
}

const aboutTraffic = (r: Remark) => r.kind === "rate" || r.kind === "settings" || r.kind === "model";

export function reportOf(
  judged: Judged,
  use: MonthlyUse | undefined,
  traffic: Traffic,
  name: (id: string) => string,
  guessed: boolean,
): Report {
  const scale = Math.max(...judged.scales);
  const say = (remarks: Remark[]) => remarks.map((r) => remarkText(r, name));
  const lines = use ? monthlyLines(use) : [];
  return {
    lead: t("compareRuns.lead", { count: judged.sent, time: isolate(formatDuration(judged.playedMs)) }),
    lines: linesOf(judged, name),
    use: lines,
    remarks: [
      ...(judged.cut ? [t("compareRuns.cut")] : []),
      ...say(traffic.remarks.filter(aboutTraffic)),
      ...(scale > 1 ? [t("compareRuns.scale", { count: number(scale, scale < 10 ? 1 : 0) })] : []),
      ...(judged.rows.some((r) => r.kind === "time" && r.held) ? [t("compareRuns.heldWhy")] : []),
      ...(guessed ? [t("compareRuns.guessed")] : []),
    ],
    missing: [
      ...say(traffic.remarks.filter((r) => !aboutTraffic(r))),
      ...judged.missing.map((m) => missingText(m, name)),
      ...(use ? [...(lines.length ? [] : use.same ? [t("compareRuns.useSame")] : []), ...monthlyGaps(use)] : []),
    ],
    steady: !!use?.steady,
  };
}

/** Why there's no table. */
export const endText = (end: Exclude<RunsEnd, { end: "complete" }> | { end: "failed" | "unsupported" | "uneven" }) =>
  ({
    time: () => t("compareRuns.outOfTime"),
    tooBig: () => t("compareRuns.tooBig", { side: "side" in end ? end.side : "newer" }),
    failed: () => t("compareRuns.failed"),
    unsupported: () => t("compareRuns.unsupported"),
    uneven: () => t("compareRuns.uneven"),
  })[end.end]();

/** For a pull request. Names are taken literally, whatever they hold. */
export function runsMarkdown(report: Report, names: Record<Side, string>, traffic: Traffic): string {
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const text = (s: string) => literal(s);
  const verdict = (line: Line) => text(line.verdict ?? line.note ?? "");
  const section = (heading: string, items: readonly string[]) =>
    items.length ? ["", `**${flat(heading)}**`, "", ...items.map((item) => `- ${text(item)}`)] : [];
  return `${[
    `### ${flat(t("compareRuns.title", { older: literal(names.older), newer: literal(names.newer) }))}`,
    "",
    text(t("compareRuns.trafficLine", { traffic: trafficName(traffic.saved) })),
    text(report.lead),
    "",
    row(["", text(t("compare.older")), text(t("compare.newer")), text(t("compareRuns.difference"))]),
    row(["---", "---", "---", "---"]),
    ...report.lines.map((l) => row([text(l.label), text(l.older), text(l.newer), verdict(l)])),
    ...report.use.map((l) => row([text(l.label), text(l.older), text(l.newer), ""])),
    ...section(t("compareRuns.remarks"), report.remarks),
    ...section(t("compareRuns.missing"), report.missing),
    "",
    text(t("compareRuns.aboutNotReal")),
    ...(report.use.length ? [text(t("compareRuns.aboutUse"))] : []),
  ].join("\n")}\n`;
}
