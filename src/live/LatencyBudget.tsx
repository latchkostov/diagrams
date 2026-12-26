import { useEffect, useId, useState } from "react";
import "../styles/latency-budget.css";
import { t } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import type { DiagramFile, Expectation } from "../model/types";
import type { PathReport } from "../sim/callPath";
import type { ExpectationState, NodeSimState } from "../sim/types";
import type { LiveController } from "./controller";
import { latencyBudgetRows } from "./latencyBudgetWords";

const loadSlowCalls = () => withCatalogs(["simulation"], import("./slowCallsReport"));
type SlowCallsModule = Awaited<ReturnType<typeof loadSlowCalls>>;
type Reports = readonly (PathReport | undefined)[];

/** The run on screen, which is played again off screen to follow its calls. */
export type EndedRun = Pick<LiveController, "verificationContext" | "verificationRevision" | "busy">;

/** Run-end latency budget summary: up to two p50/p95 budgets (failed first), and where the time of their calls went. */
export function LatencyBudget({
  expectations,
  results,
  diagram,
  nodes,
  run,
  untilMs = 0,
  reports: given,
}: {
  expectations: readonly Expectation[];
  results: readonly ExpectationState[];
  diagram: DiagramFile;
  nodes: Record<string, NodeSimState>;
  run?: EndedRun;
  untilMs?: number;
  /** The Lab: reports that are there already. */
  reports?: Reports;
}) {
  const heading = useId();
  const rows = latencyBudgetRows(expectations, results, diagram, nodes);
  const [ui, setUi] = useState<SlowCallsModule>();
  const [followed, setFollowed] = useState<{ key: string; reports?: Reports }>();
  const budgets = JSON.stringify(rows.map((row) => row.budget));
  const key = run && !run.busy ? `${run.verificationRevision}:${untilMs}:${budgets}` : "";
  useEffect(() => {
    if ((!key && !given) || budgets === "[]") return;
    let stop: (() => void) | undefined;
    let gone = false;
    loadSlowCalls().then(
      (module) => {
        if (gone) return;
        setUi(module);
        if (key)
          stop = module.followSlowCalls(
            { context: run!.verificationContext(), untilMs, budgets: JSON.parse(budgets) },
            (reports) => setFollowed({ key, reports }),
          );
      },
      // Offline before it was ever loaded: the averages below stay.
      () => !gone && setFollowed({ key }),
    );
    return () => {
      gone = true;
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the run's state
  }, [key, given]);
  if (!rows.length) return null;
  const reports = given ?? (followed?.key === key ? followed.reports : undefined);
  const waiting = !!key && !given && followed?.key !== key;
  return (
    <section className="lv-latency-budget" aria-labelledby={heading} data-testid="live-latency-budget">
      <h3 className="lv-latency-budget-title" id={heading}>
        {t("latency.budgetTitle")}
      </h3>
      {/* An explicit role keeps list semantics in Safari once list-style is none. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
      <ul className="lv-latency-budget-rows" role="list">
        {rows.map((row, i) => {
          const testId = `live-latency-budget-${i}`;
          const report = reports?.[i];
          return (
            <li key={`${row.id}:${i}`} data-testid={testId}>
              <span className={row.failed ? "lv-latency-budget-over" : "lv-latency-budget-within"}>{row.summary}</span>
              {ui && report ? (
                <ui.SlowCalls report={report} metric={row.budget.field} diagram={diagram} testId={testId} />
              ) : waiting && ui ? (
                <span className="lv-latency-budget-hop" data-testid={`${testId}-following`}>
                  {ui.following(row.budget.field)}
                </span>
              ) : (
                !waiting && (
                  <>
                    {row.hop && (
                      <span className="lv-latency-budget-hop" data-testid={`${testId}-hop`}>
                        {row.hop}
                      </span>
                    )}
                    {/* Nothing measured, nothing to follow: the summary says so. */}
                    {ui && key && row.budget.ms > 0 && (
                      <span className="lv-latency-budget-note" data-testid={`${testId}-not-followed`}>
                        {ui.notFollowed()}
                      </span>
                    )}
                  </>
                )
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
