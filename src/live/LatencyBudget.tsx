import { useId } from "react";
import "../styles/latency-budget.css";
import { t } from "../i18n";
import type { DiagramFile, Expectation } from "../model/types";
import type { ExpectationState, NodeSimState } from "../sim/types";
import { latencyBudgetRows } from "./latencyBudgetWords";

/** Run-end latency budget summary: up to two p50/p95 budgets (failed first) with the busiest hop. */
export function LatencyBudget({
  expectations,
  results,
  diagram,
  nodes,
}: {
  expectations: readonly Expectation[];
  results: readonly ExpectationState[];
  diagram: DiagramFile;
  nodes: Record<string, NodeSimState>;
}) {
  const heading = useId();
  const rows = latencyBudgetRows(expectations, results, diagram, nodes);
  if (!rows.length) return null;
  return (
    <section className="lv-latency-budget" aria-labelledby={heading} data-testid="live-latency-budget">
      <h3 className="lv-latency-budget-title" id={heading}>
        {t("latency.budgetTitle")}
      </h3>
      {/* An explicit role keeps list semantics in Safari once list-style is none. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
      <ul className="lv-latency-budget-rows" role="list">
        {rows.map((row, i) => (
          <li key={`${row.id}:${i}`} data-testid={`live-latency-budget-${i}`}>
            <span className={row.failed ? "lv-latency-budget-over" : "lv-latency-budget-within"}>{row.summary}</span>
            {row.hop && (
              <span className="lv-latency-budget-hop" data-testid={`live-latency-budget-${i}-hop`}>
                {row.hop}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
