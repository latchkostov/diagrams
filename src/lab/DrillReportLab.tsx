import { DrillReport } from "../live/DrillReport";
import { drillReportWindows } from "./drillReportFixture";
import { faultDrillFixture } from "./faultDrillFixture";

export function DrillReportLab() {
  return (
    <div className="lv-note" style={{ position: "static", maxWidth: 420 }} data-testid="lab-drill-report">
      <DrillReport windows={drillReportWindows} diagram={faultDrillFixture()} />
    </div>
  );
}
