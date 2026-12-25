import type { ComputeResources, HpaController, ScalingMetric } from "../model/autoscaling";
import { replicaRange } from "../model/resourceRuntime";
import { metricValue, type Fleet, type ScalingDecision } from "./autoscaling";

// The HPA's recommendation, also what KEDA and the cloud adapters end in. Part of the scaling runtime
// (./scalingRuntime.ts): the fleet it decides for (./autoscaling.ts) plays without it.

/** Pure recommendation pipeline, shared by playback and numerical explanation tests. */
export function evaluateHpa(
  f: Fleet,
  c: HpaController,
  r: ComputeResources,
  now: number,
  multiplier = 1,
  scale = 1,
  external:
    | { source: ScalingDecision["source"]; raw: number; missing: boolean; metric?: number; target?: number }
    | undefined = undefined,
  /** Cloud Run's pipeline may idle at zero; HPA and KEDA's generated HPA keep at least one. */
  rangeOverride?: { min: number; max: number },
): ScalingDecision {
  const range = rangeOverride ?? replicaRange(c, multiplier);
  let raw = external?.raw ?? 0,
    missing = external?.missing ?? false,
    metric: number | undefined = external?.metric,
    target: number | undefined = external?.target;
  let binding: ScalingMetric | undefined;
  for (const m of c.settings.metrics) {
    const value = metricValue(f, r, m, now, scale);
    const t = m.target.kind === "utilization" ? m.target.percentOfRequest : m.target.value;
    if (value === undefined) {
      missing = true;
      continue;
    }
    const ratio = value / t;
    const wanted = Math.abs(ratio - 1) <= c.settings.tolerance ? f.desired : Math.ceil(f.ready * ratio);
    // Starting pods are missing samples, conservatively zero for growth and target for shrink.
    const recommendation = wanted < f.desired ? Math.min(f.desired, wanted + f.starting) : wanted;
    if (recommendation >= raw) {
      raw = recommendation;
      metric = value;
      target = t;
      binding = m;
    }
  }
  let reason: ScalingDecision["reason"] = raw === f.desired ? "tolerance" : "target";
  if (
    (missing ||
      f.starting > 0 ||
      now - f.lastReadyAt < Math.max(...c.settings.metrics.map((m) => m.windowMs + m.metricDelayMs))) &&
    raw < f.desired
  ) {
    raw = f.desired;
    reason = "missing";
  }
  raw = Math.max(range.min, raw);
  f.recommendations.push({ at: now, count: raw });
  const historyMs = Math.max(c.settings.up.stabilizationMs, c.settings.down.stabilizationMs);
  f.recommendations = f.recommendations.filter((h) => h.at >= now - historyMs);
  let desired = raw;
  const up = desired > f.desired;
  const behaviour = up ? c.settings.up : c.settings.down;
  const history = f.recommendations.filter((h) => h.at >= now - behaviour.stabilizationMs).map((h) => h.count);
  const stable = up ? Math.max(f.desired, Math.min(...history)) : Math.min(f.desired, Math.max(...history));
  if (stable !== desired) {
    desired = stable;
    reason = "stabilization";
  }
  const period = Math.max(...c.settings.up.policies.concat(c.settings.down.policies).map((p) => p.periodMs));
  f.changes = f.changes.filter((h) => h.at > now - period);
  if (behaviour.selectPolicy === "Disabled") {
    desired = f.desired;
    reason = "policy";
  } else if (desired !== f.desired) {
    const bounds = behaviour.policies.map((p) => {
      const changes = f.changes.filter((h) => h.at > now - p.periodMs);
      const base = f.desired - changes.reduce((sum, h) => sum + h.delta, 0);
      const count = p.type === "Pods" ? p.value : Math.ceil((base * p.value) / 100);
      return up ? base + count : Math.max(0, base - count);
    });
    const bound =
      behaviour.selectPolicy === "Max"
        ? up
          ? Math.max(...bounds)
          : Math.min(...bounds)
        : up
          ? Math.min(...bounds)
          : Math.max(...bounds);
    const limited = up ? Math.max(f.desired, Math.min(desired, bound)) : Math.min(f.desired, Math.max(desired, bound));
    if (limited !== desired) reason = "policy";
    desired = limited;
  }
  if (raw > range.max) reason = "max";
  desired = Math.max(range.min, Math.min(range.max, desired));
  f.nextSync = now + c.settings.syncMs;
  return (f.decision = {
    at: now,
    source: binding?.source.kind ?? external?.source ?? "resource",
    raw,
    desired,
    reason,
    metric,
    target,
    resource: binding?.source.kind === "resource" ? binding.source.resource : undefined,
    ...(binding?.source.kind === "pods"
      ? {
          metricKind:
            binding.target.kind === "averageValue" ? ("busyThreadsPerPod" as const) : ("busyThreads" as const),
        }
      : {}),
    targetKind: binding?.target.kind,
    windowMs: binding?.windowMs,
    metricDelayMs: binding?.metricDelayMs,
    nextAt: f.nextSync,
  });
}

/** Only successfully reconciled proposals consume the controller's scaling policy budget. */
export function commitScalingChange(f: Fleet, previous: number, now: number): void {
  if (f.desired !== previous) f.changes.push({ at: now, delta: f.desired - previous });
}
