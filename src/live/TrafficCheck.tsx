import { memo, useEffect, useState, type ReactNode } from "react";
import { msg, t, useLocale } from "../i18n";
import { tRich } from "../i18n/rich";
import { resolveMultiplier } from "../sim/units";
import { trafficHeadroom, type TrafficCaveat, type TrafficProbe } from "./trafficHeadroom";

export type Workload = Readonly<Parameters<typeof trafficHeadroom>>;
type Result = Exclude<TrafficProbe, { kind: "checking" }>;

const reasons: Record<TrafficCaveat["reason"], () => string> = {
  budget: msg("capacityPanel.checkBudget"),
  nonconvergent: msg("capacityPanel.checkUnsettled"),
  "no-demand": msg("capacityPanel.checkNoDemand"),
  "no-limit": msg("capacityPanel.checkNoLimit"),
  "unknown-capacity": msg("capacityPanel.checkUnknown"),
  outage: msg("capacityPanel.checkOutage"),
  "no-reader": msg("capacityPanel.checkNoConsumer"),
  "zero-capacity": msg("capacityPanel.checkZero"),
  admission: msg("capacityPanel.checkAdmission"),
  "route-rejected": msg("capacityPanel.checkRouting"),
};

function outcome(result: Result, workload: Workload) {
  const start = resolveMultiplier(workload[1].multipliers?.traffic);
  const traffic = result.traffic + "×";
  const current = result.traffic === start;
  if (result.kind === "not-exceeded")
    return current
      ? t("capacityPanel.checkFine", { traffic })
      : t("capacityPanel.checkFineRange", { start: start + "×", traffic });
  if (result.kind === "unavailable") {
    if (result.caveats.some((c) => c.reason === "admission" || c.reason === "zero-capacity"))
      return t("capacityPanel.checkUnable", { traffic });
    return t("capacityPanel.checkInconclusive", { traffic });
  }
  return current ? t("capacityPanel.checkAlready", { traffic }) : t("capacityPanel.checkFirst", { traffic });
}

const bdi = (chunks: ReactNode) => <bdi>{chunks}</bdi>;

function findings(result: Result, workload: Workload) {
  const lines = [];
  if (result.kind === "exceeded") {
    for (const n of result.limits) {
      const name = n.label || n.nodeId;
      if (n.utilization !== undefined) lines.push(tRich("capacityPanel.checkExceeds", { name, bdi }));
      for (const route of n.routes)
        lines.push(
          tRich("capacityPanel.checkThrottles", {
            name,
            route: route.routeId || t("capacityPanel.checkUnaddressed"),
            bdi,
          }),
        );
    }
  }
  if (result.kind !== "not-exceeded") {
    const labels = new Map(workload[0].nodes.map((n) => [n.id, n.label]));
    for (const c of result.caveats) {
      const name = "nodeId" in c ? labels.get(c.nodeId) || c.nodeId : "";
      lines.push(
        <>
          {name && (
            <>
              <bdi>{name}</bdi> ·{" "}
            </>
          )}
          {reasons[c.reason]()}
        </>,
      );
    }
  }
  return lines;
}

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
export const TrafficCheck = memo(function TrafficCheck({ workload }: { workload: Workload }) {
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

  const lines = result ? findings(result, workload) : [];
  return (
    <div className="cap-traffic-check">
      <button
        type="button"
        className="cap-preset"
        data-testid="capacity-check-traffic"
        onClick={() => setRequest(request ? null : { workload })}
      >
        {checking ? t("capacityPanel.checkCancel") : result ? t("capacityPanel.checkClear") : t("capacityPanel.check")}
      </button>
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
    </div>
  );
});
