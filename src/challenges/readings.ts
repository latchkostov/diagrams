import { t } from "../i18n";
import type { LiveState } from "../live/controller";
import { formatCount, formatRate } from "../live/format";
import { latencyDuration } from "../live/latencyFormat";
import type { DiagramFile } from "../model/types";
import { Crossings, measures, type Measure } from "./measures";

export { Crossings };

// What Live measures at one component or connection, in the words of someone on call. The same counts as Live's badges
// and cards (docs/SIMULATION.md), and nothing worked out from settings: a reading is evidence.

export interface Reading {
  key: string;
  label: string;
  value: string;
  /** The same when nothing is wrong, where that's known. */
  usual?: string;
}

/** What a measurement is called. A source gets answers, and everything else handles requests. */
export function measureLabel(diagram: DiagramFile, { key, on }: Pick<Measure, "key" | "on">, source: boolean): string {
  if (on !== undefined) {
    const to = diagram.edges.find((e) => e.id === on)?.to;
    return t("challenge.onCall.waiting", { name: diagram.nodes.find((n) => n.id === to)?.label ?? to ?? on });
  }
  switch (key) {
    case "across":
      return t("challenge.onCall.across");
    case "out":
      return t("challenge.onCall.out");
    case "failed":
      return t("challenge.onCall.failed");
    case "time":
      return t("challenge.onCall.time");
    case "busy":
      return t("challenge.onCall.busy");
    case "line":
      return t("challenge.onCall.line");
    default:
      return source ? t("challenge.onCall.answered") : t("challenge.onCall.handled");
  }
}

export const measureWords = ({ kind, value, of }: Pick<Measure, "kind" | "value" | "of">): string =>
  kind === "rate"
    ? formatRate(value)
    : kind === "duration"
      ? latencyDuration(value)
      : of === undefined
        ? formatCount(value)
        : t("challenge.onCall.of", { count: formatCount(value), max: formatCount(of) });

export function readings(
  diagram: DiagramFile,
  state: Pick<LiveState, "snapshot">,
  crossings: Crossings,
  id: string,
  usual?: Record<string, number>,
): Reading[] {
  const source = state.snapshot.nodes[id]?.role === "source";
  return measures(diagram, state, crossings, id).map((m) => ({
    key: m.key,
    label: measureLabel(diagram, m, source),
    value: measureWords(m),
    ...(usual && { usual: measureWords({ kind: m.kind, value: usual[m.key] ?? 0 }) }),
  }));
}
