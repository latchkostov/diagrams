import { useMemo } from "react";
import type { EditorApi } from "../editor/types";
import { t, useLocale } from "../i18n";
import type { DiagramFile, Simulation } from "../model/types";
import { CostRowView } from "./CostRowView";
import { formatDay } from "./format";
import { costReport } from "./usage";
import "../styles/cost.css";

/** One component's month, in the inspector. */
export function NodeCost({
  diagram,
  simulation,
  id,
  editor,
}: {
  diagram: DiagramFile;
  simulation: Simulation;
  id: string;
  editor?: EditorApi;
}) {
  useLocale();
  const report = useMemo(() => costReport(diagram, simulation), [diagram, simulation]);
  const row = report.rows.find((r) => r.id === id);
  if (!row) return <p data-testid="cost-not-counted">{t("cost.notCountedHere")}</p>;
  const own = row.stale ? undefined : row.inputs.prices;
  const asOf = (own ?? diagram.prices)?.asOf;
  return (
    <div className="cost">
      <p className="cost-lead">
        {t("cost.lead")} {report.shaped && t("cost.steady")} {report.events && t("cost.timed")}
      </p>
      <CostRowView key={id} row={row} shared={report.currency} diagram={diagram} editor={editor} alone />
      {row.cost !== undefined && asOf && (
        <p className="cost-lead" data-testid="cost-dated">
          {t("cost.asOf", { date: formatDay(asOf) })}
        </p>
      )}
    </div>
  );
}
