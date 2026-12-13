import { memo, useEffect, useState } from "react";
import { resolveMultiplier } from "../sim/units";
import { trafficHeadroom, type TrafficCaveat, type TrafficProbe } from "./trafficHeadroom";

export type Workload = Readonly<Parameters<typeof trafficHeadroom>>;
type Result = Exclude<TrafficProbe, { kind: "checking" }>;

const reasons: Record<TrafficCaveat["reason"], string> = {
  budget: "This plan needs more work than the interactive check allows.",
  nonconvergent: "The workload estimate did not settle.",
  "no-demand": "Add incoming traffic to check limits.",
  "no-limit": "No overload found. No finite service capacity to compare.",
  "unknown-capacity": "Unknown capacity",
  outage: "Down or paused",
  "no-reader": "No consumer",
  "zero-capacity": "No capacity",
  admission: "No usable admission capacity",
  "route-rejected": "Requests rejected by routing",
};

function outcome(result: Result, workload: Workload) {
  const start = resolveMultiplier(workload[1].multipliers?.traffic);
  const at = result.traffic + "×";
  const current = result.traffic === start;
  if (result.kind === "not-exceeded")
    return current
      ? "No modeled overload at " + at
      : "No modeled overload at tested settings from " + start + "× through " + at;
  if (result.kind === "unavailable") {
    if (result.caveats.some((c) => c.reason === "admission" || c.reason === "zero-capacity"))
      return "Unable to serve traffic at " + at;
    return "Inconclusive at " + at;
  }
  return (current ? "Already over a limit at " : "First tested overload at ") + at;
}

function findings(result: Result, workload: Workload) {
  const lines = [];
  if (result.kind === "exceeded") {
    for (const n of result.limits) {
      const name = n.label || n.nodeId;
      if (n.utilization !== undefined)
        lines.push(
          <>
            <bdi>{name}</bdi> exceeds capacity
          </>,
        );
      for (const route of n.routes)
        lines.push(
          <>
            <bdi>{name}</bdi> throttles <bdi>{route.routeId || "unaddressed traffic"}</bdi>
          </>,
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
          {reasons[c.reason]}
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
      <summary data-testid="capacity-growth">Project traffic growth</summary>
      <label className="cap-rate">
        Monthly growth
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
        {!valid ? (
          "Enter at least 0.01%."
        ) : months ? (
          <>
            Traffic grows from {start}× to at least {target}× in {months} {months === 1 ? "month" : "months"}.
          </>
        ) : result ? (
          "This result can’t be projected."
        ) : checking ? (
          "Checking traffic limits…"
        ) : (
          "Check traffic limits again to update the projection."
        )}
      </div>
      Assumes a fixed monthly growth rate and traffic mix. Overload may occur between tested settings.
    </details>
  );
}

/** The heat map owns the workload identity. A new plan immediately hides old results
 * and cancels further probes, even if only the live replica count changed. */
export const TrafficCheck = memo(function TrafficCheck({ workload }: { workload: Workload }) {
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
        {checking ? "Cancel check" : result ? "Clear result" : "Check traffic limits"}
      </button>
      <div role="status" aria-atomic="true" data-testid="capacity-traffic-result">
        {result && (
          <>
            <strong>{outcome(result, workload)}</strong>
            {result.kind === "exceeded" && result.caveats.length > 0 && <div>Some limits could not be assessed.</div>}
            {lines.slice(0, 3).map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </>
        )}
      </div>
      {lines.length > 3 && (
        <details>
          <summary data-testid="capacity-traffic-more">{lines.length - 3} more</summary>
          {lines.slice(3).map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </details>
      )}
      {result && (
        <div>
          Uses peak rates and current replicas. Tests the current setting and higher slider stops. Excludes future
          events, bursts and scaling changes.
        </div>
      )}
      <GrowthProjection
        checking={!!checking}
        start={resolveMultiplier(workload[1].multipliers?.traffic)}
        result={result}
      />
    </div>
  );
});
