import { driverName, formatDay, formatMoney, formatQuantity, unknownText } from "../../cost/format";
import type { Unknown } from "../../cost/usage";
import { t } from "../../i18n";
import { formatDuration, formatList, formatNumber } from "../../i18n/format";
import { stencilLabel } from "../../i18n/stencils";
import { isolate } from "../../live/bidi";
import { getStencil } from "../../stencils/registry";
import { literal } from "../exportText";
import { fromTo } from "../fromTo";
import type { Judged, Missing, RunRow, Values, Verdict } from "./judge";
import {
  isRefused,
  RUN_LIMITS,
  RUNS,
  SIDES,
  type Refused,
  type Remark,
  type Side,
  type Traffic,
  type Versions,
} from "./plan";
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

/** What can be counted beside a number. */
type Part = "fallback" | "failed" | "waiting" | "rejected" | "blocked" | "dropped";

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
      names.set(e.id, e.label?.trim() || fromTo(names.get(e.from) ?? e.from, names.get(e.to) ?? e.to));
  return (id) => isolate(names.get(id) ?? id);
}

/** "240 ms", or "240 ms to 310 ms" where the runs read differently. */
function range(values: Values, text: (value: number) => string): string {
  const [low, high] = [Math.min(...values), Math.max(...values)].map(text);
  return low === high ? low : t("compareRuns.range", { low, high });
}
const count = (n: number) => number(Math.round(n));
/** A share of all that was sent. Some is never shown as none. */
const share = (part: number) =>
  isolate(
    formatNumber(part, {
      style: "percent",
      ...(part > 0 && part < 0.001 ? { maximumSignificantDigits: 1 } : { maximumFractionDigits: part < 0.1 ? 1 : 0 }),
    }),
  );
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
    case "requests":
      return t("compareRuns.requests", { name: name(row.node) });
    case "pace":
      return t("compareRuns.pace", { name: name(row.node) });
    case "work":
      return t("compareRuns.work", { name: name(row.node) });
    case "backlog":
      return t("compareRuns.backlog");
    case "time":
      return timeLabel(row.percentile, name(row.node));
    case "expectation":
      return t("compare.expectationNamed", { name: isolate(row.label) });
  }
}
const timeLabel = (percentile: "p50" | "p95", name: string) =>
  percentile === "p50" ? t("compareRuns.p50", { name }) : t("compareRuns.p95", { name });

const partText = (kind: Part, count: string): string =>
  ({
    fallback: () => t("compareRuns.byFallback", { count }),
    failed: () => t("compareRuns.failedToo", { count }),
    waiting: () => t("compareRuns.waiting", { count }),
    rejected: () => t("compareRuns.rejected", { count }),
    blocked: () => t("compareRuns.blocked", { count }),
    dropped: () => t("compareRuns.dropped", { count }),
  })[kind]();

function cell(row: RunRow, side: Side, name: (id: string) => string): string {
  if (row.kind === "expectation") return row[side] ? t("compareRuns.met") : t("compareRuns.notMet");
  const values = row[side];
  if (row.kind === "time") return range(values, duration);
  if (row.kind === "pace") return range(values, (n) => number(n, n < 10 ? 1 : 0));
  const text = range(values, count);
  if (row.kind === "backlog") {
    const at = Math.max(...values) >= 0.5 ? row.at[side] : undefined;
    return at === undefined ? text : t("compareRuns.at", { count: text, name: name(at) });
  }
  const own =
    row.kind === "requests"
      ? t("compareRuns.ofAll", { count: text, share: range(values, (n) => share(n / row.sent)) })
      : text;
  const parts = Object.entries(row.parts[side]) as [Part, Values][];
  return formatList([own, ...parts.map(([kind, all]) => partText(kind, range(all, count)))]);
}

export const linesOf = ({ rows }: Judged, name: (id: string) => string): Line[] =>
  rows.map((row) => ({
    key:
      row.kind === "time"
        ? `${row.percentile}-${row.node}`
        : row.kind === "expectation"
          ? `expectation-${rows.filter((r) => r.kind === "expectation").indexOf(row)}`
          : row.kind === "backlog"
            ? row.kind
            : `${row.kind}-${row.node}`,
    label: rowLabel(row, name),
    older: cell(row, "older", name),
    newer: cell(row, "newer", name),
    ...(row.verdict && { verdict: verdictText(row.verdict), tone: row.verdict }),
    ...("held" in row && row.held && { note: t("compareRuns.held") }),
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
  const gaps = new Map<Unknown | "limit", Set<string>>();
  for (const row of use.rows) {
    const reasons = SIDES.map((side) => reasonOf(row[side]));
    // Nothing gets there in either version, or it isn't there in one: that is no gap.
    if (reasons.every((why, i) => why === "noTraffic" || (why === undefined && "none" in row[SIDES[i]]))) continue;
    const why = reasons.find((r) => r !== undefined);
    if (why === undefined) continue;
    gaps.set(why, (gaps.get(why) ?? new Set()).add(isolate(stencilLabel(getStencil(row.stencil)))));
  }
  return [
    ...[...gaps].map(([why, kinds]) => {
      const what = listed([...kinds]);
      return why === "limit"
        ? t("compareRuns.useLimit", { what })
        : t("compareRuns.useGap", { what, reason: unknownText(why) });
    }),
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
      return saved ? t("compareRuns.refusedEmpty", { title }) : t("compareRuns.refusedNone");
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
        ? t("compareRuns.timeFew", { name: name(missing.node) })
        : t("compareRuns.timeSince", { name: name(missing.node) });
    case "requests":
      return t("compareRuns.noRequests");
    case "waits":
      return t("compareRuns.waits", { names: listed(missing.nodes.map(name)), side: missing.in });
    case "more":
      return t("compareRuns.moreRows", { count: missing.count });
    case "expectation": {
      const label = isolate(missing.label);
      if (missing.why === "disagree") return t("compareRuns.expectationDisagree", { label, side: missing.in });
      return missing.why === "pending"
        ? t("compareRuns.expectationPending", { label, side: missing.in })
        : t("compareRuns.expectationUnmeasured", { label, side: missing.in });
    }
  }
}

/** Everything there is to read, on screen and copied: both are made from this alone. */
export interface Report {
  lead: string;
  lines: Line[];
  use: Line[];
  /** What to know to read the table. */
  remarks: string[];
  /** What wasn't compared, and why. */
  missing: string[];
  about: string[];
}

const aboutTraffic = (r: Remark) => r.kind === "rate" || r.kind === "settings" || r.kind === "model";
const once = (texts: readonly string[]) => [...new Set(texts)];

/** What can't be played on both. */
export const refusalsIn = (all: readonly (Traffic | Refused)[], name: (id: string) => string): string[] =>
  once(all.filter(isRefused).map((one) => refusalText(one, name)));

export function reportOf(
  judged: Judged,
  use: MonthlyUse | "unsteady" | undefined,
  traffic: Traffic,
  all: readonly (Traffic | Refused)[],
  name: (id: string) => string,
  guessed: boolean,
): Report {
  const scale = Math.ceil(Math.max(...judged.scales));
  const say = (remarks: Remark[]) => remarks.map((r) => remarkText(r, name));
  const month = use === "unsteady" ? undefined : use;
  const lines = month ? monthlyLines(month) : [];
  const runs = RUNS;
  const time = (ms: number) => isolate(formatDuration(ms));
  return {
    lead:
      !traffic.saved && judged.sendingMs !== undefined && judged.sendingMs < RUN_LIMITS.freePlayMs
        ? t("compareRuns.leadFree", {
            count: judged.sent,
            sent: time(judged.sendingMs),
            time: time(judged.playedMs),
            runs,
          })
        : t("compareRuns.lead", { count: judged.sent, time: time(judged.playedMs), runs }),
    lines: linesOf(judged, name),
    use: lines,
    remarks: once([
      ...(judged.cut ? [t("compareRuns.cut")] : []),
      ...say(traffic.remarks.filter(aboutTraffic)),
      ...SIDES.flatMap((side) => {
        const names = judged.endsOnly[side].map(name);
        return names.length ? [t("compareRuns.ends", { names: listed(names), side })] : [];
      }),
      ...(scale > 1 ? [t("compareRuns.scale", { count: scale })] : []),
      ...(judged.rows.some((r) => "held" in r && r.held) ? [t("compareRuns.heldWhy")] : []),
      ...(guessed ? [t("compareRuns.guessed")] : []),
    ]),
    missing: once([
      ...say(traffic.remarks.filter((r) => !aboutTraffic(r))),
      ...judged.missing.map((m) => missingText(m, name)),
      ...(use === "unsteady" ? [t("compareRuns.useSteady")] : []),
      ...(month ? [...(!lines.length && month.same ? [t("compareRuns.useSame")] : []), ...monthlyGaps(month)] : []),
      ...refusalsIn(all, name),
    ]),
    about: [
      t("compareRuns.aboutSame", { runs }),
      ...(judged.rows.some((r) => r.kind === "requests" || r.kind === "work") ? [t("compareRuns.aboutCounts")] : []),
      ...(judged.rows.some((r) => r.kind === "time") ? [t("compareRuns.aboutTimes")] : []),
      ...(lines.length ? [t("compareRuns.aboutUse")] : []),
      t("compareRuns.aboutNotReal"),
    ],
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
  const heading = (text: string) => `**${literal(text)}**`;
  const table = (lines: readonly Line[]) => [
    row([t("compareRuns.measured"), t("compare.older"), t("compare.newer"), ""].map(literal)),
    row(["---", "---", "---", "---"]),
    ...lines.map((l) => row([l.label, l.older, l.newer, l.verdict ?? l.note ?? ""].map(literal))),
  ];
  const list = (title: string, items: readonly string[]) =>
    items.length ? ["", heading(title), "", ...items.map((item) => `- ${literal(item)}`)] : [];
  return `${[
    `### ${literal(t("compareRuns.title", { older: isolate(names.older), newer: isolate(names.newer) }))}`,
    "",
    `${heading(t("compareRuns.traffic"))} ${literal(trafficName(traffic.saved))}`,
    "",
    literal(report.lead),
    "",
    ...table(report.lines),
    ...(report.use.length ? ["", heading(t("compareRuns.use")), "", ...table(report.use)] : []),
    ...list(t("compareRuns.remarks"), report.remarks),
    ...list(t("compareRuns.missing"), report.missing),
    ...list(t("compareRuns.about"), report.about),
  ].join("\n")}\n`;
}
