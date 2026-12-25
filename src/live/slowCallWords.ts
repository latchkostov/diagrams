import { t } from "../i18n";
import { formatNumber } from "../i18n/number";
import type { DiagramFile } from "../model/types";
import type { PathPart, PathReport } from "../sim/callPath";
import { isolate } from "./bidi";

const ms = (value: number) => isolate(formatNumber(value, { maximumFractionDigits: 0 }));

export interface SlowCallsView {
  /** Which calls the numbers are from. */
  calls: string;
  most: string;
  parts: { text: string; ms: string; share: number }[];
  total: string;
}

/** Parts under this share of the time are counted together. */
const SMALL = 0.02;

function partText(part: PathPart, diagram: DiagramFile): string {
  const label = (id: string | undefined) => isolate(diagram.nodes.find((n) => n.id === id)?.label || (id ?? ""));
  const edge = part.edge === undefined ? undefined : diagram.edges.find((e) => e.id === part.edge);
  const ends = { from: label(edge?.from), to: label(edge?.to) };
  const node = label(part.node);
  switch (part.kind) {
    case "queue":
      return t("latencyBudget.partQueue", { node });
    case "work":
      return t("latencyBudget.partWork", { node });
    case "connection":
      return t("latencyBudget.partConnection", ends);
    case "there":
      return t("latencyBudget.partThere", ends);
    case "back":
      return t("latencyBudget.partBack", ends);
    case "unanswered":
      return t("latencyBudget.partUnanswered", ends);
    case "tries":
      return t("latencyBudget.partTries", ends);
    case "attempts":
      return t("latencyBudget.partAttempts", { node });
    case "fallback":
      return t("latencyBudget.partFallback", ends);
    case "broker":
      return t("latencyBudget.partBroker", { node });
    case "other":
      return part.reason === "step"
        ? t("latencyBudget.partStep")
        : part.reason === "paused"
          ? t("latencyBudget.partPaused", { node })
          : t("latencyBudget.partUnknown");
  }
}

/** Whole milliseconds that still add up to the whole total: what's left over goes to those cut the most. */
export function wholeMs(parts: readonly number[], total: number): number[] {
  const whole = parts.map(Math.floor);
  const left = Math.round(total) - whole.reduce((sum, n) => sum + n, 0);
  parts
    .map((part, i) => ({ i, cut: part - whole[i] }))
    .sort((a, b) => b.cut - a.cut)
    .slice(0, Math.max(0, left))
    .forEach(({ i }) => whole[i]++);
  return whole;
}

export function slowCallsView(report: PathReport, metric: string, diagram: DiagramFile): SlowCallsView {
  const { calls, meanMs } = report;
  const small = report.parts.filter((part) => part.ms < meanMs * SMALL);
  const shown = small.length > 1 ? report.parts.filter((part) => !small.includes(part)) : report.parts;
  const lines = shown.map((part) => ({ text: partText(part, diagram), ms: part.ms }));
  if (small.length > 1)
    lines.push({
      text: t("latencyBudget.partSmall", { count: small.length }),
      ms: small.reduce((sum, part) => sum + part.ms, 0),
    });
  const whole = wholeMs(
    lines.map((line) => line.ms),
    meanMs,
  );
  // What nothing in the design causes is never what to look at first.
  const top = shown.reduce<number>(
    (best, part, i) => (part.kind !== "other" && (best < 0 || part.ms > shown[best].ms) ? i : best),
    -1,
  );
  const ends = [...new Set([report.fromMs, report.toMs].map((n) => formatNumber(n, { maximumFractionDigits: 0 })))];
  const range = { count: calls, metric, range: isolate(ends.join("–")) };
  const share = { part: lines[top]?.text ?? "", ms: ms(whole[top] ?? 0), total: ms(meanMs) };
  return {
    calls: report.how === "answer" ? t("latencyBudget.calls", range) : t("latencyBudget.messages", range),
    most:
      top < 0 ? "" : lines[top].ms > meanMs / 2 ? t("latencyBudget.most", share) : t("latencyBudget.largest", share),
    parts: lines.map((line, i) => ({
      text: line.text,
      ms: t("latencyBudget.partMs", { ms: ms(whole[i]) }),
      share: line.ms / meanMs,
    })),
    total: t("latencyBudget.partMs", { ms: ms(meanMs) }),
  };
}
