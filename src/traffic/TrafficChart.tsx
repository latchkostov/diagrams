import { useState } from "react";
import { t } from "../i18n";
import type { Fit } from "./stages";
import { rateWords } from "./words";

// The file's curve as an area and the stages as a line over it. A slider lies over the plot, so the readout works with
// a pointer, a finger, the arrow keys and a screen reader alike.

const HEIGHT = 100;
const share = (n: number) => `${(n * 100).toFixed(3)}%`;

export function TrafficChart({ fit, moment }: { fit: Fit; moment: (share: number) => string }) {
  const [at, setAt] = useState<number | null>(null);
  const { cells, shape } = fit;
  const n = cells.length;
  const points = [{ ms: 0, rate: shape.startRate ?? 0 }];
  for (const s of shape.stages) points.push({ ms: points[points.length - 1].ms + s.durationMs, rate: s.targetRate });
  const playMs = points[points.length - 1].ms;
  const top = Math.max(fit.peak, fit.stagesPeak) || 1;
  // A step of the chart can stand for several rows: the one with the highest shows it, so the peak isn't drawn too low.
  const peakCell = Math.min(n - 1, Math.floor(fit.peakShare * n));
  const file = (i: number) => (i === peakCell ? fit.peak : cells[i]);
  const y = (rate: number) => (HEIGHT * (1 - rate / top)).toFixed(2);
  const stagesAt = (ms: number) => {
    const k = Math.max(
      1,
      points.findIndex((p) => p.ms >= ms),
    );
    const [a, b] = [points[k - 1], points[k]];
    return a.rate + ((b.rate - a.rate) * (ms - a.ms)) / (b.ms - a.ms);
  };
  let area = `M0 ${HEIGHT}`;
  for (let i = 0; i < n; i++) area += `V${y(file(i))}H${i + 1}`;
  const middle = at === null ? 0 : (at + 0.5) / n;
  const stagesNow = at === null ? 0 : at === peakCell ? fit.stagesPeak : stagesAt(middle * playMs);
  const point = (i: number) =>
    t("trafficImport.point", {
      time: moment(i === peakCell ? fit.peakShare : (i + 0.5) / n),
      rate: rateWords(file(i)),
      stages: rateWords(i === peakCell ? fit.stagesPeak : stagesAt(((i + 0.5) / n) * playMs)),
    });
  const highest = { rate: rateWords(fit.peak), time: moment(fit.peakShare) };
  return (
    <div className="ti-chart" data-testid="traffic-chart">
      <div className="ti-legend">
        <span>
          <i className="ti-key" aria-hidden="true" />
          {t("trafficImport.file")}
        </span>
        <span>
          <i className="ti-key is-stages" aria-hidden="true" />
          {t("trafficImport.stages")}
        </span>
        <span className="ti-readout" data-testid="traffic-readout">
          {at === null ? t("trafficImport.notePeak", highest) : point(at)}
        </span>
      </div>
      <div
        className="ti-plot"
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * n))));
        }}
        onPointerLeave={() => setAt(null)}
      >
        <svg viewBox={`0 0 ${n} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          <path className="ti-file" d={`${area}V${HEIGHT}Z`} />
          <line className="ti-base" x1={0} x2={n} y1={HEIGHT} y2={HEIGHT} vectorEffect="non-scaling-stroke" />
          {at !== null && (
            <line
              className="ti-cross"
              x1={at + 0.5}
              x2={at + 0.5}
              y1={0}
              y2={HEIGHT}
              vectorEffect="non-scaling-stroke"
            />
          )}
          <polyline
            className="ti-line"
            points={points.map((p) => `${((p.ms / playMs) * n).toFixed(2)},${y(p.rate)}`).join(" ")}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {points.map((p, k) => (
          <i key={k} className="ti-dot" style={{ left: share(p.ms / playMs), top: share(1 - p.rate / top) }} />
        ))}
        {at !== null && (
          <i className="ti-dot is-now" style={{ left: share(middle), top: share(1 - stagesNow / top) }} />
        )}
        <input
          type="range"
          className="ti-scrub"
          min={0}
          max={n - 1}
          value={at ?? peakCell}
          onChange={(e) => setAt(Number(e.target.value))}
          onFocus={(e) => e.target.matches(":focus-visible") && setAt(peakCell)}
          onBlur={() => setAt(null)}
          aria-label={t("trafficImport.chart", { count: shape.stages.length, ...highest })}
          aria-valuetext={point(at ?? peakCell)}
          name="traffic-scrub"
          data-testid="traffic-scrub"
        />
      </div>
      <div className="ti-ends" aria-hidden="true">
        <span>{moment(0)}</span>
        <span>{moment(1)}</span>
      </div>
    </div>
  );
}
