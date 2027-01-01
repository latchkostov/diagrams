import { t } from "../i18n";
import { formatList } from "../i18n/list";
import { formatNumber } from "../i18n/format";
import { isolate } from "../live/bidi";
import { formatRate } from "../live/format";
import type { DiagramFile, Simulation } from "../model/types";
import { peakRate } from "../sim/scale";
import { resolveMultiplier, resolveScale } from "../sim/units";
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

/** Names of the places a simulation starts messages at, before the rest is counted. */
const PLACES = 3;

/**
 * "2,000 messages started at Event store": what the simulation's timeline starts by `endMs`, on top of its rates. As the
 * engine does it: those of one step are spread evenly, the first at once and the last when the step is over.
 */
function startedMessages(d: DiagramFile, simulation: Simulation, endMs: number): string | undefined {
  const name = naming(d);
  const nodes = new Set(d.nodes.map((n) => n.id));
  const scale = resolveScale(simulation.scale);
  const at = new Map<string, number>();
  const credits = new Map<string, number>();
  let planned = 0;
  let count = 0;
  for (const { atMs, action } of [...(simulation.timeline ?? [])].sort((a, b) => a.atMs - b.atMs)) {
    if (action.do !== "inject" || !nodes.has(action.node)) continue;
    const key = JSON.stringify([action.node, action.messageType]);
    const real = Math.max(0, action.count) * resolveMultiplier(simulation.multipliers?.traffic);
    const credit = (credits.get(key) ?? 0) + real / scale;
    const all = Math.floor(credit + 1e-9);
    credits.set(key, credit - all);
    planned += all;
    if (!all || atMs >= endMs) continue;
    const spread = all > 1 ? Math.max(0, action.spreadMs ?? 0) : 0;
    const some = spread ? Math.min(all, 1 + Math.floor((endMs - atMs) / (spread / (all - 1)) + 1e-9)) : all;
    count += some;
    at.set(action.node, (at.get(action.node) ?? 0) + some);
  }
  if (!count) return undefined;
  const values = { count: count * scale, names: nameList([...at.keys()].map(name), PLACES) };
  return count < planned
    ? t("report.trafficStartedIn", { ...values, seconds: formatNumber(endMs / 1000, { maximumFractionDigits: 1 }) })
    : t("report.trafficStarted", values);
}

/** "5/s from Mobile checkout": what the summary's numbers were worked out with. Undefined: nothing is sent. */
export function assumedTraffic(
  d: DiagramFile,
  simulation: Simulation,
  /** As much of it as is played. */
  endMs: number,
  title?: string,
): string | undefined {
  const name = naming(d);
  const times = resolveMultiplier(simulation.multipliers?.traffic);
  const peaks = new Map<string, number>();
  for (const { node, shape } of simulation.traffic) peaks.set(node, (peaks.get(node) ?? 0) + peakRate(shape) * times);
  const from = [...peaks].filter(([, peak]) => peak > 0);
  const started = startedMessages(d, simulation, endMs);
  if (!from.length && !started) return undefined;
  const steady = simulation.traffic.every(({ shape }) => shape.kind === "constant");
  const values = {
    rate: rate(from.reduce((sum, [, peak]) => sum + peak, 0)),
    names: nameList(from.map(([node]) => name(node))),
    count: from.length,
  };
  const few = from.length <= 3;
  return joined([
    !!from.length &&
      (steady
        ? few
          ? t("report.trafficFrom", values)
          : t("report.trafficFromMany", values)
        : few
          ? t("report.trafficUpTo", values)
          : t("report.trafficUpToMany", values)),
    started,
    title !== undefined && t("report.trafficIn", { simulation: theirs(title) }),
  ]);
}
