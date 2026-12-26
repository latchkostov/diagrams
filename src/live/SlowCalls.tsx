import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import type { PathReport } from "../sim/callPath";
import { slowCallsView } from "./slowCallWords";

/** Where the time of a budget's calls went: the largest part at once, every part when opened. */
export function SlowCalls({
  report,
  metric,
  diagram,
  testId,
}: {
  report: PathReport;
  metric: string;
  diagram: DiagramFile;
  testId: string;
}) {
  const view = slowCallsView(report, metric, diagram);
  return (
    <>
      <span className="lv-latency-budget-hop" data-testid={`${testId}-calls`}>
        {view.most} {view.calls}
      </span>
      <details className="lv-slow-calls" data-testid={`${testId}-where`}>
        <summary data-testid={`${testId}-where-toggle`}>{t("latencyBudget.where")}</summary>
        <table>
          <tbody>
            {view.parts.map((part, i) => (
              <tr key={i} data-testid={`${testId}-part-${i}`}>
                <th scope="row">
                  {part.text}
                  <i aria-hidden style={{ inlineSize: `${Math.max(1, part.share * 100)}%` }} />
                </th>
                <td>{part.ms}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr data-testid={`${testId}-total`}>
              <th scope="row">{t("latencyBudget.total")}</th>
              <td>{view.total}</td>
            </tr>
          </tfoot>
        </table>
        {report.together && <p data-testid={`${testId}-together`}>{t("latencyBudget.together")}</p>}
      </details>
    </>
  );
}
