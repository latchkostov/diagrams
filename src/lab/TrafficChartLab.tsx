import "../styles/traffic.css";
import { readLayout } from "../traffic/layout";
import { scanRows, toCurve, type Curve } from "../traffic/rows";
import { samples } from "../traffic/samples";
import { busiest, lengthOf, toStages } from "../traffic/stages";
import { TrafficChart } from "../traffic/TrafficChart";
import { momentWords } from "../traffic/words";
import { useEffect, useState } from "react";

/** A shop's day from a made-up export: few stages, many, and its busiest ten minutes. */
export function TrafficChartLab() {
  const [curve, setCurve] = useState<Curve | null>(null);
  useEffect(() => {
    let shown = true;
    const text = samples.cloudwatch();
    const { delimiter, decimal, dataStart, time, value, columns } = readLayout(text);
    const timeFormat = columns[time].times[0];
    void scanRows(text, { delimiter, decimal, dataStart, time, timeFormat, values: [value], labels: [] }).then(
      (rows) => shown && setCurve(toCurve(rows, { kind: "count" })),
    );
    return () => {
      shown = false;
    };
  }, []);
  if (!curve) return null;
  const day = { from: 0, to: lengthOf(curve) };
  const views = [
    { id: "few", span: day, sec: 120, stages: 4 },
    { id: "many", span: day, sec: 120, stages: 30 },
    { id: "busiest", span: busiest(curve, 600), sec: 600 },
  ];
  return (
    <div style={{ display: "grid", gap: 24, maxWidth: 620 }} data-testid="lab-traffic-chart">
      {views.map(({ id, span, sec, stages }) => (
        <TrafficChart
          key={id}
          fit={toStages(curve, span, sec * 1000, stages)}
          moment={(share) => momentWords(curve.start + span.from + share * (span.to - span.from), "dmy", 0, curve)}
        />
      ))}
    </div>
  );
}
