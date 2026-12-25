import { msg, t } from "../i18n";
import type { Expectation, MetricField, TrafficShape } from "../model/types";
import { formatSeconds } from "./format";

// What a saved simulation sends and expects, in words: its editor and the review report.

export const FIELDS: { value: MetricField; label: () => string }[] = [
  { value: "hitRatio", label: msg("cache.hitMetric") },
  { value: "originOffload", label: msg("cache.offloadMetric") },
  { value: "originFetches", label: msg("cache.fetchMetric") },
  { value: "itemFetches", label: msg("cache.itemMetric") },
  { value: "p95", label: msg("cache.p95Metric") },
  { value: "p50", label: msg("latency.p50Metric") },
  { value: "processed", label: msg("simPanel.processed") },
  { value: "backlog", label: msg("simPanel.backlog") },
  { value: "lag", label: msg("simPanel.lag") },
  { value: "inFlight", label: msg("simPanel.inFlight") },
  { value: "failed", label: msg("simPanel.failed") },
  { value: "retried", label: msg("resilience.retriedMetric") },
  { value: "amplification", label: msg("resilience.amplificationMetric") },
  { value: "goodput", label: msg("resilience.goodputMetric") },
  { value: "degraded", label: msg("fallback.metric") },
  { value: "shortCircuited", label: msg("resilienceChecks.shortCircuitedMetric") },
  { value: "shed", label: msg("resilienceChecks.shedMetric") },
  { value: "timedOut", label: msg("threads.timedOutMetric") },
  { value: "deadLettered", label: msg("simPanel.deadLettered") },
  { value: "threadsBusy", label: msg("threads.busyMetric") },
  { value: "threadsWaiting", label: msg("threads.waitingMetric") },
  { value: "dropped", label: msg("simPanel.dropped") },
  { value: "blocked", label: msg("simPanel.blocked") },
  { value: "rejected", label: msg("admission.rejectedMetric") },
  { value: "throughput", label: msg("simPanel.throughput") },
];
export const WHENS: { value: NonNullable<Expectation["when"]>; label: () => string }[] = [
  { value: "end", label: msg("simPanel.atEnd") },
  { value: "always", label: msg("simPanel.always") },
  { value: "eventually", label: msg("simPanel.eventually") },
  { value: "at", label: msg("simPanel.atTime") },
];

const perSecond = (rate: number) => t("cache.perSecond", { rate });

/** One line describing a shape, e.g. "20/s for 5 s, from 0 s". `time`: how the times are written. */
export function shapeSummary(s: TrafficShape, time = formatSeconds): string {
  switch (s.kind) {
    case "burst":
      return t("simPanel.burstSummary", { count: s.count, time: time(s.spreadMs ?? 0) });
    case "constant":
      return t("simPanel.constantSummary", {
        rate: perSecond(s.ratePerSec),
        time: time(s.durationMs),
        start: time(s.fromMs ?? 0),
      });
    case "ramp":
      return t("simPanel.rampSummary", {
        rate: perSecond(s.startRate ?? 0),
        rates: s.stages.map((x) => perSecond(x.targetRate)).join(" → "),
      });
    case "spike":
      return t("simPanel.spikeSummary", {
        rate: perSecond(s.baseRate),
        peak: perSecond(s.peakRate),
        time: time(s.atMs),
      });
  }
}
