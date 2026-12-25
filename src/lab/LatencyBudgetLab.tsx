import { LatencyBudget } from "../live/LatencyBudget";
import {
  latencyBudgetDiagram,
  latencyBudgetExpectations,
  latencyBudgetNodes,
  latencyBudgetReports,
  latencyBudgetResults,
} from "./latencyBudgetReportFixture";

export function LatencyBudgetLab() {
  return (
    <div className="lv-note" style={{ position: "static", maxWidth: 420 }} data-testid="lab-latency-budget">
      <LatencyBudget
        expectations={latencyBudgetExpectations}
        results={latencyBudgetResults}
        diagram={latencyBudgetDiagram}
        nodes={latencyBudgetNodes}
        reports={latencyBudgetReports}
      />
    </div>
  );
}
