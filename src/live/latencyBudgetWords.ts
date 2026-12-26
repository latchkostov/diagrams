import { t } from "../i18n";
import { formatNumber } from "../i18n/number";
import type { DiagramFile, Expectation } from "../model/types";
import { latencyHops } from "../sim/latencyHops";
import type { ExpectationState, NodeSimState } from "../sim/types";
import { isolate } from "./bidi";
import type { FollowedBudget } from "./followCalls";

/** Maximum latency budget rows shown under the run-end result. */
export const LATENCY_BUDGET_ROWS = 2;

const ms = (value: number) => isolate(formatNumber(value, { maximumFractionDigits: 0 }));

export interface LatencyBudgetRow {
  id: string;
  failed: boolean;
  summary: string;
  hop?: string;
  budget: FollowedBudget;
}

const isLatencyBudget = (
  e: Expectation,
): e is Expectation & { metric: { node: string; field: "p50" | "p95" }; op: "<" | "<=" } =>
  "node" in e.metric && (e.metric.field === "p50" || e.metric.field === "p95") && (e.op === "<" || e.op === "<=");

/** Builds up to two run-end latency budget rows (failed first) with optional hop attribution. */
export function latencyBudgetRows(
  expectations: readonly Expectation[],
  results: readonly ExpectationState[],
  diagram: DiagramFile,
  nodes: Record<string, NodeSimState>,
): LatencyBudgetRow[] {
  const byId = new Map(results.map((r) => [r.id, r]));
  const label = (id: string) => diagram.nodes.find((n) => n.id === id)?.label || id;
  const rows: LatencyBudgetRow[] = [];

  for (let i = 0; i < expectations.length; i++) {
    const exp = expectations[i];
    if (!isLatencyBudget(exp)) continue;
    const state = results[i]?.id === exp.id ? results[i] : byId.get(exp.id);
    if (!state || state.status === "pending") continue;
    const failed = state.status === "fail";
    const params = {
      node: isolate(label(exp.metric.node)),
      metric: exp.metric.field,
      measured: ms(state.value),
      budget: ms(exp.value),
    };
    const summary = failed ? t("latency.budgetOver", params) : t("latency.budgetWithin", params);
    const attribution = latencyHops(diagram, nodes, exp.metric.node);
    const top = attribution?.hops[0];
    const hop =
      top && attribution && attribution.meanMs > 0
        ? t("latency.budgetHop", {
            hop: isolate(label(top.node)),
            added: ms(top.addedMs),
            mean: ms(attribution.meanMs),
          })
        : undefined;
    rows.push({ id: exp.id, failed, summary, hop, budget: { ...exp.metric, ms: state.value } });
  }

  rows.sort((a, b) => Number(b.failed) - Number(a.failed));
  return rows.slice(0, LATENCY_BUDGET_ROWS);
}
