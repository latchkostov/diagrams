import { driverName, formatDay, formatMoney, formatQuantity } from "../../cost/format";
import { t } from "../../i18n";
import { formatDuration, formatList, formatNumber } from "../../i18n/format";
import { stencilLabel } from "../../i18n/stencils";
import { isolate } from "../../live/bidi";
import { getStencil } from "../../stencils/registry";
import { literal } from "../exportText";
import { fromTo } from "../fromTo";
import {
  COUNTED,
  isRefused,
  OUTCOMES,
  SIDES,
  type Counted,
  type Outcome,
  type Refused,
  type Remark,
  type Side,
  type Traffic,
  type Versions,
} from "./plan";
import type { Missing, Row, Table, Values } from "./table";
import type { Amount, MonthlyUse, UseRow } from "./use";

// The comparison of two versions' runs in words: the table on screen and the copied one say the same.

/** One line of the table. */
export interface Line extends Record<Side, string> {
  key: string;
  label: string;
}

const once = (texts: readonly string[]) => [...new Set(texts)];
/** What a version doesn't have. */
const NOT_THERE = "—";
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

const number = (n: number, digits = 0) => isolate(formatNumber(n, { maximumFractionDigits: digits }));

/** "240 ms", or "240 ms to 310 ms" where the runs read differently. */
function range(values: Values, text: (value: number) => string): string {
  if (!values.length) return NOT_THERE;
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

const countText = (kind: Outcome | Counted, count: string, share: string): string =>
  ({
    answered: () => t("compareRuns.answered", { count, share }),
    fallback: () => t("compareRuns.byFallback", { count }),
    failed: () => t("compareRuns.failedToo", { count }),
    lost: () => t("compareRuns.lost", { count }),
    waiting: () => t("compareRuns.waiting", { count }),
    processed: () => t("compareRuns.processed", { count }),
    rejected: () => t("compareRuns.rejected", { count }),
    blocked: () => t("compareRuns.blocked", { count }),
  })[kind]();
/** The first number always, and what else there was any of. */
function countsText<K extends Outcome | Counted>(
  kinds: readonly K[],
  of: Record<K, Values>,
  sent: Values = [],
): string {
  const shown = kinds.filter((kind, i) => !i || of[kind].some((n) => n > 1e-6));
  const shares = (kind: K) =>
    sent.length
      ? range(
          of[kind].map((n, run) => n / sent[run]),
          share,
        )
      : "";
  return formatList(shown.map((kind, i) => countText(kind, range(of[kind], count), i ? "" : shares(kind))));
}

function lineOf(row: Row, i: number, runs: number, name: (id: string) => string): Line {
  const sides = (text: (side: Side) => string) => ({ older: text("older"), newer: text("newer") });
  switch (row.kind) {
    case "requests":
      return {
        key: `requests-${row.node}`,
        label: t("compareRuns.requests", { name: name(row.node) }),
        ...sides((side) => countsText(OUTCOMES, row[side], row[side].sent)),
      };
    case "time":
      return {
        key: `${row.percentile}-${row.node}`,
        label:
          row.percentile === "p50"
            ? t("compareRuns.p50", { name: name(row.node) })
            : t("compareRuns.p95", { name: name(row.node) }),
        ...sides((side) =>
          t("compareRuns.measuredFrom", {
            time: range(row[side].ms, duration),
            count: range(row[side].samples, count),
          }),
        ),
      };
    case "component":
      return {
        key: `component-${row.node}`,
        label: name(row.node),
        ...sides((side) => {
          const own = row[side];
          return own ? countsText(COUNTED, own) : NOT_THERE;
        }),
      };
    case "backlog":
      return {
        key: "backlog",
        label: t("compareRuns.backlog"),
        ...sides((side) => {
          const { most, at } = row[side];
          const text = range(most, count);
          return at === undefined || Math.max(...most) < 0.5
            ? text
            : t("compareRuns.at", { count: text, name: name(at) });
        }),
      };
    case "expectation":
      return {
        key: `expectation-${i}`,
        label: t("compare.expectationNamed", { name: isolate(row.label) }),
        ...sides((side) => t("compareRuns.metIn", { count: row[side], runs })),
      };
  }
}
export const linesOf = ({ rows, runs }: Pick<Table, "rows" | "runs">, name: (id: string) => string): Line[] => {
  const first = rows.findIndex((row) => row.kind === "expectation");
  return rows.map((row, i) => lineOf(row, i - first, runs, name));
};

const reasonOf = (amount: Amount) => ("why" in amount ? amount.why : undefined);
const amountLabel = (row: UseRow) =>
  t("compare.line", {
    setting: isolate(stencilLabel(getStencil(row.stencil))),
    change: driverName(row.driver, row.kind),
  });

/** Monthly use: what differs and is known in both versions, the cost first. */
export function monthlyLines(use: MonthlyUse): Line[] {
  const amount = (a: Amount) => ("quantity" in a ? isolate(formatQuantity(a.quantity)) : NOT_THERE);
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

/** What monthly use isn't known of: kinds of component, and components without a rule. */
function unknownUse({ rows, notCounted }: MonthlyUse): string[] {
  const unknown = rows.flatMap((row) => {
    const reasons = SIDES.map((side) => reasonOf(row[side]));
    // Nothing gets there in either version, or it isn't there in one: that is no gap.
    const idle = reasons.every((why, i) => why === "noTraffic" || (why === undefined && "none" in row[SIDES[i]]));
    return idle || reasons.every((why) => why === undefined) ? [] : [stencilLabel(getStencil(row.stencil))];
  });
  const names = once([...unknown, ...notCounted].map(isolate));
  return names.length ? [t("compareRuns.useUnknown", { names: formatList(names) })] : [];
}

export function trafficName(saved: Traffic["saved"]): string {
  if (!saved) return t("compareRuns.freePlay");
  return saved.from === "both"
    ? saved.title
    : t("compareRuns.trafficIn", { title: isolate(saved.title), side: saved.from });
}

/** Nothing to say of one that sends nothing. */
function refusalText({ saved, refusal }: Refused, name: (id: string) => string): string[] {
  const title = isolate(trafficName(saved));
  switch (refusal.why) {
    case "only":
    case "mix":
      return [t("compareRuns.refusedUneven", { title, name: name(refusal.id) })];
    case "invalid":
      return [t("compareRuns.refusedInvalid", { title, reason: refusal.text })];
    case "none":
      return [];
  }
}

function noteText(note: Remark | Missing, name: (id: string) => string): string {
  const names = (ids: string[]) => formatList(once(ids.map(name)));
  switch (note.kind) {
    case "silent":
      return t("compareRuns.silent", { names: names(note.ids) });
    case "rate":
      return t("compareRuns.rate", {
        name: name(note.id),
        older: number(note.older, 2),
        newer: number(note.newer, 2),
      });
    case "settings":
      return t("compareRuns.settings", { names: names(note.ids) });
    case "model":
      return t("compareRuns.model");
    case "waits":
      return t("compareRuns.waits", { names: names(note.nodes) });
    case "more":
      return t("compareRuns.moreRows", { count: note.count });
    case "expectation":
      return t("compareRuns.unchecked", { label: isolate(note.label), side: note.in });
  }
}

/** Everything there is to read, on screen and copied: both are made from this alone. */
export interface Report {
  lead: string;
  lines: Line[];
  use: Line[];
  /** What to know to read the table, and what isn't in it. */
  notes: string[];
  about: string[];
}

/** What can't be played on both. */
export const refusalsIn = (all: readonly (Traffic | Refused)[], name: (id: string) => string): string[] =>
  once(all.filter(isRefused).flatMap((one) => refusalText(one, name)));

export function reportOf(
  table: Table,
  use: MonthlyUse | "unsteady" | undefined,
  traffic: Traffic,
  all: readonly (Traffic | Refused)[],
  name: (id: string) => string,
): Report {
  const { runs, rows, scale } = table;
  const month = use === "unsteady" ? undefined : use;
  return {
    lead: t("compareRuns.lead", { count: table.sent, time: isolate(formatDuration(table.playedMs)), runs }),
    lines: linesOf(table, name),
    use: month ? monthlyLines(month) : [],
    notes: once([
      ...(table.trouble && rows.some((row) => row.kind === "time") ? [t("compareRuns.quick")] : []),
      ...(table.cut ? [t("compareRuns.cut")] : []),
      ...(scale > 1 ? [t("compareRuns.scale", { count: Math.ceil(scale) })] : []),
      ...[...traffic.remarks, ...table.missing].map((note) => noteText(note, name)),
      ...(use === "unsteady" ? [t("compareRuns.useSteady")] : []),
      ...(month ? unknownUse(month) : []),
      ...refusalsIn(all, name),
    ]),
    about: [t("compareRuns.aboutRuns", { runs }), t("compareRuns.aboutCounts")],
  };
}

/** Why there's no table. */
export const endText = ({ end }: { end: string }) =>
  end === "time" || end === "tooBig" ? t("compareRuns.tooMuch") : t("compareRuns.failed");

/** For a pull request. Names are taken literally, whatever they hold. */
export function runsMarkdown(report: Report, names: Record<Side, string>, traffic: Traffic): string {
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const heading = (text: string) => `**${literal(text)}**`;
  const table = (lines: readonly Line[]) => [
    row([t("compareRuns.measured"), t("compare.older"), t("compare.newer")].map(literal)),
    row(["---", "---", "---"]),
    ...lines.map((l) => row([l.label, l.older, l.newer].map(literal))),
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
    ...list(t("compareRuns.notes"), report.notes),
    ...list(t("compareRuns.about"), report.about),
  ].join("\n")}\n`;
}
