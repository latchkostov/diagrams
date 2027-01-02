import { t } from "../i18n";
import { formatNumber, formatPercent } from "../i18n/format";
import { formatList } from "../i18n/list";
import { isolate } from "../live/bidi";
import { cacheEnabled } from "../model/caching";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { resolveNodeProps } from "../sim/defaults";
import type { EdgeSimProps, NodeSimProps } from "../sim/types";
import { stencilRole } from "../stencils/roles";
import { theirs } from "./clean";
import { time } from "./time";

// The settings the simulation uses, as the report lists them, with the names Properties has for them. One nobody typed
// is marked: in a review, "4 at a time, because that's the app's default" is a question to ask.

interface Setting {
  name: string;
  value: string;
  /** Nobody typed it: the setting's key. */
  assumed?: string;
}

const words = ({ name, value, assumed }: Setting) =>
  assumed ? assumedSetting(name, value) : t("report.setting", { name, value: isolate(value) });
export const assumedSetting = (name: string, value: string) =>
  t("report.settingDefault", { name, value: isolate(value) });

/** A component's settings that matter for what it does under traffic, and which of them nobody typed. */
export function nodeSettings(d: DiagramFile, node: DiagramNode): { text: string; assumed: string[] } {
  const own = (node.props ?? {}) as NodeSimProps;
  const role = stencilRole(node.stencil);
  const used = resolveNodeProps(d, node);
  const out: Setting[] = [];
  const add = (key: keyof NodeSimProps, name: string, value: string) =>
    out.push({ name, value, ...(own[key] === undefined ? { assumed: key } : {}) });
  const typed = (key: keyof NodeSimProps) => own[key] !== undefined;
  const count = (n: number) => formatNumber(n);

  if (role === "source")
    add(own.trafficMix ? "trafficMix" : "ratePerSec", t("inspector.rate"), perSecond(used.ratePerSec));
  if (role === "processor") {
    const scaling = used.autoscaling?.mode === "on" ? used.autoscaling.controller : undefined;
    if (scaling)
      out.push({
        name: t("report.autoscaling"),
        value: t("report.instances", { min: scaling.minReplicas, max: scaling.maxReplicas }),
      });
    // A managed function's instances are the platform's business: only what someone typed is worth a line.
    else if (!used.admission || typed("replicas")) add("replicas", t("inspector.replicas"), count(used.replicas));
    if (Number.isFinite(used.concurrency) && (!used.admission || typed("concurrency")))
      add("concurrency", t("inspector.concurrency"), count(used.concurrency));
  }
  if ((role === "processor" || typed("latencyMs")) && used.latencyMs > 0 && role !== "source")
    add("latencyMs", t("inspector.latency"), time(used.latencyMs));
  if (role === "store" && Number.isFinite(used.concurrency))
    add("querySlots", t("inspector.queryLimit"), count(used.concurrency));
  if (used.idempotent) add("idempotent", t("inspector.idempotent"), t("resilience.yes"));
  if (used.failureRate > 0) add("failureRate", t("inspector.failureRate"), formatPercent(used.failureRate, 1));
  if (role === "stream" || (role === "topic" && typed("partitions")))
    add("partitions", t("inspector.partitions"), count(used.partitions));
  if (used.hotKeyShare) add("hotKeyShare", t("inspector.hotKeyShare"), formatPercent(used.hotKeyShare, 1));
  if ((role === "queue" || role === "topic" || role === "stream") && typed("maxDeliveryCount"))
    add("maxDeliveryCount", t("inspector.maxDeliveries"), count(used.maxDeliveryCount));
  if (used.device?.gbps) {
    add("gbps", t("inspector.throughput"), t("report.gbps", { value: formatNumber(used.device.gbps) }));
    if (used.replicas > 1) add("replicas", t("inspector.units"), count(used.replicas));
  }
  const api = used.admission?.api ?? own.api;
  for (const quota of api?.quotas ?? [])
    if (quota.unit === "requests" && quota.windowMs > 0)
      out.push({
        name: t("inspector.rateLimit"),
        value: perSecond((quota.amount / quota.windowMs) * 1000),
        ...(own.api?.quotas ? {} : { assumed: "quotas" }),
      });
  if (used.queue?.limit !== undefined) add("queue", t("resilience.queueLimit"), count(used.queue.limit));
  if (cacheEnabled(d.planning, node.stencil, role, own.cache)) {
    const ttl = own.cache.rules?.length ? undefined : own.cache.default?.ttlMs;
    out.push({
      name: t("report.cache"),
      value: ttl ? time(ttl) : t("planning.routeCount", { count: own.cache.rules?.length ?? 1 }),
    });
  }
  return { text: out.map(words).join(" · "), assumed: out.flatMap((s) => s.assumed ?? []) };
}

const perSecond = (rate: number) =>
  t("cache.perSecond", { rate: formatNumber(rate, { maximumFractionDigits: rate < 10 ? 2 : 0 }) });

/** What someone set on a connection beyond its name. */
export function edgeSettings(edge: DiagramEdge): string {
  const own = (edge.props ?? {}) as EdgeSimProps;
  const caller = own.caller;
  const out = [
    own.deny && t("hover.blocked"),
    own.dlq && t("inspector.deadLetterPath"),
    typeof own.group === "string" && t("report.setting", { name: t("broker.group"), value: theirs(own.group) }),
    typeof own.share === "number" &&
      own.share < 1 &&
      t("report.setting", { name: t("inspector.shareOfMessages"), value: isolate(formatPercent(own.share)) }),
    Array.isArray(own.filter) &&
      own.filter.length > 0 &&
      t("report.onlyTypes", { types: formatList(own.filter.map(theirs)) }),
    caller?.deadlineMs && t("report.setting", { name: t("threads.timeout"), value: isolate(time(caller.deadlineMs)) }),
    caller?.retry && t("resilience.attempts", { count: caller.retry.maxAttempts }),
    caller?.breaker && t("resilience.breaker"),
    caller?.fallback && t("fallback.title"),
    caller?.poolConnections &&
      t("report.setting", { name: t("threads.pool"), value: formatNumber(caller.poolConnections) }),
  ];
  return out.filter(Boolean).join(" · ");
}
