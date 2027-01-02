import { t } from "../i18n";
import { colorLabel, shapeLabel, toneLabel, relationLabel } from "../i18n/chrome";
import { formatList, formatNumber } from "../i18n/format";
import { stencilLabel } from "../i18n/stencils";
import { settingsWords } from "../i18n/settingsWords";
import { sideLabel } from "../canvas/inspector/sideLabel";
import { SIM_FIELDS, showSim } from "../canvas/inspector/simFields";
import { textSizeLabel } from "../canvas/annotations";
import { costRule, type DriverId } from "../cost/rules";
import { driverName, formatDay, priceText } from "../cost/format";
import { admissionFieldLabel } from "../planning/admissionFieldBindings";
import { lookText } from "../planning/routeLook";
import { popularityLabel } from "../planning/cacheWords";
import { sanitizeSettings } from "../model/relations";
import { matchText, routeName } from "../model/routeText";
import type { RequestRoute, RouteMatch } from "../model/requestRouting";
import { getStencil } from "../stencils/registry";
import type { DiagramFile } from "../model/types";
import { isolate } from "../live/bidi";
import { fromTo } from "./fromTo";
import { own, str } from "./own";

// What every setting in a file is called, and how its value reads: the inspector's own labels and units, by path.
// `[]` stands for an item of a list and `*` for a key of a record. settingWords.test.ts walks the settings' schemas
// and fails when one has no words here. Anything a file holds that isn't here is listed as "Other data".

/** Finds the names behind ids, in the version a value comes from. */
export interface Names {
  diagram: DiagramFile;
  node(id: string): string;
  /** Whatever has this id: a component, a connection or a boundary. */
  any(id: string): string;
  /** A consumer group: as someone named it, or what it was named after when nobody did. */
  consumers(group: string): string;
  edge(id: string): string;
  group(id: string): string;
  route(id: string): string;
  endpoint(id: string): string;
}

export interface At {
  names: Names;
  /** The setting's own path, with real keys and list positions. */
  keys: readonly string[];
  /** The object the setting is in. */
  parent: Record<string, unknown>;
  /** The whole object the path starts from. */
  root: Record<string, unknown>;
}

export interface Words {
  /** The setting's name, or a heading for the settings inside it. */
  label: (at: At) => string;
  /** How the value reads. With it, the value is one setting, whatever it's made of. */
  value?: (value: unknown, at: At) => string;
  /** An object that is itself a setting: Off when it's missing, On when it's there. */
  switch?: true;
  /** Items of a list are the same item when this is the same; without it, when they're alike. */
  id?: string;
  /** What an item is called, by its place in the list (from 1). */
  item?: (item: Record<string, unknown>, position: number, at: At) => string;
  /** The item's settings that its name already gives in full: an item that came or went doesn't repeat them. */
  says?: (item: Record<string, unknown>) => readonly string[];
  /** The order of the items matters (the first match wins): what each is called when only their order is told. */
  ordered?: (item: Record<string, unknown>) => string;
  /** Where or how something is drawn: a move, not a change. */
  layout?: true;
}

const exact: Intl.NumberFormatOptions = { maximumFractionDigits: 12 };
const number = (v: unknown) => (typeof v === "number" ? formatNumber(v, exact) : plain(v));
const unit = (name: string) => (v: unknown) =>
  typeof v === "number" ? formatNumber(v, { ...exact, style: "unit", unit: name, unitDisplay: "short" }) : plain(v);
const ms = unit("millisecond");
/** Kept in ms, typed in seconds. */
const seconds = (v: unknown) => (typeof v === "number" ? unit("second")(v / 1000) : plain(v));
const percent = (v: unknown) =>
  typeof v === "number" ? formatNumber(v / 100, { ...exact, style: "percent" }) : plain(v);
const share = (v: unknown) => (typeof v === "number" ? percent(Number((v * 100).toPrecision(12))) : plain(v));
const rate = (v: unknown) => (typeof v === "number" ? t("cache.perSecond", { rate: number(v) }) : plain(v));
/** A number in a unit nobody translates: "10 Gbps". */
const suffix = (name: string) => (v: unknown) => `${number(v)} ${name}`;
const onOff = (v: unknown) => (v ? t("resilience.on") : t("resilience.off"));
const yesNo = (v: unknown) => (v ? t("resilience.yes") : t("resilience.no"));

const LONGEST = 120;
const oneLine = (v: unknown) => (typeof v === "string" ? v : (JSON.stringify(v) ?? "")).replace(/\s*\n\s*/g, " ⏎ ");
/** A value nobody gave words to, as the file has it, cut short. */
export function plain(v: unknown): string {
  const line = oneLine(v);
  return line.length > LONGEST ? `${line.slice(0, LONGEST)}…` : line;
}
/** Two different values that read the same in words, or once cut short: as the file has them, where they differ. */
export function apart(before: unknown, after: unknown): [string, string] {
  const short: [string, string] = [plain(before), plain(after)];
  if (short[0] !== short[1]) return short;
  let texts = [oneLine(before), oneLine(after)];
  // Only the white space around a line break differs.
  if (texts[0] === texts[1]) texts = [JSON.stringify(before), JSON.stringify(after)];
  const [a, b] = texts;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  const from = Math.max(0, at - 20);
  const cut = (s: string) =>
    `${from ? "…" : ""}${s.slice(from, from + LONGEST)}${s.length > from + LONGEST ? "…" : ""}`;
  return [cut(a), cut(b)];
}
const oneOf = (names: Record<string, () => string>) => (v: unknown) => own(names, v)?.() ?? plain(v);
const list = (one: (v: unknown) => string) => (v: unknown) =>
  Array.isArray(v) ? (v.length ? formatList(v.map(one)) : t("inspector.none")) : plain(v);
const text = (label: () => string, layout?: true): Words => ({ label, value: plain, ...(layout ? { layout } : {}) });
const of = (label: Words["label"], value: Words["value"] = number): Words => ({ label, value });
const heading = (label: Words["label"]): Words => ({ label });

const colour = (v: unknown) => own(colorLabel, v) ?? plain(v);
const match = (v: unknown) => matchText(v as RouteMatch);
const unitName = oneOf({
  requests: () => t("cost.requests"),
  tokens: () => t("compare.tokens"),
  inputTokens: () => t("cost.inputTokens"),
  outputTokens: () => t("cost.outputTokens"),
  costPoints: () => t("compare.costPoints"),
  bytes: () => t("compare.bytes"),
});

// ---------------------------------------------------------------- shapes used in several places

const under = (at: string, words: Record<string, Words>): Record<string, Words> =>
  Object.fromEntries(Object.entries(words).map(([path, w]) => [path ? `${at}.${path}` : at, w]));

const isLocalRate = (quota: Record<string, unknown>) => /^local-rate(-\d+)?$/.test(str(quota.id));
const quotas = (at: string): Record<string, Words> => ({
  [at]: {
    label: () => t("inspector.rateLimit"),
    id: "id",
    item: (q, n) =>
      // The inspector's own "Requests/s" limit is saved as this quota.
      isLocalRate(q) ? t("inspector.rateLimit") : t("compare.quota", { number: n, unit: unitName(q.unit) }),
    says: (q) => (isLocalRate(q) ? [] : ["unit"]),
  },
  ...under(`${at}[]`, {
    unit: of(() => t("compare.quotaUnit"), unitName),
    amount: of(() => t("compare.quotaAmount")),
    windowMs: of(() => t("compare.quotaWindow"), ms),
    algorithm: text(() => t("compare.quotaMethod")),
    burst: of(() => t("compare.quotaBurst")),
    sharedGroup: text(() => t("compare.sharedWith")),
  }),
});
const api = (at: string): Record<string, Words> => ({
  ...quotas(`${at}.quotas`),
  ...under(at, {
    maxInFlight: of(() => admissionFieldLabel("concurrency")),
    sharedConcurrency: text(() => t("compare.sharedConcurrency")),
    latencyMs: of(() => t("inspector.latency"), ms),
    errorRate: of(() => t("inspector.failureRate"), share),
    costPerRequest: heading(() => t("compare.costPerRequest")),
    "costPerRequest.*": of(({ keys }) => unitName(keys.at(-1))),
  }),
});
const cachePolicy = (at: string): Record<string, Words> =>
  under(at, {
    ttlMs: of(() => t("cache.keepFor"), ms),
    noStore: of(() => t("cache.noStore"), yesNo),
    keys: of(() => t("cache.items")),
    popularity: of(
      () => t("cache.popularity"),
      oneOf({
        even: () => popularityLabel("even"),
        gentle: () => popularityLabel("gentle"),
        typical: () => popularityLabel("typical"),
        steep: () => popularityLabel("steep"),
      }),
    ),
    coalesce: of(() => t("cache.coalescingAction", { mode: "perItem" }), yesNo),
    staleWhileRevalidateMs: of(() => t("cache.staleWindow"), ms),
  });
const routeAction = (at: string): Record<string, Words> => ({
  [`${at}.targets`]: {
    label: () => t("routing.sendTo"),
    id: "edgeId",
    item: (target, _n, { names }) => names.edge(str(target.edgeId)),
  },
  [`${at}.targets[].weight`]: of(() => t("compare.weight")),
  ...quotas(`${at}.quotas`),
});
const ruleItem = (rule: Record<string, unknown>, n: number) =>
  rule.label
    ? t("routing.ruleNamed", { n, name: isolate(str(rule.label)) })
    : t("compare.ruleMatching", { number: n, match: isolate(match(rule.match)) });
const rules = (label: () => string): Words => ({
  label,
  id: "id",
  item: ruleItem,
  says: (rule) => [rule.label ? "label" : "match"],
  ordered: (rule) => (rule.label ? str(rule.label) : match(rule.match)),
});

const metricName = oneOf({
  cpu: () => t("autoscaling.cpuName"),
  memory: () => t("autoscaling.memory"),
  busyThreads: () => t("autoscaling.busyName"),
  albRequestCountPerTarget: () => t("autoscaling.albTarget"),
  albRequestCount: () => t("compare.albRequests"),
  httpQueue: () => t("compare.httpQueue"),
});
/** The operators as the clouds spell them, as signs. */
const operator = (v: unknown) =>
  /^GreaterThanOrEqual/.test(str(v)) ? "≥" : /^Greater/.test(str(v)) ? ">" : /OrEqual/.test(str(v)) ? "≤" : "<";
const count = (v: unknown) => ({
  unit: v === "ecs" ? "tasks" : v === "cloudRun" || v === "appService" ? "instances" : "other",
});
const adjustment = oneOf({
  ChangeInCapacity: () => t("compare.changeBy"),
  ChangeCount: () => t("compare.changeBy"),
  PercentChangeInCapacity: () => t("compare.changeByPercent"),
  PercentChangeCount: () => t("compare.changeByPercent"),
  ExactCapacity: () => t("compare.changeTo"),
  ExactCount: () => t("compare.changeTo"),
});
const nodeName = (v: unknown, { names }: At) => names.node(str(v));
/** A consumer group without a name of its own is called by what it leads to, or by its connection. */
const groupName = (v: unknown, { names }: At) => names.consumers(str(v));
const scaleDirection = (at: string, label: () => string, window: () => string) =>
  under(at, {
    "": heading(label),
    stabilizationMs: of(window, ms),
    selectPolicy: text(() => t("compare.selectPolicy")),
    policies: {
      label: () => t("compare.scalingPolicies"),
      value: (v) =>
        Array.isArray(v)
          ? formatList(
              v.map((p: { type: string; value: number; periodMs: number }) =>
                t("compare.scalingPolicy", {
                  amount: p.type === "Percent" ? percent(p.value) : number(p.value),
                  time: seconds(p.periodMs),
                }),
              ),
            )
          : plain(v),
    },
  });

// ---------------------------------------------------------------- the settings, by what they're on

const simField = (key: keyof typeof SIM_FIELDS, value: Words["value"] = number): Words =>
  of(() => SIM_FIELDS[key]!.label, value);

/** Settings of a component (`props`). */
export const NODE_SETTINGS: Record<string, Words> = {
  ratePerSec: simField("ratePerSec", rate),
  latencyMs: simField("latencyMs", ms),
  concurrency: simField("concurrency"),
  replicas: simField("replicas"),
  jitter: simField("jitter"),
  failureRate: simField("failureRate"),
  maxDeliveryCount: simField("maxDeliveryCount"),
  partitions: simField("partitions"),
  hotKeyShare: of(() => t("inspector.hotKeyShare"), share),
  messageType: text(() => t("inspector.messageType")),
  emits: {
    label: () => t("inspector.emits"),
    value: (v) =>
      Array.isArray(v)
        ? v.map((r: { receives: string; sends: string }) => fromTo(r.receives, r.sends)).join(", ")
        : showSim("map", v),
  },
  retry: of(
    () => t("compare.redeliverFrom"),
    oneOf({ requeue: () => t("compare.redeliverQueue"), inplace: () => t("compare.redeliverInPlace") }),
  ),
  retryBackoffMs: of(() => t("resilience.backoff"), ms),
  deadLetter: of(
    () => t("inspector.afterLastDelivery"),
    oneOf({
      route: () => t("inspector.deadLetterRoute"),
      "built-in": () => t("inspector.deadLetterBuiltIn"),
      redrive: () => t("inspector.deadLetterRedrive"),
      skip: () => t("inspector.deadLetterSkip"),
    }),
  ),
  redeliveryMs: of(() => t("inspector.redelivery"), ms),
  size: of(
    () => t("inspector.size"),
    oneOf({
      branch: () => t("inspector.branch"),
      campus: () => t("inspector.campus"),
      datacentre: () => t("inspector.dataCentre"),
    }),
  ),
  gbps: of(() => t("inspector.throughput"), suffix("Gbps")),
  messageKB: of(() => t("inspector.messageSize"), suffix("kB")),
  ha: of(
    () => t("inspector.highAvailability"),
    oneOf({
      standalone: () => t("inspector.standalone"),
      "active-standby": () => t("inspector.activeStandby"),
      "active-active": () => t("inspector.activeActive"),
    }),
  ),
  failoverMs: of(() => t("inspector.failover"), ms),
  healthChecks: of(() => t("inspector.healthChecks"), onOff),
  connections: of(() => t("compare.connections")),
  querySlots: of(() => t("compare.querySlots")),
  idempotent: of(() => t("inspector.idempotent"), yesNo),
  ingestUnits: of(() => t("cost.throughputUnits")),

  scaling: of(
    () => t("admission.scaling"),
    oneOf({ fixed: () => t("admission.fixed"), auto: () => t("admission.autoMode") }),
  ),
  maxConcurrency: of(() => admissionFieldLabel("allocation")),
  preset: text(() => t("admission.preset")),
  presetRevision: text(() => t("compare.presetVersion")),
  ...api("api"),
  endpoints: {
    label: () => t("compare.endpoints"),
    id: "id",
    item: (e) => t("compare.endpoint", { address: isolate(`${str(e.method)} ${str(e.path)}`) }),
    says: () => ["method", "path"],
  },
  "endpoints[].method": text(() => t("routing.method")),
  "endpoints[].path": text(() => t("routing.path")),
  ...api("endpoints[].behaviour"),

  "queue.limit": of(() => t("resilience.queueLimit")),
  "queue.whenFull": of(
    () => t("resilience.whenFull"),
    oneOf({ "reject-new": () => t("resilience.rejectNew"), "drop-oldest": () => t("resilience.dropOldest") }),
  ),
  "queue.order": of(
    () => t("resilience.serve"),
    oneOf({ fifo: () => t("resilience.oldestFirst"), lifo: () => t("resilience.newestFirst") }),
  ),
  "queue.maxWaitMs": of(() => t("resilience.maxWaitMs"), ms),

  trafficMix: heading(() => t("routing.mixHeading")),
  "trafficMix.mode": of(
    () => t("routing.mixMode"),
    oneOf({ shares: () => t("routing.shares"), rates: () => t("routing.rates") }),
  ),
  "trafficMix.entries": {
    label: () => t("routing.mixHeading"),
    id: "routeId",
    item: (e, _n, { names }) => names.route(str(e.routeId)),
  },
  "trafficMix.entries[].share": of(() => t("routing.shares"), share),
  "trafficMix.entries[].ratePerSec": of(() => t("routing.rates"), rate),
  routeTable: heading(() => t("routing.tableHeading")),
  "routeTable.rules": rules(() => t("routing.tableHeading")),
  "routeTable.rules[].label": text(() => t("routing.ruleName")),
  "routeTable.rules[].match": of(() => t("routing.match"), match),
  ...routeAction("routeTable.rules[]"),
  "routeTable.default": heading(() => t("routing.default")),
  ...routeAction("routeTable.default"),

  cache: heading(() => t("cache.heading")),
  "cache.rules": rules(() => t("cache.rules")),
  "cache.rules[].label": text(() => t("routing.ruleName")),
  "cache.rules[].match": of(
    () => t("routing.match"),
    (v) => {
      const types = (v as { types?: string[] }).types;
      return types?.length ? formatList(types, "or") : match(v);
    },
  ),
  ...cachePolicy("cache.rules[].policy"),
  "cache.default": heading(() => t("cache.everythingElse")),
  ...cachePolicy("cache.default"),

  ...under("costInputs", {
    memoryMB: of(() => t("cost.memory")),
    batch: of(() => t("cost.batch")),
    writePercent: of(() => t("cost.writeShare")),
    inputTokens: of(() => t("cost.inputPerCall")),
    outputTokens: of(() => t("cost.outputPerCall")),
    prices: heading(() => t("compare.ownPrices")),
    "prices.for": of(
      () => t("compare.pricesFor"),
      (v) => stencilLabel(getStencil(str(v))),
    ),
    "prices.currency": text(() => t("cost.currency")),
    "prices.asOf": of(
      () => t("cost.typedOn"),
      (v) => formatDay(str(v)),
    ),
    "prices.drivers.*": {
      label: (at) => driver(str(above(at, 2)?.for), at.keys.at(-1)!),
      value: (v, at) => price(v, above(at, 2)),
    },
  }),

  resources: heading(() => t("autoscaling.workload")),
  ...under("resources", {
    preset: text(() => t("admission.preset")),
    presetRevision: text(() => t("compare.presetVersion")),
    modelRevision: text(() => t("compare.modelVersion")),
    container: text(() => t("compare.container")),
    cpuMsPerMessage: of(() => t("autoscaling.cpuCost")),
    baselineMemoryMiB: of(() => t("autoscaling.baseline")),
    memoryMiBPerMessage: of(() => t("autoscaling.memoryCost")),
    cpuRequestMilli: of(() => t("autoscaling.cpuRequest")),
    cpuLimitMilli: of(() => t("autoscaling.cpuLimit")),
    availableCpuMilli: of(() => t("autoscaling.cpuAvailable")),
    memoryRequestMiB: of(() => t("autoscaling.memoryRequest")),
    memoryLimitMiB: of(() => t("autoscaling.memoryLimit")),
    "startup.delayMs": of(() => t("autoscaling.startup")),
    "startup.jitterFraction": of(() => t("compare.startupJitter"), share),
    terminationGraceMs: of(() => t("autoscaling.grace")),
    requestDefaults: of(() => t("compare.requestDefaults"), list(metricName)),
  }),
  resumeAutoscaling: of(() => t("compare.resumeAutoscaling"), yesNo),
  autoscaling: heading(() => t("admission.scaling")),
  ...under("autoscaling", {
    mode: of(
      () => t("admission.scaling"),
      oneOf({
        on: () => t("resilience.on"),
        off: () => t("resilience.off"),
        unsupported: () => t("compare.notSimulated"),
      }),
    ),
    modelRevision: text(() => t("compare.modelVersion")),
    preset: text(() => t("admission.preset")),
    presetRevision: text(() => t("compare.presetVersion")),
    provider: text(() => t("compare.scaledBy")),
    reason: text(() => t("compare.notSimulatedWhy")),
    controllers: { label: () => t("compare.scaledBy"), item: (c) => str(c.kind), says: () => ["kind"] },
    "controllers[].kind": text(() => t("compare.scaledBy")),
    "controllers[].minReplicas": of(() => t("autoscaling.min")),
    "controllers[].maxReplicas": of(() => t("autoscaling.max")),
    controllersOmitted: of(() => t("compare.moreControllers")),
  }),
  ...under("autoscaling.controller", {
    kind: of(
      () => t("compare.scaledBy"),
      // Product names.
      (v) =>
        own(
          {
            hpa: "Kubernetes HPA",
            keda: "KEDA",
            ecs: "Amazon ECS",
            aca: "Azure Container Apps",
            appService: "Azure App Service",
            cloudRun: "Cloud Run",
          },
          v,
        ) ?? plain(v),
    ),
    minReplicas: of(({ parent }) => t("autoscaling.minCount", count(parent.kind))),
    maxReplicas: of(({ parent }) => t("autoscaling.maxCount", count(parent.kind))),
    initialReplicas: of(({ parent }) => t("autoscaling.initialCount", count(parent.kind))),
    pollingMs: of(() => t("autoscaling.polling")),
    cooldownMs: of(() => t("autoscaling.cooldown")),
    initialCooldownMs: of(() => t("autoscaling.initialCooldown")),
    idleReplicas: of(() => t("compare.idleReplicas")),
    metricPeriodMs: of(() => t("autoscaling.metricPeriod")),
    evaluationMs: of(() => t("autoscaling.evaluation")),
    "alarm.outPeriods": of(() => t("autoscaling.alarmOut")),
    "alarm.inPeriods": of(() => t("autoscaling.alarmIn")),
    "alarm.inMargin": of(() => t("compare.alarmMargin"), share),
    "http.concurrentRequests": of(() => t("autoscaling.httpTarget")),
    targetConcurrencyPct: of(() => t("autoscaling.concurrencyTarget")),
    targetCpuPct: of(() => t("autoscaling.instanceCpuTarget")),
    cpuWindowMs: of(() => t("autoscaling.window")),
    concurrencyWindowsMs: of(() => t("compare.concurrencyWindows"), list(ms)),
    scaleInDelayMs: of(() => t("autoscaling.scaleInDelay")),
    "settings.syncMs": of(() => t("autoscaling.sync")),
    "settings.tolerance": of(() => t("autoscaling.tolerance")),
    "settings.initialReadinessDelayMs": of(() => t("compare.readinessDelay"), ms),
    "settings.cpuInitializationPeriodMs": of(() => t("compare.cpuInitialization"), ms),
    "settings.metrics": {
      label: () => t("autoscaling.metric"),
      item: ({ source }) => {
        const s = (source ?? {}) as { resource?: string; metric?: string };
        return metricName(s.resource ?? s.metric);
      },
      says: () => ["source.resource", "source.metric"],
    },
    "settings.metrics[].source.kind": text(() => t("compare.metricSource")),
    "settings.metrics[].source.resource": of(() => t("autoscaling.metric"), metricName),
    "settings.metrics[].source.metric": of(() => t("autoscaling.metric"), metricName),
    "settings.metrics[].source.container": text(() => t("compare.container")),
    "settings.metrics[].target.kind": of(
      () => t("autoscaling.busyUnit"),
      oneOf({ utilization: () => t("compare.utilization"), averageValue: () => t("autoscaling.perPod") }),
    ),
    "settings.metrics[].target.percentOfRequest": of(() => t("compare.targetPercent")),
    "settings.metrics[].target.value": of(() => t("compare.targetPerPod")),
    "settings.metrics[].windowMs": of(() => t("autoscaling.window")),
    "settings.metrics[].metricDelayMs": of(() => t("compare.metricDelay"), ms),
    triggers: {
      label: () => t("autoscaling.source"),
      item: ({ source }, _n, { names }) => names.node(str((source as { node?: string } | undefined)?.node ?? "")),
      says: () => ["source.node"],
    },
    "triggers[].type": text(() => t("compare.triggerType")),
    "triggers[].source.node": { label: () => t("autoscaling.source"), value: nodeName },
    "triggers[].source.group": { label: () => t("broker.group"), value: groupName },
    "triggers[].target": of(() => t("autoscaling.brokerTarget")),
    "triggers[].activation": of(() => t("autoscaling.activation")),
    "triggers[].useCachedMetrics": of(() => t("compare.cachedMetrics"), yesNo),
    "triggers[].allowIdleConsumers": of(() => t("compare.idleConsumers"), yesNo),
    "triggers[].scaleOnInFlight": of(() => t("compare.countInFlight"), yesNo),
    "triggers[].scaleOnDelayed": of(() => t("compare.countDelayed"), yesNo),
    "triggers[].protocol": text(() => t("compare.protocol")),
    "triggers[].excludeUnacknowledged": of(() => t("compare.leaveOutUnacknowledged"), yesNo),
    fallback: { label: () => t("compare.scalingFallback"), switch: true },
    "fallback.failureThreshold": of(() => t("compare.failuresBefore")),
    "fallback.replicas": of(() => t("inspector.replicas")),
    "fallback.behavior": text(() => t("compare.fallbackBehaviour")),
    targetTracking: {
      label: () => t("compare.targetTracking"),
      item: ({ metric }) => metricName(metric),
      says: () => ["metric"],
    },
    "targetTracking[].metric": of(() => t("autoscaling.metric"), metricName),
    "targetTracking[].target": of(({ parent }) =>
      parent.metric === "cpu"
        ? t("autoscaling.taskCpuTarget")
        : parent.metric === "memory"
          ? t("autoscaling.taskMemoryTarget")
          : t("autoscaling.albTarget"),
    ),
    "targetTracking[].source.node": { label: () => t("autoscaling.loadBalancer"), value: nodeName },
    "targetTracking[].scaleOutCooldownMs": of(() => t("autoscaling.scaleOutCooldown")),
    "targetTracking[].scaleInCooldownMs": of(() => t("autoscaling.scaleInCooldown")),
    "targetTracking[].disableScaleIn": of(() => t("compare.neverScaleIn"), yesNo),
    stepScaling: {
      label: () => t("compare.stepScaling"),
      item: ({ metric }) => metricName(metric),
      says: () => ["metric"],
    },
    "stepScaling[].metric": of(() => t("autoscaling.metric"), metricName),
    "stepScaling[].source.node": { label: () => t("autoscaling.loadBalancer"), value: nodeName },
    "stepScaling[].operator": of(() => t("compare.comparison"), operator),
    "stepScaling[].threshold": of(({ parent }) =>
      parent.metric === "cpu" ? t("autoscaling.stepCpuAbove") : t("autoscaling.scaleOutThreshold"),
    ),
    "stepScaling[].evaluationPeriods": of(() => t("compare.evaluationPeriods")),
    "stepScaling[].adjustmentType": of(() => t("compare.adjustment"), adjustment),
    "stepScaling[].steps": { label: () => t("compare.steps"), item: (_s, n) => t("compare.step", { number: n }) },
    "stepScaling[].steps[].lower": of(() => t("compare.stepFrom")),
    "stepScaling[].steps[].upper": of(() => t("compare.stepTo")),
    "stepScaling[].steps[].adjustment": of(() => t("compare.adjustment")),
    "stepScaling[].minAdjustmentMagnitude": of(() => t("compare.smallestChange")),
    "stepScaling[].cooldownMs": of(() => t("autoscaling.scaleOutCooldown")),
    rules: {
      label: () => t("compare.scaleRules"),
      item: ({ metric, direction }) =>
        t("compare.scaleRule", { direction: direction === "decrease" ? "in" : "out", metric: metricName(metric) }),
      says: () => ["direction", "metric"],
    },
    "rules[].metric": of(() => t("autoscaling.metric"), metricName),
    "rules[].operator": of(() => t("compare.comparison"), operator),
    "rules[].threshold": of(() => t("autoscaling.ruleThreshold", { rule: "other" })),
    "rules[].windowMs": of(() => t("autoscaling.ruleWindow")),
    "rules[].direction": of(
      () => t("compare.scaleDirection"),
      oneOf({ increase: () => t("compare.scaleOut"), decrease: () => t("compare.scaleIn") }),
    ),
    "rules[].changeType": of(() => t("compare.adjustment"), adjustment),
    "rules[].value": of(() => t("simPanel.value")),
    "rules[].cooldownMs": of(() => t("autoscaling.scaleCooldown")),
  }),
  ...scaleDirection(
    "autoscaling.controller.settings.up",
    () => t("compare.scaleOut"),
    () => t("autoscaling.upWindow"),
  ),
  ...scaleDirection(
    "autoscaling.controller.settings.down",
    () => t("compare.scaleIn"),
    () => t("autoscaling.downWindow"),
  ),
};

const chosenBy = (label: () => string): Words =>
  of(label, (v) => (v === "inferred" ? t("compare.byApp") : t("compare.byPerson")));

/** Settings of a connection (`props`). */
export const EDGE_SETTINGS: Record<string, Words> = {
  settings: {
    label: () => t("inspector.settings"),
    value: (v) => {
      const items = sanitizeSettings(v);
      return items
        ? `${settingsWords(items)}: ${formatList(items.map((s) => (s.secret ? t("inspector.secretKey", { key: s.key }) : s.key)))}`
        : plain(v);
    },
  },
  group: { label: () => t("broker.group"), value: groupName },
  groupOrigin: chosenBy(() => t("compare.groupChosenBy")),
  share: of(() => t("inspector.shareOfMessages"), share),
  dlq: of(() => t("inspector.deadLetterPath"), onOff),
  deny: of(
    () => t("inspector.firewallRule"),
    (v) => (v ? t("inspector.deny") : t("inspector.allow")),
  ),
  travelMs: of(() => t("inspector.travelTime"), ms),
  networkDelayMs: of(() => t("compare.networkDelay"), ms),
  emits: text(() => t("messageTypes.sendAs")),
  filter: of(() => t("messageTypes.onlyPass"), list(plain)),
  priority: of(
    () => t("resilience.priority"),
    oneOf({
      critical: () => t("resilience.critical"),
      normal: () => t("resilience.normal"),
      sheddable: () => t("resilience.sheddable"),
    }),
  ),
  endpointId: { label: () => t("admission.targetEndpoint"), value: (v, { names }) => names.endpoint(str(v)) },
  requestRouteId: { label: () => t("routing.callsRoute"), value: (v, { names }) => names.route(str(v)) },
  requestFilter: of(() => t("routing.match"), match),
  ...under("caller", {
    onMiss: {
      label: () => t("cache.when"),
      value: (v, { names }) =>
        v === null ? t("cache.everyRequest") : t("cache.onlyMisses", { cache: isolate(names.edge(str(v))) }),
    },
    wait: of(
      () => t("threads.whileWaiting"),
      oneOf({ blocking: () => t("threads.holds"), "non-blocking": () => t("threads.frees") }),
    ),
    replyMs: of(() => t("threads.replyHandling"), ms),
    deadlineMs: of(
      () => t("threads.timeout"),
      (v) => (v === null ? t("threads.noTimeout") : ms(v)),
    ),
    poolConnections: of(() => t("threads.pool")),
    "retry.maxAttempts": of(
      () => t("resilience.retries"),
      (v) => (v === 1 ? t("resilience.off") : t("resilience.attempts", { count: Number(v) })),
    ),
    "retry.backoffMs": of(() => t("resilience.backoff"), ms),
    "retry.maxBackoffMs": of(() => t("resilience.maxBackoff"), ms),
    "retry.strategy": of(
      () => t("resilience.growth"),
      oneOf({ fixed: () => t("resilience.fixed"), exponential: () => t("resilience.exponential") }),
    ),
    "retry.jitter": of(
      () => t("resilience.jitter"),
      (v) =>
        v === 0
          ? t("resilience.jitterNone")
          : v === 0.5
            ? t("resilience.jitterEqual")
            : v === 1
              ? t("resilience.jitterFull")
              : share(v),
    ),
    "retry.retryOn": of(
      () => t("resilience.retryOn"),
      list(
        oneOf({
          throttled: () => t("resilience.throttled"),
          transient: () => t("resilience.transient"),
          timeout: () => t("resilience.timeout"),
        }),
      ),
    ),
    "retry.idempotent": of(() => t("resilience.idempotent"), yesNo),
    "retry.budget": { label: () => t("resilience.budget"), switch: true },
    "retry.budget.percent": of(() => t("resilience.budgetPercent")),
    "retry.budget.minPerSec": of(() => t("resilience.budgetFloor")),
    breaker: { label: () => t("resilience.breaker"), switch: true },
    "breaker.failurePercent": of(() => t("resilience.failurePercent"), percent),
    "breaker.slowCallMs": of(() => t("resilience.slowCallMs"), ms),
    "breaker.slowPercent": of(() => t("resilience.slowPercent"), percent),
    "breaker.windowMs": of(() => t("resilience.windowMs"), seconds),
    "breaker.minimumCalls": of(() => t("resilience.minimumCalls")),
    "breaker.openMs": of(() => t("resilience.openMs"), ms),
    "breaker.halfOpenCalls": of(() => t("resilience.halfOpenCalls")),
    fallback: { label: () => t("fallback.title"), switch: true },
    "fallback.latencyMs": of(() => t("fallback.latency"), ms),
  }),
};

const driver = (stencil: string, id: string) => {
  const rule = costRule(stencil);
  return rule && Object.hasOwn(rule.drivers, id) ? driverName(id as DriverId, rule.kind) : id;
};
const price = (v: unknown, prices: { currency?: unknown } | undefined) => {
  const p = v as { price: number; per: number };
  // Any three letters are a currency to the formatter; anything else throws.
  const currency = typeof prices?.currency === "string" && /^[a-z]{3}$/i.test(prices.currency) && prices.currency;
  return currency && typeof p?.price === "number" && typeof p.per === "number" ? priceText(p, currency) : plain(v);
};

/** What holds this setting, so many steps up: the prices a price is one of, wherever they are kept. */
function above({ root, keys }: At, steps: number) {
  let v: unknown = root;
  for (const key of keys.slice(0, -steps)) v = v && typeof v === "object" ? own(v as Record<string, unknown>, key) : v;
  return v as Record<string, unknown> | undefined;
}

/** What belongs to the diagram as a whole. */
export const DIAGRAM_SETTINGS: Record<string, Words> = {
  title: text(() => t("inspector.title")),
  description: text(() => t("inspector.description")),
  color: of(() => t("inspector.colour"), colour),
  direction: of(
    () => t("inspector.flowDirection"),
    oneOf({ LR: () => t("inspector.leftRight"), TB: () => t("inspector.topBottom") }),
  ),
  "checks.off": of(() => t("compare.checksOff"), list(plain)),
  "checks.ignore": {
    label: () => t("compare.checksIgnored"),
    item: (i, _n, { names }) =>
      t("compare.checkIgnored", { check: str(i.rule), name: isolate(names.any(str(i.target))) }),
    says: () => ["rule", "target"],
  },
  "checks.ignore[].rule": text(() => t("compare.check")),
  "checks.ignore[].target": { label: () => t("simPanel.target"), value: (v, { names }) => names.any(str(v)) },
  "checks.ignore[].reason": text(() => t("compare.reason")),
  "planning.revision": text(() => t("planning.model")),
  "planning.requestRoutes": {
    label: () => t("routing.routesHeading"),
    id: "id",
    item: (r) => t("compare.requestRoute", { name: isolate(routeName(r as unknown as RequestRoute)) }),
    says: (r) => (r.label ? ["label"] : ["address.method", "address.path"]),
  },
  ...under("planning.requestRoutes[]", {
    label: text(() => t("routing.routeName")),
    "address.method": text(() => t("routing.method")),
    "address.path": text(() => t("routing.path")),
    "address.host": text(() => t("routing.host")),
    "address.headers": of(
      () => t("routing.headers"),
      (v) => pairs(v),
    ),
    "address.query": of(
      () => t("routing.query"),
      (v) => pairs(v),
    ),
    appearance: of(
      () => t("compare.routeLook"),
      (v) => lookText({ id: "", appearance: v as RequestRoute["appearance"] }),
    ),
  }),
  "planning.sharedQuotas": {
    label: () => t("compare.sharedLimits"),
    id: "id",
    item: (q) => t("compare.sharedLimit", { name: isolate(str(q.id)) }),
  },
  ...Object.fromEntries(
    Object.entries(quotas("planning.sharedQuotas")).filter(([path]) => path !== "planning.sharedQuotas"),
  ),
  "planning.sharedAllocations": {
    label: () => t("compare.sharedLimits"),
    id: "id",
    item: (q) => t("compare.sharedLimit", { name: isolate(str(q.id)) }),
  },
  "planning.sharedAllocations[].maxInFlight": of(() => admissionFieldLabel("concurrency")),
  prices: heading(() => t("compare.prices")),
  "prices.currency": text(() => t("cost.currency")),
  "prices.asOf": of(
    () => t("cost.typedOn"),
    (v) => formatDay(str(v)),
  ),
  "prices.note": text(() => t("fault.note")),
  "prices.stencils.*": heading(({ keys }) => stencilLabel(getStencil(keys.at(-1)!))),
  "prices.stencils.*.*": {
    label: ({ keys }) => driver(keys.at(-2)!, keys.at(-1)!),
    value: (v, at) => price(v, above(at, 3)),
  },
};
const pairs = (v: unknown) =>
  Object.entries(v as Record<string, unknown>)
    .map(([k, x]) => `${k}: ${plain(x)}`)
    .join(", ");

const PLACE: Record<string, Words> = {
  x: { label: () => t("compare.position"), value: number, layout: true },
  y: { label: () => t("compare.position"), value: number, layout: true },
  width: { label: () => t("inspector.width"), value: number, layout: true },
  height: { label: () => t("inspector.height"), value: number, layout: true },
};
const boundary: Words = { label: () => t("inspector.boundary"), value: (v, { names }) => names.group(str(v)) };

export const NODE_FIELDS: Record<string, Words> = {
  label: text(() => t("inspector.label")),
  sublabel: text(() => t("inspector.subtitle")),
  stencil: of(
    () => t("inspector.stencil"),
    (v) => stencilLabel(getStencil(str(v))),
  ),
  description: text(() => t("inspector.description")),
  group: boundary,
  ...PLACE,
};
export const GROUP_FIELDS: Record<string, Words> = {
  label: text(() => t("inspector.label")),
  tone: of(
    () => t("inspector.colour"),
    (v) => own(toneLabel, v) ?? colour(v),
  ),
  borderRadius: of(() => t("inspector.borderRadius")),
  group: boundary,
  ...PLACE,
};
export const ANNOTATION_FIELDS: Record<string, Words> = {
  text: text(() => t("inspector.text")),
  kind: of(
    () => t("compare.annotationKind"),
    oneOf({
      text: () => t("library.text"),
      note: () => t("library.note"),
      zone: () => t("library.zone"),
      shape: () => t("menu.shape"),
    }),
  ),
  shape: of(
    () => t("inspector.shape"),
    (v) => own(shapeLabel, v) ?? plain(v),
  ),
  color: of(() => t("inspector.colour"), colour),
  textSize: of(
    () => t("inspector.textSize"),
    (v) => own(textSizeLabel, v) ?? plain(v),
  ),
  borderRadius: of(() => t("inspector.borderRadius")),
  group: boundary,
  ...PLACE,
};
export const EDGE_FIELDS: Record<string, Words> = {
  from: { label: () => t("compare.from"), value: nodeName },
  to: { label: () => t("compare.to"), value: nodeName },
  label: text(() => t("inspector.label")),
  // Relation and kind are one choice, as in the inspector: compare.ts gives both under this path.
  relation: of(
    () => t("inspector.relationship"),
    (v) =>
      v === "sync" ? t("chrome.request") : v === "async" ? t("chrome.message") : (own(relationLabel, v) ?? plain(v)),
  ),
  relationOrigin: chosenBy(() => t("compare.relationChosenBy")),
  sourceSide: { label: () => t("inspector.fromSide"), value: (v) => sideLabel(v as "top"), layout: true },
  targetSide: { label: () => t("inspector.toSide"), value: (v) => sideLabel(v as "top"), layout: true },
  waypoints: {
    label: () => t("menu.route"),
    value: (v) => (Array.isArray(v) && v.length ? t("route.bends", { count: v.length }) : t("route.automatic")),
    layout: true,
  },
};
