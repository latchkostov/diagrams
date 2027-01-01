import { t } from "../i18n";
import { formatList } from "../i18n/list";
import { formatNumber } from "../i18n/format";
import { isolate } from "../live/bidi";
import { formatRate } from "../live/format";
import type { OutagePlan } from "../checks/outagePlan";
import type { DiagramFile, Simulation } from "../model/types";
import { peakRate } from "../sim/scale";
import { resolveMultiplier } from "../sim/units";
import { cleanText, theirs } from "./clean";
import type { Block, Inline, ListItem } from "./document";

// What every document here is written with: the review report (./sections.ts) and the drill sheet (./drillSheet.ts).

export const p = (...text: Inline[]): Block => ({ kind: "p", text });
export const lead = (...text: Inline[]): Block => ({ kind: "p", tone: "lead", text });
export const note = (...text: Inline[]): Block => ({ kind: "p", tone: "note", text });
export const heading = (...text: Inline[]): Block => ({ kind: "heading", text });
export const listOf = (items: ListItem[]): Block[] => (items.length ? [{ kind: "list", items }] : []);
export const joined = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ");

/** "Orders API: more arrives than it can handle." */
export function labelled(label: Inline, ...value: Inline[]): Inline[] {
  const [before, rest] = t("report.labelled", { label: "\u0001", value: "\u0002" }).split("\u0001");
  const [between, after] = rest.split("\u0002");
  return [before, label, between, ...value, after].filter((part) => part !== "");
}

export const rate = (perSecond: number) => isolate(formatRate(perSecond));

/** Someone's words on one line; "" when there's nothing to read. */
export const words = (text: string | undefined) =>
  cleanText(text ?? "")
    .trim()
    .replace(/\s+/g, " ");
export const nodeName = (n: { id: string; label: string }) => words(n.label) || n.id;

/** Names by id, for anything a connection, a fault or a finding can point at. */
export function naming(d: DiagramFile) {
  const names = new Map(d.nodes.map((n) => [n.id, nodeName(n)]));
  for (const a of d.annotations ?? []) names.set(a.id, cleanText(a.text).trim().split("\n")[0] || a.id);
  return (id: string) => names.get(id) ?? id;
}

/** Names in a sentence before the rest is counted. */
const NAMES_SHOWN = 12;

/** "Orders, Payments and 3 more". */
export function nameList(names: string[], max = NAMES_SHOWN): string {
  const shown = names.slice(0, max).map(theirs);
  if (names.length > max) shown.push(t("whatBreaks.callersRest", { count: names.length - max }));
  return formatList(shown);
}

export const joinedSentences = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

/** Under every document: the app, its build and the rules the simulation followed. */
export const madeWith = (build: string, model?: string) =>
  note(joinedSentences(build ? t("report.madeWithBuild", { build: isolate(build) }) : t("report.madeWith"), model));

/**
 * "5/s from Mobile checkout": the rates that capacity and monthly use go by, each source at its highest. Undefined: there
 * are none. What a timeline starts, and what an outage was played with, isn't in it: see playedTraffic.
 */
export function assumedTraffic(d: DiagramFile, simulation: Simulation, title?: string): string | undefined {
  const name = naming(d);
  const times = resolveMultiplier(simulation.multipliers?.traffic);
  const peaks = new Map<string, number>();
  for (const { node, shape } of simulation.traffic) peaks.set(node, (peaks.get(node) ?? 0) + peakRate(shape) * times);
  const from = [...peaks].filter(([, peak]) => peak > 0);
  if (!from.length) return undefined;
  // All of them all the time: otherwise they needn't ever send this much together.
  const spans = new Set(
    simulation.traffic.map(({ shape }) =>
      shape.kind === "constant" ? `${shape.fromMs ?? 0} ${shape.durationMs}` : shape.kind,
    ),
  );
  const steady = spans.size === 1 && simulation.traffic[0].shape.kind === "constant";
  const values = {
    rate: rate(from.reduce((sum, [, peak]) => sum + peak, 0)),
    names: nameList(from.map(([node]) => name(node))),
    count: from.length,
  };
  const few = from.length <= 3;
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

/** Sources with a number of their own, before the rest is added up. */
const SOURCES = 3;

/** "600 messages from Web (10/s), in 60 s": what the outages were played with, as the engine sent it. */
export function playedTraffic(
  d: DiagramFile,
  { sent, simulation }: Pick<OutagePlan, "sent" | "simulation">,
  title?: string,
): string {
  const name = naming(d);
  const each = sent.slice(0, SOURCES).map(({ node, count, rate: at }) => {
    const values = { count, name: theirs(name(node)) };
    if (!at) return t("report.trafficSent", values);
    const [low, high] = [rate(at.low), rate(at.high)];
    // So seldom that it would say "0/s".
    if (high === rate(0)) return t("report.trafficSent", values);
    const shown = { ...values, rate: low === high ? high : t("report.trafficRange", { low, high }) };
    return at.more ? t("report.trafficSentAtAndMore", shown) : t("report.trafficSentAt", shown);
  });
  const rest = sent.slice(SOURCES);
  const more = rest.reduce((sum, { count }) => sum + count, 0);
  return joined([
    t("report.trafficPlayed", {
      sent: formatList([
        ...each,
        ...(rest.length ? [t("report.trafficSentMore", { count: more, sources: rest.length })] : []),
      ]),
      seconds: formatNumber(simulation.durationMs! / 1000, { maximumFractionDigits: 1 }),
    }),
    title !== undefined && t("report.trafficIn", { simulation: theirs(title) }),
  ]);
}
