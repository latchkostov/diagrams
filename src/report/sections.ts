import { createElement, type ReactNode } from "react";
import {
  NAMES,
  noOutages,
  outageAssumption,
  outageRecovery,
  outageShare,
  outageShareShort,
  outageWords,
  endedEarly,
} from "../checks/outageWords";
import { OUTAGE_MS, harmful, outageOrder } from "../checks/outagePlan";
import type { OutageView } from "../checks/outageRuns";
import type { Evidence, ExpectationResult, PlannedLoss } from "../checks/evidence";
import { withEvidence } from "../checks/evidenceMerge";
import { presentFinding, presentRule } from "../checks/presentation";
import { readingRank } from "../checks/readingRank";
import { presentEvidence } from "../checks/rulePresentation";
import { RULES } from "../checks/run";
import type { CheckResult, Finding } from "../checks/types";
import { arrange } from "../cost/arrange";
import { driverName, formatDay, formatMoney, formatQuantity, noteText, priceText, unknownText } from "../cost/format";
import { WARNINGS, type CostReport } from "../cost/usage";
import { getLocale, t } from "../i18n";
import { relationLabel } from "../i18n/chrome";
import { formatDate, formatDuration, formatNumber } from "../i18n/format";
import { formatList } from "../i18n/list";
import { isRtl } from "../i18n/load";
import { tRich } from "../i18n/rich";
import { stencilLabel, stencilSubtitle } from "../i18n/stencils";
import { formatUtilization } from "../live/capacityModel";
import type { CapacityView } from "../live/capacityModel";
import { rankedNodes } from "../live/capacityView";
import { drillWindowWords } from "../live/drillWords";
import { formatRate } from "../live/format";
import { FIELDS, shapeSummary, WHENS } from "../live/simulationWords";
import { findings, outcome, type Result, type Workload } from "../live/trafficCheckWords";
import { isolate } from "../live/bidi";
import { isDependency, relationOf, type DependencyRelation } from "../model/relations";
import type { DiagramFile, DiagramNode, Expectation, Simulation } from "../model/types";
import { getStencil } from "../stencils/registry";
import { textBlocks } from "./diagramText";
import type {
  Block,
  Inline,
  ListItem,
  OptionalSection,
  ReportDocument,
  ReportPicture,
  ReportSection,
} from "./document";
import { richText } from "./rich";
import { edgeSettings, nodeSettings } from "./settings";

// The report's sections, from what the panels already worked out (src/report/work.ts gathers it). Nothing is worked
// out here: a number is formatted by the same function its panel uses, and a sentence is the panel's own where it has
// one. A section with nothing to show says so in a line, never with an empty table.

/** Rows and characters before the rest is counted instead of listed: far more than anyone reads in a review. */
export const CAPS = {
  components: 200,
  connections: 200,
  capacity: 60,
  simulations: 20,
  expectations: 50,
  outages: 20,
  findings: 60,
  costRows: 100,
  notes: 30,
  names: 12,
  description: 6000,
  note: 1500,
} as const;

/** A piece of work the report waits for: undefined until it's done, or why it couldn't be. */
export type Outcome<T> = { ok: T } | { failed: string } | undefined;

export interface ReportSource {
  diagram: DiagramFile;
  private: boolean;
  now: Date;
  /** The app's build, or "" when it has none (a development copy). */
  build: string;
  include: ReadonlySet<OptionalSection>;
  /** The saved simulation whose traffic capacity, outages and monthly use assume; null: the diagram's own rates. */
  traffic: string | null;
  workload: Workload;
  capacity: () => CapacityView;
  cost: () => CostReport;
  headroom: Outcome<Result>;
  checks: Outcome<CheckResult>;
  evidence: Outcome<Evidence>;
  outages: Outcome<Exclude<OutageView, { status: "idle" | "running" }>>;
  picture: Outcome<ReportPicture>;
  mermaid?: string;
}

const p = (...text: Inline[]): Block => ({ kind: "p", text });
const lead = (...text: Inline[]): Block => ({ kind: "p", tone: "lead", text });
const note = (...text: Inline[]): Block => ({ kind: "p", tone: "note", text });
const heading = (...text: Inline[]): Block => ({ kind: "heading", text });
const listOf = (items: ListItem[]): Block[] => (items.length ? [{ kind: "list", items }] : []);
const joined = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ");
/** Sentences the panels word without a full stop, in one cell. */
const sentences = (parts: string[]): Inline[] =>
  parts.flatMap((part, i) => (i ? [{ br: true } as const, part] : [part]));
const pending = (): Block[] => [note(t("report.pending"))];
const failed = (why: string): Block[] => [p(t("report.failed", { reason: why }))];
const andMore = (count: number): Block[] => (count > 0 ? [note(t("report.more", { count }))] : []);

/** A fix's button may open a picker, which its "…" says; here it's only a suggestion. */
const suggested = (label: string) => t("report.wouldFix", { change: label.replace(/\s*(…|\.{3})$/, "") });

const nodeName = (n: { id: string; label: string }) => n.label.trim().replace(/\s+/g, " ") || n.id;

/** Names by id, for anything a connection, a fault or a finding can point at. */
function naming(d: DiagramFile) {
  const names = new Map(d.nodes.map((n) => [n.id, nodeName(n)]));
  for (const a of d.annotations ?? []) names.set(a.id, a.text.trim().split("\n")[0] || a.id);
  return (id: string) => names.get(id) ?? id;
}

/** "Orders, Payments and 3 more". */
function nameList(names: string[], max: number = CAPS.names): string {
  const shown = names.slice(0, max).map(isolate);
  if (names.length > max) shown.push(t("whatBreaks.callersRest", { count: names.length - max }));
  return formatList(shown);
}

const trafficName = (s: ReportSource) => s.diagram.simulations?.find((x) => x.id === s.traffic)?.title;

function trafficLine(s: ReportSource): Block {
  const title = trafficName(s);
  return note(title === undefined ? t("report.trafficOwn") : t("report.trafficSaved", { simulation: isolate(title) }));
}

// ------------------------------------------------------------ what it's made of

/** A boundary's name after those of the boundaries around it, outermost first. */
function boundaryPath(d: DiagramFile, id: string): string[] {
  const groups = new Map((d.groups ?? []).map((g) => [g.id, g]));
  const path: string[] = [];
  for (let g = groups.get(id); g; g = g.group ? groups.get(g.group) : undefined) {
    path.unshift(g.label.trim().replace(/\s+/g, " ") || g.id);
    // A file can say that two boundaries hold each other.
    groups.delete(g.id);
  }
  return path;
}

function components(s: ReportSource): { blocks: Block[]; assumed: number } {
  const d = s.diagram;
  if (!d.nodes.length) return { blocks: [p(t("report.empty"))], assumed: 0 };
  const rank = readingRank(d);
  const out: Block[] = [];
  let assumed = 0;
  let room: number = CAPS.components;
  const table = (nodes: DiagramNode[]): Block[] => {
    const shown = nodes.slice(0, room);
    room -= shown.length;
    if (!shown.length) return [];
    return [
      {
        kind: "table",
        label: t("report.components"),
        columns: [{ title: t("cost.colComponent") }, { title: t("report.kind") }, { title: t("inspector.settings") }],
        rows: shown.map((n) => {
          const stencil = getStencil(n.stencil);
          const kind = stencilLabel(stencil);
          const detail = n.sublabel?.trim();
          const settings = nodeSettings(d, n);
          assumed += settings.assumed;
          return [
            [{ name: nodeName(n) }],
            // The subtitle a new component comes with only repeats its kind.
            detail && detail !== stencil.defaultSublabel && detail !== stencilSubtitle(stencil)
              ? [kind, { br: true }, { name: detail.replace(/\s+/g, " ") }]
              : [kind],
            [settings.text],
          ];
        }),
      },
    ];
  };
  const inOrder = [...d.nodes].sort((a, b) => rank(a.id) - rank(b.id));
  const known = new Set((d.groups ?? []).map((g) => g.id));
  const first = (group: string) => Math.min(...inOrder.filter((n) => n.group === group).map((n) => rank(n.id)));
  const groups = (d.groups ?? [])
    .filter((g) => d.nodes.some((n) => n.group === g.id))
    .sort((a, b) => first(a.id) - first(b.id));
  for (const g of groups) {
    const rows = table(inOrder.filter((n) => n.group === g.id));
    if (rows.length)
      out.push(heading(...boundaryPath(d, g.id).flatMap((name, i) => [...(i ? [" › "] : []), { name }])), ...rows);
  }
  const loose = table(inOrder.filter((n) => !n.group || !known.has(n.group)));
  if (loose.length) out.push(...(groups.length ? [heading(t("report.noBoundary"))] : []), ...loose);
  out.push(...andMore(d.nodes.length - CAPS.components));
  if (assumed) out.push(note(t("report.defaultsNote")));
  out.push(...connections(d, rank), ...notes(d));
  return { blocks: out, assumed };
}

function connections(d: DiagramFile, rank: (id: string) => number): Block[] {
  if (!d.edges.length) return [];
  const name = naming(d);
  // Traffic first: what only reads a secret or sends logs is the detail of a review.
  const order = [...d.edges].sort(
    (a, b) =>
      Number(isDependency(a)) - Number(isDependency(b)) || rank(a.from) - rank(b.from) || rank(a.to) - rank(b.to),
  );
  return [
    heading(t("report.connections")),
    {
      kind: "table",
      label: t("report.connections"),
      columns: [
        { title: t("report.from") },
        { title: t("report.to") },
        { title: t("report.how") },
        { title: t("report.details") },
      ],
      rows: order.slice(0, CAPS.connections).map((e) => {
        const label = e.label?.trim().replace(/\s+/g, " ");
        const settings = edgeSettings(e);
        return [
          [{ name: name(e.from) }],
          [{ name: name(e.to) }],
          [
            isDependency(e)
              ? relationLabel[relationOf(e) as DependencyRelation]
              : e.kind === "sync"
                ? t("chrome.request")
                : t("chrome.message"),
          ],
          [...(label ? [{ name: label }] : []), ...(label && settings ? [{ br: true } as const] : []), settings],
        ];
      }),
    },
    ...andMore(order.length - CAPS.connections),
  ];
}

/** What people wrote on the diagram: about a component, on a sticky note, or as plain text. */
function notes(d: DiagramFile): Block[] {
  const written = [
    ...d.nodes.flatMap((n) => (n.description?.trim() ? [{ title: nodeName(n), text: n.description }] : [])),
    ...(d.annotations ?? []).flatMap((a) =>
      (a.kind === "note" || a.kind === "text") && a.text.trim() ? [{ title: "", text: a.text }] : [],
    ),
  ];
  if (!written.length) return [];
  return [
    heading(t("report.notes")),
    ...written
      .slice(0, CAPS.notes)
      .flatMap(({ title, text }): Block[] => [
        ...(title ? [p({ bold: [{ name: title }] })] : []),
        { kind: "quote", blocks: textBlocks(text, CAPS.note) },
      ]),
    ...andMore(written.length - CAPS.notes),
  ];
}

// ------------------------------------------------------------ capacity

function capacity(s: ReportSource): Block[] {
  const d = s.diagram;
  const view = s.capacity();
  const ranked = rankedNodes(d, view.nodes);
  const limited = new Set(ranked.map((n) => n.id));
  const free = Object.values(view.nodes).filter((n) => n.offered > 0 && n.role !== "source" && !limited.has(n.id));
  const number = true as const;
  return [
    trafficLine(s),
    lead(view.headline),
    p(view.detail),
    ...(ranked.length
      ? [
          {
            kind: "table",
            label: t("report.capacity"),
            columns: [
              { title: t("cost.colComponent") },
              { title: t("report.demand"), number },
              { title: t("report.limit"), number },
              { title: t("report.used"), number },
            ],
            rows: ranked.slice(0, CAPS.capacity).map((n) =>
              // Down, or read by nobody: the badge's own words say what a percentage can't.
              n.status || n.noReader || !Number.isFinite(n.utilization)
                ? [[{ name: nodeName(n) }], [formatRate(n.offered)], ["–"], [n.text]]
                : [
                    [{ name: nodeName(n) }],
                    [formatRate(n.offered)],
                    [formatRate(n.capacity)],
                    [
                      n.level === "over" || n.level === "hot"
                        ? { bold: [formatUtilization(n.utilization)] }
                        : formatUtilization(n.utilization),
                    ],
                  ],
            ),
          } satisfies Block,
          ...andMore(ranked.length - CAPS.capacity),
        ]
      : []),
    ...(free.length ? [note(t("report.noLimit", { names: nameList(free.map(nodeName)) }))] : []),
    ...(view.fix ? [p(suggested(view.fix.label))] : []),
    ...headroom(s),
  ];
}

function headroom({ headroom: h, workload }: ReportSource): Block[] {
  if (!h) return [heading(t("report.headroom")), ...pending()];
  if ("failed" in h) return [heading(t("report.headroom")), ...failed(h.failed)];
  const lines = findings(h.ok, workload);
  return [
    heading(t("report.headroom")),
    p({ bold: [outcome(h.ok, workload)] }),
    ...(h.ok.kind === "exceeded" && h.ok.caveats.length ? [p(t("capacityPanel.checkPartial"))] : []),
    ...listOf(lines.slice(0, CAPS.names).map((line) => ({ text: richText(line) }))),
    ...andMore(lines.length - CAPS.names),
    note(t("capacityPanel.checkBasis")),
  ];
}

// ------------------------------------------------------------ saved simulations

const OPS: Record<Expectation["op"], string> = { "==": "=", ">=": "≥", "<=": "≤", ">": ">", "<": "<" };
const measured = (value: number) => formatNumber(value, { maximumFractionDigits: 1 });

function target(e: Expectation, name: (id: string) => string): Inline[] {
  const { metric } = e;
  const what = "system" in metric ? t("simPanel.inSystem") : FIELDS.find((f) => f.value === metric.field)?.label();
  const when =
    e.when === "at"
      ? t("report.at", { time: formatDuration(e.atMs ?? 0) })
      : WHENS.find((w) => w.value === (e.when ?? "end"))!.label();
  return [
    "system" in metric ? t("simPanel.wholeSystem") : { name: name(metric.node) },
    ` · ${joined(["node" in metric && metric.group && isolate(metric.group), what])} ${OPS[e.op]} ${formatNumber(e.value, { maximumFractionDigits: 20 })} · ${when}`,
  ];
}

function result(e: Expectation, r: ExpectationResult): Inline[][] {
  if (r.status === "pending" || r.value === undefined) return [["–"], [t("report.undecided")]];
  // Decided on the way: the number is from that moment, not from the end.
  const onTheWay =
    e.when === "at" || (e.when === "always" && r.status === "fail") || (e.when === "eventually" && r.status === "pass");
  return [
    [
      onTheWay
        ? t("report.measuredAt", {
            value: isolate(measured(r.value)),
            time: isolate(formatDuration(r.atMs ?? 0)),
          })
        : measured(r.value),
    ],
    r.status === "pass" ? [t("report.passed")] : [{ bold: [t("report.failedResult")] }],
  ];
}

function expectationTable(sim: Simulation, results: ExpectationResult[], name: (id: string) => string): Block[] {
  const all = sim.expectations ?? [];
  // Failed first when they don't all fit: a cut must never hide one behind a row of passes.
  const order = all.map((e, i) => ({ e, r: results[i] ?? ({ status: "pending" } as const) }));
  if (order.length > CAPS.expectations)
    order.sort((a, b) => Number(b.r.status === "fail") - Number(a.r.status === "fail"));
  const hops = order.flatMap(({ e, r }) =>
    r.hop && "node" in e.metric
      ? [
          {
            text: [
              { name: name(e.metric.node) },
              `, ${e.metric.field}: `,
              t("latency.budgetHop", {
                hop: isolate(name(r.hop.node)),
                added: isolate(formatNumber(r.hop.addedMs, { maximumFractionDigits: 0 })),
                mean: isolate(formatNumber(r.hop.meanMs, { maximumFractionDigits: 0 })),
              }),
            ],
          },
        ]
      : [],
  );
  return [
    {
      kind: "table",
      label: t("checksCard.expectations"),
      columns: [
        { title: t("report.expectation") },
        { title: t("report.target") },
        { title: t("report.measured"), number: true },
        { title: t("report.result") },
      ],
      rows: order
        .slice(0, CAPS.expectations)
        .map(({ e, r }) => [[{ name: e.label }], target(e, name), ...result(e, r)]),
    },
    ...andMore(order.length - CAPS.expectations),
    ...(hops.length ? [heading(t("report.latencyBudgets")), ...listOf(hops.slice(0, CAPS.expectations))] : []),
  ];
}

function drills(sim: Simulation, evidence: Evidence, d: DiagramFile): Block[] {
  const windows = evidence.outcomeSummaries?.get(sim.id)?.drills ?? [];
  if (!windows.length) return [];
  return [
    p({ bold: [t("report.faults")] }),
    ...listOf(
      windows.slice(0, CAPS.names).map((window) => {
        const w = drillWindowWords(window, d);
        return {
          text: [w.title],
          items: [w.lost, w.callers, w.fallback, w.latency, w.recovery].flatMap((text) =>
            text ? [{ text: [text] }] : [],
          ),
        };
      }),
    ),
    ...andMore(windows.length - CAPS.names),
  ];
}

function simulations(s: ReportSource): Block[] {
  const saved = s.diagram.simulations ?? [];
  if (!saved.length) return [p(t("report.noSimulations"))];
  if (!s.evidence) return pending();
  if ("failed" in s.evidence) return failed(s.evidence.failed);
  const evidence = s.evidence.ok;
  const name = naming(s.diagram);
  const played = new Map(evidence.played.map((x) => [x.id, x]));
  const shown = saved.filter((sim) => played.has(sim.id));
  // As with expectations: the ones that fail come first when there are too many to list.
  const fails = new Set(
    (evidence.expectationSummaries ?? []).filter((x) => x.complete && x.failed > 0).map((x) => x.id),
  );
  if (shown.length > CAPS.simulations) shown.sort((a, b) => Number(fails.has(b.id)) - Number(fails.has(a.id)));
  const missed = [
    evidence.tooBig.length > 0 && t("report.tooBig", { names: nameList(evidence.tooBig) }),
    evidence.unplayed.length > 0 && t("report.unplayed", { names: nameList(evidence.unplayed) }),
  ];
  return [
    note(t("report.simulated")),
    ...missed.flatMap((text) => (text ? [p({ bold: [text] })] : [])),
    ...shown.slice(0, CAPS.simulations).flatMap((sim): Block[] => {
      const run = played.get(sim.id)!;
      const outcome = evidence.outcomeSummaries?.get(sim.id);
      const summary = evidence.expectationSummaries?.find((x) => x.id === sim.id);
      const results = evidence.expectationResults?.get(sim.id) ?? [];
      const traffic = sim.traffic.slice(0, CAPS.names).map((x) => ({
        text: [{ name: name(x.node) }, `: ${shapeSummary(x.shape)}`],
      }));
      return [
        heading({ name: sim.title }),
        ...(sim.description?.trim()
          ? [{ kind: "quote", blocks: textBlocks(sim.description, CAPS.note) } as const]
          : []),
        ...(traffic.length ? [p(t("report.traffic")), ...listOf(traffic)] : []),
        ...andMore(sim.traffic.length - CAPS.names),
        p(
          joined([
            t("report.playedFor", { time: formatDuration(run.playedMs) }),
            t("report.seed", { seed: String(sim.seed ?? 1) }),
            (sim.scale ?? 1) !== 1 && t("checksCard.dotScale", { count: sim.scale! }),
            outcome && (outcome.dropped ? t("whatBreaks.lost", { count: outcome.dropped }) : t("report.nothingLost")),
          ]),
        ),
        // Stopped before its end: nothing it shows so far is a verdict.
        ...(run.capped ? [p({ bold: [t("report.capped")] })] : []),
        ...(summary ? expectationTable(sim, results, name) : [note(t("report.noExpectations"))]),
        ...drills(sim, evidence, s.diagram),
      ];
    }),
    ...andMore(shown.length - CAPS.simulations),
  ];
}

// ------------------------------------------------------------ what breaks first

function outages(s: ReportSource): Block[] {
  if (!s.outages) return pending();
  if ("failed" in s.outages) return failed(s.outages.failed);
  const view = s.outages.ok;
  if (view.status === "none") return [p(noOutages(view.why, s.traffic !== null))];
  const { plan, outcomes } = view;
  const name = naming(s.diagram);
  const rank = readingRank(s.diagram);
  const worst = outcomes.filter(harmful).sort(outageOrder(rank));
  const safe = outcomes.filter((o) => !harmful(o)).sort((a, b) => rank(a.node) - rank(b.node));
  const tried = new Set(outcomes.map((o) => o.node));
  const names = (label: string, ids: readonly string[]): Block[] =>
    ids.length ? [p(label, " ", nameList(ids.map(name)))] : [];
  return [
    note(outageAssumption(plan, trafficName(s) ?? null)),
    lead(
      worst.length
        ? t("whatBreaks.done", { count: outcomes.length })
        : t("whatBreaks.nothing", { count: outcomes.length }),
    ),
    ...(view.early ? [p({ bold: [endedEarly(view)] })] : []),
    ...(plan.baselinePilesUp
      ? [p(t("whatBreaks.pilesUp"))]
      : plan.baselineLoses
        ? [p(t("whatBreaks.losesAnyway"))]
        : []),
    ...(worst.length
      ? [
          {
            kind: "table",
            label: t("whatBreaks.ranking"),
            columns: [
              { title: t("report.outage") },
              { title: t("whatBreaks.shareTitle"), number: true },
              { title: t("report.whatHappens") },
            ],
            rows: worst.slice(0, CAPS.outages).map((o, i) => [
              [`${formatNumber(i + 1)}. `, { name: name(o.node) }],
              [outageShareShort(o)],
              sentences([
                ...outageWords(o, name)
                  .filter((w) => w.key !== "missing")
                  .map((w) => w.text),
                outageRecovery(o, plan),
              ]),
            ]),
          } satisfies Block,
          ...andMore(worst.length - CAPS.outages),
        ]
      : []),
    ...names(
      t("whatBreaks.safe"),
      safe.flatMap((o) => (o.fallback.length ? [] : [o.node])),
    ),
    ...names(
      t("whatBreaks.fallbackOnly"),
      safe.flatMap((o) => (o.fallback.length ? [o.node] : [])),
    ),
    ...names(
      t("whatBreaks.untried"),
      plan.candidates.filter((id) => !tried.has(id)),
    ),
    ...names(t("whatBreaks.rare"), plan.rare),
    ...names(t("whatBreaks.idle"), plan.idle),
    note(t("whatBreaks.aboutShare", { seconds: OUTAGE_MS / 1000 })),
    ...(plan.cut ? [note(t("whatBreaks.aboutCut"))] : []),
  ];
}

// ------------------------------------------------------------ checks

/** The Checks result with the simulations' counts on it, when both are there. */
function checked(s: ReportSource): { result: CheckResult; planned: PlannedLoss[] } | undefined {
  if (!s.checks || !("ok" in s.checks)) return undefined;
  const evidence = s.evidence && "ok" in s.evidence ? s.evidence.ok : undefined;
  return evidence ? withEvidence(s.checks.ok, evidence, s.diagram.checks) : { result: s.checks.ok, planned: [] };
}

const checkCounts = (r: CheckResult): string => {
  const count = (severity: Finding["severity"]) => r.findings.filter((f) => f.severity === severity).length;
  const warnings = count("warning");
  const suggestions = count("suggestion");
  return (
    joined([
      warnings > 0 && t("checksCard.warningCount", { count: warnings }),
      suggestions > 0 && t("checksCard.suggestionCount", { count: suggestions }),
      !!r.omitted?.length && t("checksCard.notListed", { count: r.omitted.reduce((n, o) => n + o.count, 0) }),
      !!r.notChecked?.retryStorm && t("resilienceChecks.notChecked", { count: r.notChecked.retryStorm }),
      !!r.notChecked?.cache && t("cacheChecks.notChecked", { count: r.notChecked.cache }),
    ]) || t("checksCard.clean", { count: r.ran.length })
  );
};

const bdi = (chunks: ReactNode) => createElement("bdi", null, chunks);

function checks(s: ReportSource): Block[] {
  if (!s.checks || (needsEvidence(s) && !s.evidence)) return pending();
  if ("failed" in s.checks) return failed(s.checks.failed);
  const { result: r, planned } = checked(s)!;
  if (!r.ran.length) return [p(t("report.empty"))];
  const reasons = new Map((s.diagram.checks?.ignore ?? []).map((i) => [`${i.rule}:${i.target}`, i.reason]));
  const name = naming(s.diagram);
  const ordered = [...r.findings].sort((a, b) => Number(b.severity === "warning") - Number(a.severity === "warning"));
  const shown = new Set(ordered.slice(0, CAPS.findings));
  const group = (title: string, severity: Finding["severity"]): Block[] => {
    const items = ordered
      .filter((f) => f.severity === severity && shown.has(f))
      .map((finding): ListItem => {
        const f = presentFinding(finding);
        return {
          text: [{ bold: [f.title] }, { br: true }, f.message],
          items: [
            ...(f.evidence ?? []).slice(0, NAMES).map((e) => ({ text: [presentEvidence(e)] })),
            ...(f.fix ? [{ text: [suggested(f.fix.label)] }] : []),
          ],
        };
      });
    return items.length ? [heading(title), ...listOf(items)] : [];
  };
  return [
    lead(checkCounts(r)),
    ...group(t("checksCard.warnings"), "warning"),
    ...group(t("checksCard.suggestions"), "suggestion"),
    ...andMore(ordered.length - CAPS.findings),
    ...(r.ignored.length
      ? [
          heading(t("report.accepted")),
          note(t("report.acceptedNote")),
          ...listOf(
            r.ignored.slice(0, CAPS.findings).map((f) => {
              const reason = reasons.get(`${f.rule}:${f.target}`);
              return {
                text: [
                  presentFinding(f).title,
                  ...(reason ? [" ", { italic: [t("findings.quoted", { name: isolate(reason) })] }] : []),
                ],
              };
            }),
          ),
          ...andMore(r.ignored.length - CAPS.findings),
        ]
      : []),
    ...(r.off.length ? [p(t("report.checksOff", { names: formatList(r.off.map(ruleName)) }))] : []),
    ...(planned.length
      ? [
          heading(t("report.planned")),
          ...listOf(
            planned.slice(0, CAPS.names).map((loss) => {
              const values = {
                count: loss.count,
                name: name(loss.node),
                why: loss.why,
                simulation: loss.simulation,
                node: bdi,
              };
              return {
                text: richText(
                  loss.what === "dropped"
                    ? tRich("checksCard.plannedDropped", values)
                    : tRich("checksCard.plannedUnread", values),
                ),
              };
            }),
          ),
          ...andMore(planned.length - CAPS.names),
        ]
      : []),
  ];
}

const ruleName = (id: string) => {
  const rule = RULES.find((r) => r.id === id);
  return rule ? presentRule(rule).name : id;
};

/** With the simulations in the report too, the findings wait for their counts. */
const needsEvidence = (s: ReportSource) => s.include.has("simulations") && !!s.diagram.simulations?.length;

// ------------------------------------------------------------ monthly use

function cost(s: ReportSource): Block[] {
  const report = s.cost();
  if (!report.rows.length) return [p(t("cost.nothingCounted"))];
  const priced = report.rows.some((row) => row.lines.some((line) => line.price));
  const money = (row: CostReport["rows"][number]) => row.currency ?? report.currency ?? row.inputs.prices?.currency;
  let room: number = CAPS.costRows;
  const warnings = report.rows.flatMap((row) =>
    row.notes
      .filter((n) => WARNINGS.has(n))
      .map((n) => ({ text: [{ name: nodeName(row) }, `: ${noteText(n, row.rule)}`] })),
  );
  return [
    trafficLine(s),
    p(joinedSentences(t("cost.lead"), report.shaped && t("cost.steady"), report.events && t("cost.timed"))),
    ...(report.total !== undefined && report.currency
      ? [
          lead(t("cost.total", { cost: formatMoney(report.total, report.currency) })),
          p(
            joinedSentences(
              t("cost.asOf", { date: formatDay(report.asOf!) }) + ".",
              report.missing > 0 && t("cost.missing", { count: report.missing }),
              report.foreign > 0 && t("cost.foreign", { count: report.foreign, shared: report.currency }),
            ),
          ),
          ...(s.diagram.prices?.note ? [note({ name: s.diagram.prices.note })] : []),
        ]
      : []),
    ...arrange(report).flatMap(({ title, rows }): Block[] => {
      const shown = rows.slice(0, room);
      room -= shown.length;
      if (!shown.length) return [];
      return [
        heading(title),
        {
          kind: "table",
          label: title,
          columns: [
            { title: t("cost.colComponent") },
            { title: t("cost.colDriver") },
            { title: t("report.inAMonth"), number: true },
            ...(priced
              ? [
                  { title: t("cost.colPrice"), number: true },
                  { title: t("cost.colCost"), number: true },
                ]
              : []),
          ],
          rows: shown.flatMap((row) =>
            row.lines.map((line, i): Inline[][] => {
              const currency = money(row);
              return [
                i ? [] : [{ name: nodeName(row) }],
                [driverName(line.driver, row.kind)],
                [line.quantity === undefined ? unknownText(line.unknown!) : formatQuantity(line.quantity)],
                ...(priced
                  ? [
                      line.price && currency ? [priceText(line.price, currency)] : ["–"],
                      line.cost !== undefined && currency ? [formatMoney(line.cost, currency)] : ["–"],
                    ]
                  : []),
              ];
            }),
          ),
        },
      ];
    }),
    ...andMore(report.rows.length - CAPS.costRows),
    ...listOf(warnings.slice(0, CAPS.notes)),
    ...andMore(warnings.length - CAPS.notes),
    note(t("cost.excluded")),
    ...(report.notCounted.length
      ? [
          note(
            joinedSentences(
              t("report.notCounted", { names: nameList(report.notCounted.map(nodeName)) }),
              t("cost.notCountedWhy"),
            ),
          ),
        ]
      : []),
  ];
}

const joinedSentences = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

// ------------------------------------------------------------ what it rests on

function limits(s: ReportSource, assumed: number): Block[] {
  const has = (id: OptionalSection) => s.include.has(id);
  const revision = s.diagram.planning?.revision;
  const lines = [
    t("report.notMeasured"),
    has("components") && assumed > 0 && t("report.assumedCount", { count: assumed }),
    has("capacity") && t("report.aboutCapacity"),
    has("simulations") && !!s.diagram.simulations?.length && t("report.aboutSimulations"),
    has("outages") && t("report.aboutOutages"),
    has("outages") && t("whatBreaks.aboutArrived"),
    has("cost") && t("report.aboutCost"),
    has("checks") && t("report.aboutChecks"),
    t("report.notModelled"),
  ];
  return [
    ...listOf(lines.flatMap((text) => (text ? [{ text: [text] }] : []))),
    note(
      joinedSentences(
        s.build ? t("report.madeWithBuild", { build: isolate(s.build) }) : t("report.madeWith"),
        revision && t("report.model", { revision: isolate(revision) }),
      ),
    ),
  ];
}

// ------------------------------------------------------------ the whole document

function glance(s: ReportSource): Block[] {
  const d = s.diagram;
  const has = (id: OptionalSection) => s.include.has(id);
  const items: ListItem[] = [
    { text: [t("report.size", { nodes: d.nodes.length, edges: d.edges.length, groups: d.groups?.length ?? 0 })] },
  ];
  const add = (title: string, ...text: Inline[]) => items.push({ text: [{ bold: [title] }, ": ", ...text] });
  if (has("capacity")) add(t("report.capacity"), s.capacity().headline);
  if (has("simulations") && s.evidence && "ok" in s.evidence) {
    const sums = { passed: 0, failed: 0, open: 0 };
    for (const run of s.evidence.ok.expectationSummaries ?? [])
      if (run.complete) {
        sums.passed += run.passed;
        sums.failed += run.failed;
        sums.open += run.pending;
      } else sums.open += run.total;
    const text = joined([
      sums.passed > 0 && t("checksCard.passed", { count: sums.passed }),
      sums.failed > 0 && t("checksCard.failed", { count: sums.failed }),
      sums.open > 0 && t("checksCard.unresolved", { count: sums.open }),
    ]);
    if (text) add(t("checksCard.expectations"), text);
  }
  if (has("outages") && s.outages && "ok" in s.outages && s.outages.ok.status === "done") {
    const worst = s.outages.ok.outcomes.filter(harmful).sort(outageOrder(readingRank(d)))[0];
    if (worst)
      add(
        t("report.worstOutage"),
        { name: naming(d)(worst.node) },
        worst.missing === null ? "" : ` · ${outageShare(worst)}`,
      );
  }
  const found = has("checks") ? checked(s) : undefined;
  if (found?.result.ran.length) add(t("report.checks"), checkCounts(found.result));
  if (has("cost")) {
    const { total, currency } = s.cost();
    if (total !== undefined && currency) add(t("cost.title"), t("cost.total", { cost: formatMoney(total, currency) }));
  }
  return [{ kind: "list", items }];
}

export const sectionTitle = (id: OptionalSection | "limits"): string => {
  switch (id) {
    case "picture":
      return t("report.picture");
    case "components":
      return t("report.components");
    case "capacity":
      return t("report.capacity");
    case "simulations":
      return t("report.simulations");
    case "outages":
      return t("report.outages");
    case "checks":
      return t("report.checks");
    case "cost":
      return t("cost.title");
    case "limits":
      return t("report.limits");
  }
};

export function buildReport(s: ReportSource): ReportDocument {
  const d = s.diagram;
  const made = components(s);
  const content: Record<OptionalSection, () => Block[]> = {
    picture: () => (s.picture ? [{ kind: "picture" }] : pending()),
    components: () => made.blocks,
    capacity: () => capacity(s),
    simulations: () => simulations(s),
    outages: () => outages(s),
    checks: () => checks(s),
    cost: () => cost(s),
  };
  const order = Object.keys(content) as OptionalSection[];
  const sections: ReportSection[] = order
    .filter((id) => s.include.has(id))
    .map((id) => ({ id, title: sectionTitle(id), blocks: content[id]() }));
  sections.push({ id: "limits", title: sectionTitle("limits"), blocks: limits(s, made.assumed) });
  const locale = getLocale();
  return {
    locale,
    rtl: isRtl(locale),
    title: d.title.trim() || t("report.untitled"),
    intro: [
      note(t("report.madeOn", { date: formatDate(s.now, { day: "numeric", month: "long", year: "numeric" }) })),
      ...(s.private ? [p({ bold: [t("report.private")] })] : []),
      ...(d.description?.trim()
        ? [{ kind: "quote", plain: true, blocks: textBlocks(d.description, CAPS.description) } as const]
        : []),
      p(t("report.disclaimer")),
      ...glance(s),
    ],
    sections,
    ...(s.picture && "ok" in s.picture ? { picture: s.picture.ok } : {}),
    ...(s.mermaid ? { mermaid: s.mermaid } : {}),
    noPicture: t("report.failed", {
      reason: s.picture && "failed" in s.picture ? s.picture.failed : t("report.failedGeneral"),
    }),
    noMermaid: t("report.noMermaid"),
  };
}
