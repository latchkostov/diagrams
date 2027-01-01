import { memo, useEffect, useState } from "react";
import { t, useLocale } from "../i18n";
import { resolveMultiplier } from "../sim/units";
import { trafficHeadroom } from "./trafficHeadroom";
import { useTryTraffic, type TryOptions } from "./tryTraffic/useTryTraffic";
import { findings, outcome, type Result, type Workload } from "./trafficCheckWords";

export type { Workload };

// Project only the sampled multiplier. The planner makes no promise about gaps
// between stops or the actual date when a component will exceed capacity.
function GrowthProjection({ start, result, checking }: { start: number; result?: Result; checking: boolean }) {
  const [engaged, setEngaged] = useState(false);
  const [draft, setDraft] = useState("10");
  const rate = Number(draft);
  const target =
    result && result.kind !== "unavailable" && start > 0 && result.traffic > start ? result.traffic : undefined;
  // Once used, keep the field and summary mounted through invalidation and rechecks.
  if (!target && !engaged) return null;
  const valid = Number.isFinite(rate) && rate >= 0.01;
  // Subtract the logs to avoid overflow for tiny starting multipliers. A small
  // tolerance keeps an exact whole month from rounding up on floating point noise.
  const months =
    valid && target
      ? Math.max(1, Math.ceil((Math.log(target) - Math.log(start)) / Math.log1p(rate / 100) - 1e-9))
      : null;
  return (
    <details onFocus={() => setEngaged(true)} onToggle={() => setEngaged(true)}>
      <summary data-testid="capacity-growth">{t("capacityPanel.growth")}</summary>
      <label className="cap-rate">
        {t("capacityPanel.growthMonthly")}
        <input
          type="number"
          data-testid="capacity-growth-rate"
          min={0.01}
          step="any"
          value={draft}
          aria-invalid={!valid || undefined}
          onChange={(e) => setDraft(e.currentTarget.value)}
        />
        <span>%</span>
      </label>
      <div role="status" data-testid="capacity-growth-result">
        {!valid
          ? t("capacityPanel.growthInvalid")
          : months
            ? t("capacityPanel.growthResult", { count: months, start: start + "×", target: target + "×" })
            : result
              ? t("capacityPanel.growthNone")
              : checking
                ? t("capacityPanel.growthChecking")
                : t("capacityPanel.growthAgain")}
      </div>
      {t("capacityPanel.growthBasis")}
    </details>
  );
}

/** The heat map owns the workload identity. A new plan immediately hides old results
 * and cancels further probes, even if only the live replica count changed. */
export const TrafficCheck = memo(function TrafficCheck({
  workload,
  tryIt,
}: {
  workload: Workload;
  /** Try it in the simulation, beside it; omitted where there is no Live. */
  tryIt?: TryOptions;
}) {
  useLocale();
  const [request, setRequest] = useState<{ workload: Workload; result?: Result } | null>(null);
  if (request && request.workload !== workload) setRequest(null);
  const result = request?.result;
  const checking = request && !result ? request : null;
  useEffect(() => {
    if (!checking) return;
    const scan = trafficHeadroom(...checking.workload);
    function advance() {
      const started = performance.now();
      const { value } = scan.next();
      if (!value) return;
      if (value.kind === "checking") {
        // Give playback a frame to catch up after an expensive step.
        frame = requestAnimationFrame(
          performance.now() - started > 8
            ? () => {
                frame = requestAnimationFrame(advance);
              }
            : advance,
        );
      } else
        setRequest((current) =>
          current && current === checking ? { workload: current.workload, result: value } : current,
        );
    }
    let frame = requestAnimationFrame(advance);
    return () => {
      cancelAnimationFrame(frame);
      scan.return();
    };
  }, [checking]);

  const trying = useTryTraffic(
    workload,
    result?.kind === "exceeded" ? result.traffic : result?.kind === "not-exceeded" ? null : undefined,
    tryIt,
  );

  const lines = result ? findings(result, workload) : [];
  return (
    <div className="cap-traffic-check">
      <div className="cap-presets">
        <button
          type="button"
          className="cap-preset"
          data-testid="capacity-check-traffic"
          onClick={() => setRequest(request ? null : { workload })}
        >
          {checking
            ? t("capacityPanel.checkCancel")
            : result
              ? t("capacityPanel.checkClear")
              : t("capacityPanel.check")}
        </button>
        {trying?.button}
      </div>
      {trying?.hint}
      <div role="status" aria-atomic="true" data-testid="capacity-traffic-result">
        {result && (
          <>
            <strong>{outcome(result, workload)}</strong>
            {result.kind === "exceeded" && result.caveats.length > 0 && <div>{t("capacityPanel.checkPartial")}</div>}
            {lines.slice(0, 3).map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </>
        )}
      </div>
      {lines.length > 3 && (
        <details>
          <summary data-testid="capacity-traffic-more">
            {t("capacityPanel.checkMore", { count: lines.length - 3 })}
          </summary>
          {lines.slice(3).map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </details>
      )}
      {result && <div>{t("capacityPanel.checkBasis")}</div>}
      <GrowthProjection
        checking={!!checking}
        start={resolveMultiplier(workload[1].multipliers?.traffic)}
        result={result}
      />
      {trying?.result}
    </div>
  );
});
