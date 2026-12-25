import { t } from "../i18n";
import { formatList, formatNumber } from "../i18n/format";
import { isolate } from "../live/bidi";
import { drillName, faultLabel } from "../model/faultWords";
import type { DrillPreset, Fault } from "../model/faults";
import type { DiagramFile, MetricField, TimelineAction } from "../model/types";
import { own, str } from "./own";
import { EDGE_SETTINGS, NODE_SETTINGS, plain, type Names, type Words } from "./settingWords";

// Words for a saved simulation: its traffic, timeline and expectations, as the Simulations panel says them.

const number = (v: unknown) => (typeof v === "number" ? formatNumber(v, { maximumFractionDigits: 12 }) : plain(v));
/** A time kept in ms under a label that says "(s)". */
const inSeconds = (v: unknown) => (typeof v === "number" ? number(v / 1000) : plain(v));
const duration = (v: number) =>
  formatNumber(v / 1000, { style: "unit", unit: "second", unitDisplay: "short", maximumFractionDigits: 3 });
const of = (label: Words["label"], value: Words["value"] = number): Words => ({ label, value });
const text = (label: Words["label"]): Words => ({ label, value: plain });
const node = (label: Words["label"]): Words => ({ label, value: (v, { names }) => names.node(str(v)) });
const nested = (at: string, words: Record<string, Words>) =>
  Object.fromEntries(Object.entries(words).map(([path, w]) => [`${at}.${path}`, w]));

const status = (v: unknown) =>
  v === "down" ? t("simPanel.down") : v === "paused" ? t("simPanel.paused") : v === "up" ? t("simPanel.up") : plain(v);

const METRICS: Record<MetricField, () => string> = {
  hitRatio: () => t("cache.hitMetric"),
  originOffload: () => t("cache.offloadMetric"),
  originFetches: () => t("cache.fetchMetric"),
  itemFetches: () => t("cache.itemMetric"),
  p95: () => t("cache.p95Metric"),
  p50: () => t("latency.p50Metric"),
  processed: () => t("simPanel.processed"),
  backlog: () => t("simPanel.backlog"),
  lag: () => t("simPanel.lag"),
  inFlight: () => t("simPanel.inFlight"),
  failed: () => t("simPanel.failed"),
  retried: () => t("resilience.retriedMetric"),
  amplification: () => t("resilience.amplificationMetric"),
  goodput: () => t("resilience.goodputMetric"),
  degraded: () => t("fallback.metric"),
  shortCircuited: () => t("resilienceChecks.shortCircuitedMetric"),
  shed: () => t("resilienceChecks.shedMetric"),
  timedOut: () => t("threads.timedOutMetric"),
  deadLettered: () => t("simPanel.deadLettered"),
  threadsBusy: () => t("threads.busyMetric"),
  threadsWaiting: () => t("threads.waitingMetric"),
  dropped: () => t("simPanel.dropped"),
  blocked: () => t("simPanel.blocked"),
  rejected: () => t("admission.rejectedMetric"),
  throughput: () => t("simPanel.throughput"),
};

/** What a timeline step does, in a few words. */
function actionWords(a: TimelineAction, names: Names): string {
  switch (a.do) {
    case "note":
      return t("compare.stepNote", { text: isolate(plain(a.text)) });
    case "status":
      return t("compare.stepStatus", { name: isolate(names.node(a.node)), status: status(a.status) });
    case "props":
      return t("compare.stepSetting", { name: isolate(names.node(a.node)) });
    case "inject":
      return t("compare.stepInject", { name: isolate(names.node(a.node)) });
    case "trace":
      return t("compare.stepTrace", { name: isolate(names.node(a.node)) });
    case "fault":
      return faultLabel(a.fault, a.drill, names.diagram);
    default:
      return plain(a);
  }
}

/** The settings of a step that actionWords gives. */
function saidOf(a: TimelineAction): readonly string[] {
  switch (a.do) {
    case "note":
      return ["action.text"];
    case "status":
      return ["action.node", "action.status"];
    case "props":
    case "inject":
    case "trace":
      return ["action.node"];
    case "fault":
      // Its words are longer than the step's name when it has a strength.
      return a.fault.kind === "slow" || a.fault.kind === "fail" ? [] : ["action.fault"];
    default:
      return [];
  }
}

const shapeField = (label: Words["label"], value = number): Words => of(label, value);

export const SIMULATION_FIELDS: Record<string, Words> = {
  title: text(() => t("inspector.title")),
  description: text(() => t("inspector.description")),
  seed: of(() => t("simPanel.seed")),
  scale: of(
    () => t("compare.dotScale"),
    (v) => t("checksCard.dotScale", { count: Number(v) }),
  ),
  "multipliers.traffic": of(() => t("compare.trafficTimes")),
  "multipliers.capacity": of(() => t("compare.capacityTimes")),
  durationMs: of(() => t("simPanel.stopAfter"), inSeconds),
  "setup.status.*": {
    label: ({ names, keys }) => t("compare.startsAs", { name: isolate(names.node(keys.at(-1)!)) }),
    value: status,
  },
  "setup.props.*": {
    label: ({ names, keys }) => t("compare.duringSimulation", { name: isolate(names.node(keys.at(-1)!)) }),
  },
  ...nested("setup.props.*", NODE_SETTINGS),
  "setup.edges.*": {
    label: ({ names, keys }) => t("compare.duringSimulation", { name: isolate(names.edge(keys.at(-1)!)) }),
  },
  ...nested("setup.edges.*", EDGE_SETTINGS),

  traffic: {
    label: () => t("simPanel.traffic"),
    id: "id",
    item: (p, _n, { names }) =>
      p.label
        ? t("compare.trafficNamed", { name: isolate(str(p.label)) })
        : t("compare.trafficFrom", { name: isolate(names.node(str(p.node))) }),
    says: (p) => [p.label ? "label" : "node"],
  },
  "traffic[].label": text(() => t("routing.routeName")),
  "traffic[].node": node(() => t("simPanel.startsAt")),
  "traffic[].messageType": text(() => t("inspector.messageType")),
  ...nested("traffic[].shape", {
    kind: of(
      () => t("simPanel.trafficShape"),
      (v) =>
        own(
          {
            burst: t("simPanel.burst"),
            constant: t("simPanel.constant"),
            ramp: t("simPanel.ramp"),
            spike: t("simPanel.spike"),
          },
          v,
        ) ?? plain(v),
    ),
    count: shapeField(() => t("messageTypes.messages")),
    atMs: shapeField(({ parent }) => (parent.kind === "spike" ? t("simPanel.peakAt") : t("simPanel.at")), inSeconds),
    spreadMs: shapeField(() => t("simPanel.over"), inSeconds),
    ratePerSec: shapeField(() => t("simPanel.rate")),
    fromMs: shapeField(() => t("simPanel.from"), inSeconds),
    durationMs: shapeField(
      ({ parent }) => (parent.kind === "spike" ? t("simPanel.total") : t("simPanel.for")),
      inSeconds,
    ),
    startRate: shapeField(() => t("simPanel.startRate")),
    baseRate: shapeField(() => t("simPanel.base")),
    peakRate: shapeField(() => t("simPanel.peak")),
    peakMs: shapeField(() => t("simPanel.peakFor"), inSeconds),
    stages: {
      label: () => t("compare.stages"),
      value: (v) =>
        Array.isArray(v)
          ? v
              .map((s: { durationMs: number; targetRate: number }) =>
                t("compare.stage", { time: duration(s.durationMs), rate: number(s.targetRate) }),
              )
              .join(", ")
          : plain(v),
    },
  }),

  timeline: {
    label: () => t("simPanel.timeline"),
    item: (step, _n, { names }) =>
      t("compare.stepAt", {
        time: isolate(duration(Number(step.atMs))),
        action: actionWords(step.action as TimelineAction, names),
      }),
    says: ({ action }) => ["atMs", "action.do", ...saidOf(action as TimelineAction)],
  },
  "timeline[].atMs": of(() => t("simPanel.time"), inSeconds),
  ...nested("timeline[].action", {
    do: of(
      () => t("simPanel.action"),
      (v) =>
        own(
          {
            note: t("fault.note"),
            status: t("simPanel.setStatus"),
            props: t("simPanel.changeProp"),
            inject: t("simPanel.inject"),
            trace: t("simPanel.trace"),
            fault: t("fault.action"),
          },
          v,
        ) ?? plain(v),
    ),
    fault: {
      label: () => t("fault.action"),
      value: (v, { names, parent }) => faultWords(v as Fault, parent.drill as DrillPreset | undefined, names.diagram),
    },
    drill: of(
      () => t("compare.drill"),
      (v) => drillName(v as DrillPreset) ?? plain(v),
    ),
    node: node(() => t("simPanel.targetNode")),
    status: of(() => t("simPanel.status"), status),
    count: of(() => t("messageTypes.messages")),
    messageType: text(() => t("inspector.messageType")),
    spreadMs: of(() => t("simPanel.over"), inSeconds),
    text: text(() => t("inspector.text")),
    focus: {
      label: () => t("compare.focus"),
      value: (v, { names }) => (Array.isArray(v) ? formatList(v.map((id) => names.node(str(id)))) : plain(v)),
    },
    pause: of(
      () => t("simPanel.pause"),
      (v) => (v ? t("resilience.yes") : t("resilience.no")),
    ),
  }),
  ...nested("timeline[].action.props", NODE_SETTINGS),

  expectations: {
    label: () => t("simPanel.expectations"),
    id: "id",
    item: (e, n) =>
      e.label
        ? t("compare.expectationNamed", { name: isolate(str(e.label)) })
        : t("compare.expectationNumber", { number: n }),
    says: () => ["label"],
  },
  ...nested("expectations[]", {
    label: text(() => t("routing.routeName")),
    "metric.node": node(() => t("simPanel.metricNode")),
    "metric.field": of(
      () => t("autoscaling.metric"),
      (v) => own(METRICS, v)?.() ?? plain(v),
    ),
    "metric.group": { label: () => t("broker.group"), value: (v, { names }) => names.consumers(str(v)) },
    "metric.system": of(
      () => t("simPanel.wholeSystem"),
      () => t("simPanel.inSystem"),
    ),
    op: text(() => t("simPanel.comparison")),
    value: of(() => t("simPanel.value")),
    when: of(
      () => t("simPanel.when"),
      (v) =>
        own(
          {
            always: t("simPanel.always"),
            eventually: t("simPanel.eventually"),
            end: t("simPanel.atEnd"),
            at: t("simPanel.atTime"),
          },
          v,
        ) ?? plain(v),
    ),
    atMs: of(() => t("simPanel.at"), inSeconds),
  }),
};

/** A fault with how strong it is: two slowdowns of the same component read apart. */
function faultWords(fault: Fault, drill: DrillPreset | undefined, diagram: DiagramFile): string {
  const label = faultLabel(fault, drill, diagram);
  const strength =
    fault.kind === "slow"
      ? t("fault.factor", { factor: fault.factor })
      : fault.kind === "fail"
        ? t("fault.rate", { rate: fault.rate * 100 })
        : undefined;
  return strength ? `${label} (${strength})` : label;
}
