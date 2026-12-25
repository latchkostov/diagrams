import { createElement, type ReactNode } from "react";
import {
  NAMES,
  noOutages,
  outageAssumption,
  outageBoundary,
  outageHead,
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
import { propsIn } from "../cost/traffic";
import { WARNINGS, type CostReport, type CostRow } from "../cost/usage";
import { getLocale, t } from "../i18n";
import { relationLabel } from "../i18n/chrome";
import { formatDate, formatNumber } from "../i18n/format";
import { formatList } from "../i18n/list";
import { isRtl } from "../i18n/load";
import { tRich } from "../i18n/rich";
import { stencilLabel, stencilSubtitle } from "../i18n/stencils";
import { formatUtilization } from "../live/capacityModel";
import type { CapacityView } from "../live/capacityModel";
import { rankedNodes } from "../live/capacityView";
import { deployStory } from "../live/deploy/words";
import { drillWindowWords } from "../live/drillWords";
import { formatRate } from "../live/format";
import { FIELDS, shapeSummary, WHENS } from "../live/simulationWords";
import { findings, outcome, type Result, type Workload } from "../live/trafficCheckWords";
import { isolate } from "../live/bidi";
import { isDependency, relationOf, type DependencyRelation } from "../model/relations";
import type { DiagramFile, DiagramNode, Expectation, Simulation } from "../model/types";
import { peakRate } from "../sim/scale";
import { resolveMultiplier } from "../sim/units";
import { getStencil } from "../stencils/registry";
import { cleanReport, cleanText, theirs } from "./clean";
import { textBlocks } from "./diagramText";
import type {
  Block,
  Inline,
  ListItem,
  OptionalSection,
  ReportDocument,
  ReportPicture,
  ReportSection,
  SectionId,
} from "./document";
import { richText } from "./rich";
import { assumedSetting, edgeSettings, nodeSettings } from "./settings";
import { time } from "./time";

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
  /** As it is, like everything below that was worked out from it: only what's written is cleaned (./clean.ts). */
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

/** "Orders API: more arrives than it can handle." */
function labelled(label: Inline, ...value: Inline[]): Inline[] {
  const [before, rest] = t("report.labelled", { label: "\u0001", value: "\u0002" }).split("\u0001");
  const [between, after] = rest.split("\u0002");
  return [before, label, between, ...value, after].filter((part) => part !== "");
}

/** Rates ("400/s") and multiples ("2×") in a panel's sentence, kept whole in a right-to-left one. */
const wholeRates = (text: string) => text.replace(/\d[\d.]*(?:[kM]?\/s|×)/g, isolate);
const rate = (perSecond: number) => isolate(formatRate(perSecond));

/** Someone's words on one line; "" when there's nothing to read. */
const words = (text: string | undefined) =>
  cleanText(text ?? "")
    .trim()
    .replace(/\s+/g, " ");
const nodeName = (n: { id: string; label: string }) => words(n.label) || n.id;

/** Names by id, for anything a connection, a fault or a finding can point at. */
function naming(d: DiagramFile) {
  const names = new Map(d.nodes.map((n) => [n.id, nodeName(n)]));
  for (const a of d.annotations ?? []) names.set(a.id, cleanText(a.text).trim().split("\n")[0] || a.id);
  return (id: string) => names.get(id) ?? id;
}

/** The collapsed boundary a component is in: the outermost, which is the one that's drawn. */
function cards(d: DiagramFile) {
  const groups = new Map((d.groups ?? []).map((g) => [g.id, g]));
  return (node: DiagramNode): string | undefined => {
    let card: string | undefined;
    const seen = new Set<string>();
    for (let g = groups.get(node.group ?? ""); g && !seen.has(g.id); g = groups.get(g.group ?? "")) {
      seen.add(g.id);
      if (g.collapsed) card = g.id;
    }
    return card;
  };
}

/** A component in What breaks first, called as the panel calls it. */
function outageNames(d: DiagramFile) {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const cardOf = cards(d);
  const boundary = outageBoundary(d, (id) => cardOf(byId.get(id)!));
  const name = naming(d);
  return (id: string) => outageHead(name(id), boundary(id));
}

function pictureNote(d: DiagramFile): string | undefined {
  const closed = new Set(d.nodes.map(cards(d)).filter((id) => id !== undefined));
  if (!closed.size) return undefined;
  const names = (d.groups ?? []).filter((g) => closed.has(g.id)).map((g) => words(g.label));
  return t("report.collapsed", {
    count: names.length,
    // A few, since the picture's own page has room for three lines (./report-page.css).
    names: nameList(
      names.map((name) => name || t("chrome.untitledBoundary")),
      3,
    ),
  });
}

/** "Orders, Payments and 3 more". */
function nameList(names: string[], max: number = CAPS.names): string {
  const shown = names.slice(0, max).map(theirs);
  if (names.length > max) shown.push(t("whatBreaks.callersRest", { count: names.length - max }));
  return formatList(shown);
}

const trafficName = (s: ReportSource) => s.diagram.simulations?.find((x) => x.id === s.traffic)?.title;

function trafficLine(s: ReportSource): Block {
  const title = trafficName(s);
  return note(title === undefined ? t("report.trafficOwn") : t("report.trafficSaved", { simulation: theirs(title) }));
}

// ------------------------------------------------------------ what it's made of

/** A boundary's name after those of the boundaries around it, outermost first. */
function boundaryPath(d: DiagramFile, id: string): string[] {
  const groups = new Map((d.groups ?? []).map((g) => [g.id, g]));
  const path: string[] = [];
  for (let g = groups.get(id); g; g = g.group ? groups.get(g.group) : undefined) {
    path.unshift(words(g.label) || g.id);
    // A file can say that two boundaries hold each other.
    groups.delete(g.id);
  }
  return path;
}

/** A setting nobody typed, by component: the same one counts once, wherever the report shows it. */
const assumedKey = (node: string, setting: string) => `${node}\0${setting}`;

function components(s: ReportSource): { blocks: Block[]; assumed: string[] } {
  const d = s.diagram;
  if (!d.nodes.length) {
    const rest = [...connections(d, readingRank(d)), ...notes(d)];
    return { blocks: rest.length ? rest : [p(t("report.empty"))], assumed: [] };
  }
  // Of every component, those past the cut too.
  const settings = new Map(d.nodes.map((n) => [n.id, nodeSettings(d, n)]));
  const assumed = [...settings].flatMap(([id, own]) => own.assumed.map((key) => assumedKey(id, key)));
  const rank = readingRank(d);
  const out: Block[] = [];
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
          const detail = words(n.sublabel);
          return [
            [{ name: nodeName(n) }],
            // The subtitle a new component comes with only repeats its kind.
            detail && detail !== stencil.defaultSublabel && detail !== stencilSubtitle(stencil)
              ? [kind, { br: true }, { name: detail }]
              : [kind],
            [settings.get(n.id)!.text],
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
  if (assumed.length) out.push(note(t("report.defaultsNote")));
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
        const label = words(e.label);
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

const onlyNotes = (d: DiagramFile) => !d.nodes.length && !d.edges.length;

/** What people wrote on the diagram: about a component, on a sticky note, or as plain text. */
function notes(d: DiagramFile): Block[] {
  const written = [
    ...d.nodes.map((n) => ({ title: nodeName(n), text: n.description })),
    ...(d.annotations ?? []).flatMap((a) =>
      a.kind === "note" || a.kind === "text" ? [{ title: "", text: a.text }] : [],
    ),
  ].flatMap(({ title, text }) => (words(text) ? [{ title, text: text! }] : []));
  if (!written.length) return [];
  return [
    // Alone in their section they are its title.
    ...(onlyNotes(d) ? [] : [heading(t("report.notes"))]),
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
    p(wholeRates(view.detail)),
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
                ? [[{ name: nodeName(n) }], [rate(n.offered)], ["–"], [wholeRates(n.text)]]
                : [
                    [{ name: nodeName(n) }],
                    [rate(n.offered)],
                    [rate(n.capacity)],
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
  const found = h.ok;
  const why = found.kind === "unavailable" ? found.caveats.map((c) => c.reason) : [];
  // The section already says that there's no traffic.
  if (why.includes("no-demand")) return [];
  // The panel's words for these are for someone who can move its slider. Here there's only the document.
  if (why.includes("budget")) return [heading(t("report.headroom")), p(t("report.headroomTooLong"))];
  const open = found.kind === "unavailable" && !why.some((r) => r === "admission" || r === "zero-capacity");
  const lines = findings(found, workload);
  return [
    heading(t("report.headroom")),
    p({ bold: [open ? t("report.headroomUnknown") : wholeRates(outcome(found, workload))] }),
    ...(found.kind === "exceeded" && found.caveats.length ? [p(t("capacityPanel.checkPartial"))] : []),
    ...listOf(lines.slice(0, CAPS.names).map((line) => ({ text: richText(line) }))),
    ...andMore(lines.length - CAPS.names),
    note(wholeRates(t("report.headroomBasis"))),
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
      ? t("report.at", { time: time(e.atMs ?? 0) })
      : WHENS.find((w) => w.value === (e.when ?? "end"))!.label();
  return [
    "system" in metric ? t("simPanel.wholeSystem") : { name: name(metric.node) },
    ` · ${joined(["node" in metric && metric.group && theirs(metric.group), what])} ${OPS[e.op]} ${formatNumber(e.value, { maximumFractionDigits: 20 })} · ${when}`,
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
            time: isolate(time(r.atMs ?? 0)),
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
            text: [{ name: e.label }],
            under: [
              {
                items: [
                  {
                    text: [
                      t("latency.budgetHop", {
                        hop: isolate(name(r.hop.node)),
                        added: isolate(formatNumber(r.hop.addedMs, { maximumFractionDigits: 0 })),
                        mean: isolate(formatNumber(r.hop.meanMs, { maximumFractionDigits: 0 })),
                      }),
                    ],
                  },
                ],
              },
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
          under: [
            {
              // What a new version cost is in its own story: how many met it, and how many failed there.
              items: [
                w.lost ?? deployStory(window, d).join(" · "),
                w.callers,
                w.fallback,
                w.latency,
                w.recovery,
              ].flatMap((text) => (text ? [{ text: [text] }] : [])),
            },
          ],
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
    evidence.tooBig.length > 0 &&
      t("report.tooBig", { count: evidence.tooBig.length, names: nameList(evidence.tooBig) }),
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
        text: labelled({ name: name(x.node) }, shapeSummary(x.shape, time)),
      }));
      return [
        heading({ name: sim.title }),
        ...(words(sim.description)
          ? [{ kind: "quote", blocks: textBlocks(sim.description!, CAPS.note) } as const]
          : []),
        ...(traffic.length ? [p(t("report.traffic")), ...listOf(traffic)] : []),
        ...andMore(sim.traffic.length - CAPS.names),
        p(
          joined([
            t("report.playedFor", { time: time(run.playedMs) }),
            t("report.seed", { seed: String(sim.seed ?? 1) }),
            (sim.scale ?? 1) !== 1 && t("checksCard.dotScale", { count: sim.scale! }),
            outcome && (outcome.dropped ? t("whatBreaks.lost", { count: outcome.dropped }) : t("report.nothingLost")),
          ]),
        ),
        // Stopped before its end: nothing it shows so far is a verdict.
        ...(run.capped ? [p({ bold: [summary ? t("report.capped") : t("report.cappedOnly")] })] : []),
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
  const headed = outageNames(s.diagram);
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
    // As in the panel: "these percentages" are only there with something in the ranking.
    ...(plan.baselinePilesUp && worst.length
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
              [`${formatNumber(i + 1)}. `, { name: headed(o.node) }],
              [outageShareShort(o)],
              sentences([
                // "2%" beside "No messages lost" reads as a mistake: what's missing is in the dead-letter queue.
                ...(!o.lost && o.deadLettered ? [t("report.toDeadLetter", { count: o.deadLettered })] : []),
                ...outageWords(o, name)
                  .filter(
                    (w) => w.key !== "missing" && !(!o.lost && o.deadLettered && ["lost", "dead"].includes(w.key)),
                  )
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
        const shows = f.evidence ?? [];
        const under: ListItem[] = [
          ...shows.slice(0, NAMES).map((e) => ({ text: [presentEvidence(e)] })),
          ...(shows.length > NAMES
            ? [{ text: [t("checksCard.moreSimulations", { count: shows.length - NAMES })] }]
            : []),
          ...(f.fix ? [{ text: [suggested(f.fix.label)] }] : []),
        ];
        return {
          text: [{ bold: [f.title] }, { br: true }, f.message],
          ...(under.length ? { under: [{ items: under }] } : {}),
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
              const reason = words(reasons.get(`${f.rule}:${f.target}`));
              return {
                text: [
                  presentFinding(f).title,
                  ...(reason ? [" ", { italic: [t("findings.quoted", { name: theirs(reason) })] }] : []),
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

/** The counts a row's hours rest on that nobody typed. */
function assumedCounts(s: ReportSource, row: CostRow): { setting: string; text: string }[] {
  const own = propsIn(
    s.workload[1],
    s.diagram.nodes.find((n) => n.id === row.id)!,
  );
  const steps = row.lines.flatMap((line) => line.terms.flatMap((term) => term.steps));
  const count = (kind: "replicas" | "shards") => steps.find((step) => step.kind === kind)?.value;
  const [replicas, shards] = [count("replicas"), count("shards")];
  return [
    ...(replicas !== undefined && own.replicas === undefined && !row.notes.includes("autoscaled")
      ? [{ setting: "replicas", text: assumedSetting(t("inspector.replicas"), formatNumber(replicas)) }]
      : []),
    ...(shards !== undefined && own.partitions === undefined
      ? [{ setting: "partitions", text: assumedSetting(t("inspector.partitions"), formatNumber(shards)) }]
      : []),
  ];
}
const assumedInCost = (s: ReportSource) =>
  s.cost().rows.flatMap((row) => assumedCounts(s, row).map(({ setting }) => assumedKey(row.id, setting)));

function cost(s: ReportSource): Block[] {
  const report = s.cost();
  if (!report.rows.length) return [p(t("cost.nothingCounted"))];
  const priced = report.rows.some((row) => row.lines.some((line) => line.price));
  const money = (row: CostReport["rows"][number]) => row.currency ?? report.currency ?? row.inputs.prices?.currency;
  let room: number = CAPS.costRows;
  // What a row says in the panel without being opened.
  const warnings = report.rows.flatMap((row) =>
    [
      ...row.notes.filter((n) => WARNINGS.has(n)).map((n) => noteText(n, row.rule)),
      ...(row.currency && report.currency
        ? [t("cost.otherCurrency", { own: row.currency, shared: report.currency })]
        : []),
      ...(row.stale ? [t("cost.stale", { kind: stencilLabel(getStencil(row.stale.for)) })] : []),
    ].map((text) => ({ text: labelled({ name: nodeName(row) }, text) })),
  );
  return [
    trafficLine(s),
    p(joinedSentences(t("cost.lead"), report.shaped && t("cost.steady"), report.events && t("cost.timed"))),
    ...(report.total !== undefined && report.currency
      ? [
          lead(t("cost.total", { cost: formatMoney(report.total, report.currency) })),
          p(
            joinedSentences(
              t("report.pricesTyped", { date: formatDay(report.asOf!) }),
              report.missing > 0 && t("cost.missing", { count: report.missing }),
              report.foreign > 0 && t("cost.foreign", { count: report.foreign, shared: report.currency }),
            ),
          ),
          ...(words(s.diagram.prices?.note) ? [note({ name: s.diagram.prices!.note! })] : []),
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
          rows: shown.flatMap((row) => {
            const assumed = assumedCounts(s, row);
            return row.lines.map((line, i): Inline[][] => {
              const currency = money(row);
              return [
                i ? [] : [{ name: nodeName(row) }],
                [
                  driverName(line.driver, row.kind),
                  ...(i ? [] : assumed.flatMap(({ text }): Inline[] => [{ br: true }, text])),
                ],
                [line.quantity === undefined ? unknownText(line.unknown!) : formatQuantity(line.quantity)],
                ...(priced
                  ? [
                      line.price && currency ? [priceText(line.price, currency)] : ["–"],
                      line.cost !== undefined && currency ? [formatMoney(line.cost, currency)] : ["–"],
                    ]
                  : []),
              ];
            });
          }),
        },
      ];
    }),
    ...andMore(report.rows.length - CAPS.costRows),
    ...(assumedInCost(s).length && !s.include.has("components") ? [note(t("report.defaultsNote"))] : []),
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
    assumed > 0 && t("report.assumedCount", { count: assumed }),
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
    madeWith(s, revision && t("report.model", { revision: isolate(revision) })),
  ];
}

const madeWith = (s: ReportSource, model?: string) =>
  note(joinedSentences(s.build ? t("report.madeWithBuild", { build: isolate(s.build) }) : t("report.madeWith"), model));

// ------------------------------------------------------------ the whole document

/** "5/s from Mobile checkout": what the summary's numbers were worked out with. */
function assumedTraffic(s: ReportSource): string | undefined {
  const [d, simulation] = s.workload;
  const name = naming(d);
  const times = resolveMultiplier(simulation.multipliers?.traffic);
  const peaks = new Map<string, number>();
  for (const { node, shape } of simulation.traffic) peaks.set(node, (peaks.get(node) ?? 0) + peakRate(shape) * times);
  const from = [...peaks].filter(([, peak]) => peak > 0);
  if (!from.length) return undefined;
  const steady = simulation.traffic.every(({ shape }) => shape.kind === "constant");
  const values = {
    rate: rate(from.reduce((sum, [, peak]) => sum + peak, 0)),
    names: nameList(from.map(([node]) => name(node))),
    count: from.length,
  };
  const few = from.length <= 3;
  const title = trafficName(s);
  return joined([
    steady
      ? few
        ? t("report.trafficFrom", values)
        : t("report.trafficFromMany", values)
      : few
        ? t("report.trafficUpTo", values)
        : t("report.trafficUpToMany", values),
    title !== undefined && t("report.trafficIn", { simulation: theirs(title) }),
  ]);
}

function glance(s: ReportSource): Block[] {
  const d = s.diagram;
  const has = (id: OptionalSection) => s.include.has(id);
  const size = t("report.size", { nodes: d.nodes.length, edges: d.edges.length, groups: d.groups?.length ?? 0 });
  const items: ListItem[] = [];
  const add = (id: SectionId, title: string, ...text: Inline[]) =>
    items.push({ text: labelled({ bold: [{ jump: id, text: [title] }] }, ...text) });
  if (onlyNotes(d)) return [];
  if (has("components")) add("components", t("report.components"), size);
  else items.push({ text: [size] });
  const traffic = has("capacity") || has("outages") || has("cost") ? assumedTraffic(s) : undefined;
  if (traffic) items.push({ text: labelled({ bold: [t("report.trafficAssumed")] }, traffic) });
  if (has("capacity")) add("capacity", t("report.capacity"), s.capacity().headline);
  if (has("simulations") && s.evidence && "ok" in s.evidence) {
    const sums = { passed: 0, failed: 0, open: 0 };
    for (const run of s.evidence.ok.expectationSummaries ?? [])
      if (run.complete) {
        sums.passed += run.passed;
        sums.failed += run.failed;
        sums.open += run.pending;
      } else sums.open += run.total;
    // One that wasn't played decided nothing, which isn't the same as having no expectations.
    const played = new Set(s.evidence.ok.played.map((x) => x.id));
    for (const sim of d.simulations ?? []) if (!played.has(sim.id)) sums.open += sim.expectations?.length ?? 0;
    const text = joined([
      sums.passed > 0 && t("checksCard.passed", { count: sums.passed }),
      sums.failed > 0 && t("checksCard.failed", { count: sums.failed }),
      sums.open > 0 && t("checksCard.unresolved", { count: sums.open }),
    ]);
    if (text) add("simulations", t("checksCard.expectations"), text);
  }
  if (has("outages") && s.outages && "ok" in s.outages && s.outages.ok.status === "done") {
    const worst = s.outages.ok.outcomes.filter(harmful).sort(outageOrder(readingRank(d)))[0];
    if (worst)
      add(
        "outages",
        t("report.worstOutage"),
        { name: outageNames(d)(worst.node) },
        worst.missing === null ? "" : ` · ${outageShare(worst)}`,
      );
  }
  const found = has("checks") ? checked(s) : undefined;
  if (found?.result.ran.length) add("checks", t("report.checks"), checkCounts(found.result));
  if (has("cost")) {
    const { total, currency } = s.cost();
    if (total !== undefined && currency)
      add("cost", t("cost.title"), t("cost.total", { cost: formatMoney(total, currency) }));
  }
  return [{ kind: "list", items }];
}

/** What there is to report of a diagram: one without components can still have notes, and a picture of them. */
export const contents = (d: DiagramFile) => ({
  picture: !!(d.nodes.length || d.annotations?.length || d.groups?.length),
  components: !!(d.nodes.length || d.edges.length || notes(d).length),
  description: !!words(d.description),
});

/** Whether Mermaid has anything to draw: it knows no notes. */
export const inMermaid = (d: DiagramFile) =>
  !!(d.nodes.length || d.groups?.length || d.annotations?.some((a) => a.kind === "shape"));

export const sectionTitle = (id: OptionalSection | "limits", d: DiagramFile): string => {
  switch (id) {
    case "picture":
      return t("report.picture");
    case "components":
      return onlyNotes(d) && notes(d).length ? t("report.notes") : t("report.components");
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
    .map((id) => ({ id, title: sectionTitle(id, d), blocks: content[id]() }));
  const assumed = new Set([
    ...(s.include.has("components") ? made.assumed : []),
    ...(s.include.has("cost") ? assumedInCost(s) : []),
  ]);
  // Without components there are no numbers to explain.
  const numbers = d.nodes.length > 0;
  if (numbers) sections.push({ id: "limits", title: sectionTitle("limits", d), blocks: limits(s, assumed.size) });
  const locale = getLocale();
  return cleanReport({
    locale,
    rtl: isRtl(locale),
    title: words(d.title) || t("report.untitled"),
    intro: [
      note(t("report.madeOn", { date: formatDate(s.now, { day: "numeric", month: "long", year: "numeric" }) })),
      ...(s.private ? [p({ bold: [t("report.private")] })] : []),
      ...(words(d.description)
        ? [{ kind: "quote", plain: true, blocks: textBlocks(d.description!, CAPS.description) } as const]
        : []),
      ...(numbers ? [p(t("report.disclaimer"))] : []),
      ...glance(s),
      ...(numbers ? [] : [madeWith(s)]),
    ],
    sections,
    ...(s.picture && "ok" in s.picture ? { picture: s.picture.ok } : {}),
    pictureNote: pictureNote(d),
    ...(s.mermaid ? { mermaid: s.mermaid } : {}),
    noPicture: t("report.failed", {
      reason: s.picture && "failed" in s.picture ? s.picture.failed : t("report.failedGeneral"),
    }),
    noMermaid: inMermaid(d) ? t("report.noMermaid") : t("report.noMermaidNotes"),
  });
}
