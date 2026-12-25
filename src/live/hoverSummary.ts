import { t } from "../i18n";
import type { DiagramEdge, DiagramFile } from "../model/types";
import { isDependency } from "../model/relations";
import { revisionAtLeast } from "../model/revisions";
import { activeCall, type CompiledTopology } from "../sim/topology";
import { stencilRole } from "../stencils/roles";
import type { BreakerView } from "../sim/breaker";
import type { NodeSimState, EdgeSimState } from "../sim/types";
import { formatCount, formatRate } from "./format";
import { currentHealth, retryPressure, callsSucceeding } from "./healthWindow";
import { latencyDuration } from "./latencyFormat";
import { cacheReadout } from "./cacheReadout";

export interface HoverFact {
  key: string;
  label: string;
  value: string;
  ratio?: number;
  bad?: boolean;
}
export interface HoverProblem {
  key: string;
  text: string;
  severe?: boolean;
}
export interface HoverSummary {
  problems: HoverProblem[];
  /** Answers came from a fallback lately: not healthy, and no alarm by itself. */
  degraded?: boolean;
  vitals: HoverFact[];
  facts: HoverFact[];
  sections: { key: string; label: string; summary: string }[];
}

/** The dock's stable four readings, independent of which detail section is open. */
export function dockedNodeVitals(s: NodeSimState): HoverFact[] {
  const latency = s.cacheDetails?.latency?.total ?? s.latency;
  const growing = currentHealth(s).growing && !s.noConsumer;
  return [
    { key: "rate", label: t("hover.throughput"), value: formatRate(s.throughput) },
    {
      key: "queue",
      label: s.role === "topic" ? t("hover.kept") : t("hover.queue"),
      value: formatCount(s.backlog),
      bad: growing,
    },
    { key: "inFlight", label: t("hover.inFlight"), value: formatCount(s.inFlight) },
    { key: "latency", label: t("hover.p95"), value: latency?.samples ? latencyDuration(latency.p95) : "—" },
  ];
}

/** Deliberate product priority. Counters describe recorded outcomes, never invented runtime state. */
export const PROBLEM_PRIORITY = [
  "down",
  "timeout",
  "threads",
  "breaker",
  "stampede",
  "cold",
  "retry",
  "lag",
  "loss",
  "failed",
  "memory",
  "rejected",
  "shed",
  "unread",
  "failover",
  "paused",
  "waiting",
] as const;
export function nodeSummary(
  s: NodeSimState,
  calls: NonNullable<EdgeSimState["calls"]>[],
  growing = currentHealth(s).growing,
): HoverSummary {
  const latency = s.cacheDetails?.latency?.total ?? s.latency;
  const busy = s.threads ? s.threads.working + s.threads.waiting : 0;
  const exhausted = !!s.threads && busy > 0 && Number.isFinite(s.threads.slots) && busy >= s.threads.slots;
  const recent = currentHealth(s);
  // Only what no fallback answered: a caller that kept answering has nothing to attend to.
  const timeouts = calls.reduce((n, c) => n + currentHealth(c).unansweredTimeouts, 0);
  const breakers = calls.filter((c) => currentHealth(c).breaker);
  const breakerAnswered = breakers.length > 0 && breakers.every(allAnswered);
  const requests = calls.reduce((n, c) => n + (c.windowRequests ?? 0), 0);
  const attempts = calls.reduce((n, c) => n + (c.windowAttempts ?? 0), 0);
  const retries = calls.reduce((n, c) => n + (c.windowRetried ?? 0), 0);
  const amplification = requests > 0 ? attempts / requests : 1;
  // Dead-lettered messages were moved, not lost: the dead-letter queue keeps them for reading or redrive.
  const lost = recent.dropped;
  const broker = ["queue", "topic", "stream"].includes(s.role);
  const candidates: Partial<Record<(typeof PROBLEM_PRIORITY)[number], HoverProblem>> = {
    ...(cacheReadout(s)?.warming && { cold: { key: "cold", text: cacheReadout(s)!.text } }),
    ...(s.status === "down" && { down: { key: "down", text: t("hover.downVerdict"), severe: true } }),
    ...(timeouts > 0 && {
      timeout: { key: "timeout", text: t("hover.timeoutVerdict", { count: timeouts }), severe: true },
    }),
    ...(breakers.length > 0 &&
      !breakerAnswered && {
        breaker: { key: "breaker", text: t("health.breakerAttention") },
      }),
    ...(exhausted && {
      threads: { key: "threads", text: t("hover.threadsVerdict", { count: formatCount(busy) }), severe: true },
    }),
    ...(retryPressure({ windowRequests: requests, windowAttempts: attempts, windowRetried: retries }) && {
      retry: { key: "retry", text: t("hover.retryVerdict", { ratio: amplification.toFixed(1) }), severe: true },
    }),
    ...(growing &&
      !s.noConsumer && {
        [broker ? "lag" : "waiting"]: {
          key: broker ? "lag" : "waiting",
          text: broker ? t("hover.lagVerdict") : t("health.queueGrowing"),
        },
      }),
    ...(lost > 0 && { loss: { key: "loss", text: t("hover.lossVerdict", { count: lost }), severe: true } }),
    ...(recent.failed > 0 && { failed: { key: "failed", text: t("hover.failedVerdict", { count: recent.failed }) } }),
    ...(s.resources?.unsafe && { memory: { key: "memory", text: t("hover.memoryVerdict"), severe: true } }),
    // Queue shedding increments rejected too; report each refusal once, in the same health window.
    ...(recent.rejected > recent.shed && {
      rejected: { key: "rejected", text: t("hover.rejectedVerdict", { count: recent.rejected - recent.shed }) },
    }),
    ...(recent.shed > 0 && {
      shed: { key: "shed", text: t("resilience.shedCount", { count: recent.shed }) },
    }),
    ...(s.noConsumer && { unread: { key: "unread", text: t("hover.unreadVerdict") } }),
    ...(s.failingOver && { failover: { key: "failover", text: t("hover.failoverVerdict") } }),
    ...(s.status === "paused" && { paused: { key: "paused", text: t("hover.pausedVerdict") } }),
  };
  const problems = PROBLEM_PRIORITY.flatMap((key) => (candidates[key] ? [candidates[key]!] : []));
  const rate = {
    key: "rate",
    label: broker ? t("hover.published") : t("hover.throughput"),
    value: formatRate(s.throughput),
  };
  const queue = {
    key: "backlog",
    label: broker ? (s.noConsumer ? t("hover.kept") : t("hover.lag")) : t("hover.queue"),
    value: formatCount(s.backlog),
    bad: growing,
  };
  const cpu = s.resources?.cpuRequestPct ?? s.resources?.cpuAllocatedPct;
  const vitals: HoverFact[] = broker
    ? [
        rate,
        queue,
        { key: "groups", label: t("hover.groupCount"), value: formatCount(Object.keys(s.lag).length) },
        // There is room for four, and a broker works on nothing itself.
        s.redelivering
          ? { key: "retrying", label: t("hover.toRetry"), value: formatCount(s.redelivering) }
          : { key: "inFlight", label: t("hover.inFlight"), value: formatCount(s.inFlight) },
      ]
    : [
        rate,
        { key: "latency", label: t("hover.p95"), value: latency?.samples ? latencyDuration(latency.p95) : "—" },
        s.threads
          ? {
              key: "threads",
              label: t("hover.threads"),
              value: `${formatCount(busy)}/${formatCount(s.threads.slots)}`,
              ratio: busy / s.threads.slots,
              bad: exhausted,
            }
          : { key: "inFlight", label: t("hover.inFlight"), value: formatCount(s.inFlight) },
        cpu !== undefined
          ? { key: "cpu", label: t("hover.cpu"), value: `${Math.round(cpu)}%`, ratio: cpu / 100, bad: cpu > 100 }
          : queue,
      ];
  const facts: HoverFact[] = [
    ...problems.slice(1).map((p) => ({ key: p.key, label: p.text, value: "", bad: p.severe })),
    ...(s.queueLimit !== undefined
      ? [
          {
            key: "queueLimit",
            label: t("hover.queue"),
            value: t("resilience.queueOf", { count: s.queueDepth ?? 0, limit: s.queueLimit }),
          },
        ]
      : []),
    ...(s.deadLettered > 0
      ? [{ key: "deadLettered", label: t("hover.deadLettered"), value: formatCount(s.deadLettered) }]
      : []),
    ...(breakerAnswered ? [{ key: "breaker", label: t("health.breakerAttention"), value: "" }] : []),
    ...(s.degraded ? [{ key: "degraded", label: t("fallback.degraded"), value: formatCount(s.degraded) }] : []),
    {
      key: "processed",
      label: s.role === "source" ? t("hover.sent") : t("hover.processed"),
      value: formatCount(s.processed),
    },
    { key: "inFlight", label: t("hover.inFlight"), value: formatCount(s.inFlight) },
  ];
  const sections = broker
    ? [
        {
          key: "outcomes",
          label: t("hover.groups"),
          summary: t("hover.readers", { count: Object.keys(s.lag).length }),
        },
        {
          key: "latency",
          label: t("hover.latency"),
          summary: latency?.samples ? latencyDuration(latency.p95) : t("hover.noSamples"),
        },
        { key: "planning", label: t("hover.details"), summary: "" },
      ]
    : [
        {
          key: "latency",
          label: t("hover.latency"),
          summary: latency?.samples ? latencyDuration(latency.p95) : t("hover.noSamples"),
        },
        {
          key: "threads",
          label: t("hover.calls"),
          summary: s.threads
            ? t("hover.workingWaiting", { working: s.threads.working, waiting: s.threads.waiting })
            : t("hover.noWaiting"),
        },
        {
          key: "resources",
          label: t("hover.resources"),
          summary: s.fleet ? t("hover.readyDesired", s.fleet) : t("hover.unknown"),
        },
      ];
  if (s.cache)
    sections.unshift({
      key: "cache",
      label: t("cache.heading"),
      summary: cacheReadout(s) ? t("cache.summary", { ...cacheReadout(s)!, mode: "compact" }) : t("cache.noCacheable"),
    });
  return { problems, degraded: recent.degraded > 0, vitals, facts, sections };
}

/** A fallback answered every call that failed lately. */
const allAnswered = (c: EdgeSimState["calls"]) => currentHealth(c).answered > 0 && !currentHealth(c).unanswered;

/**
 * What a connection's card describes. `request`: an active call whose caller waits (requests that wait, p3-w1 on):
 * thread, timeout, retry and breaker semantics. `flow`: messages, or a call this model doesn't simulate as waiting.
 * `dependency`: config, secrets and the like, which carry no traffic.
 */
export type EdgeReadoutKind = "request" | "flow" | "dependency";
export function edgeReadoutKind(diagram: DiagramFile, edge: DiagramEdge, topology: CompiledTopology): EdgeReadoutKind {
  if (isDependency(edge)) return "dependency";
  const compiled = topology.edges.find((e) => e.id === edge.id);
  const from = diagram.nodes.find((n) => n.id === edge.from);
  if (!compiled || !from || !revisionAtLeast(diagram.planning?.revision, "p3-w1")) return "flow";
  return activeCall(stencilRole(from.stencil), compiled) ? "request" : "flow";
}

const breakerState = (b: BreakerView, c: EdgeSimState["calls"]) =>
  b.state === "closed"
    ? requestHealthy(c, b, false)
    : b.state === "open"
      ? t("resilience.openState")
      : t("resilience.testingState");

/** An active Request connection: its calls, retries, timeouts and (when it has one) its breaker's runtime state. */
export function requestSummary(
  c: EdgeSimState["calls"] | undefined,
  breaker: BreakerView | undefined,
  blocking: boolean,
  active: number,
): HoverSummary {
  const ratio = (c?.windowRequests ?? 0) > 0 ? (c?.windowAttempts ?? 0) / c!.windowRequests! : 1;
  const recent = currentHealth(c);
  const answered = allAnswered(c);
  const gate: HoverProblem[] =
    breaker?.state === "open"
      ? [
          {
            key: "breaker",
            text: t("hover.breakerOpenVerdict", { seconds: Math.ceil(breaker.remainingMs / 1000) }),
            severe: !answered,
          },
        ]
      : breaker?.state === "half-open"
        ? [
            {
              key: "breaker",
              text: t("hover.breakerTestingVerdict", { settled: breaker.probesSettled, probes: breaker.probes }),
            },
          ]
        : [];
  const timedOut = recent.unansweredTimeouts;
  const problems: HoverProblem[] = [
    // Current breaker state leads failures in the recent simulation-time window. With every call answered from a
    // fallback it is only a fact.
    ...(answered ? [] : gate),
    ...(timedOut ? [{ key: "timeout", text: t("hover.timeoutVerdict", { count: timedOut }), severe: true }] : []),
    ...(recent.unanswered > timedOut
      ? [{ key: "failed", text: t("hover.failedVerdict", { count: recent.unanswered - timedOut }) }]
      : []),
    ...(c && retryPressure(c)
      ? [{ key: "retry", text: t("hover.retryVerdict", { ratio: ratio.toFixed(1) }), severe: true }]
      : []),
  ];
  return {
    problems,
    degraded: recent.answered > 0,
    vitals: [
      {
        key: "requests",
        label: t("hover.requests"),
        value: c?.windowRequests === undefined ? "—" : formatRate(c.windowRequests / 10),
      },
      { key: "attempts", label: t("hover.attempts"), value: `${ratio.toFixed(1)}×`, bad: ratio >= 1.2 },
      {
        key: "goodput",
        label: t("hover.goodput"),
        value: c?.windowSucceeded === undefined ? "—" : formatRate(c.windowSucceeded / 10),
      },
      { key: "flight", label: t("hover.inFlight"), value: formatCount(c?.inFlight ?? active) },
    ],
    facts: [
      ...problems.slice(1).map((p) => ({ key: p.key, label: p.text, value: "", bad: p.severe })),
      ...(answered ? gate.map((p) => ({ key: p.key, label: p.text, value: "" })) : []),
      ...(recent.answered > 0 && !answered
        ? [{ key: "answered", label: t("fallback.answered"), value: formatCount(recent.answered) }]
        : []),
      { key: "held", label: blocking ? t("hover.holds") : t("hover.frees"), value: formatCount(c?.held ?? 0) },
    ],
    sections: [
      { key: "retries", label: t("hover.retries"), summary: "" },
      { key: "outcomes", label: t("hover.outcomes"), summary: t("health.sinceRestart") },
      { key: "breaker", label: t("hover.breaker"), summary: breaker ? breakerState(breaker, c) : "—" },
    ],
  };
}

/** A message flow, or a dependency: what moved over it, with no caller-thread, retry or timeout semantics. */
export function flowSummary(kind: "flow" | "dependency", s: EdgeSimState | undefined): HoverSummary {
  return {
    problems: [],
    vitals:
      kind === "dependency"
        ? []
        : [
            { key: "delivered", label: t("hover.delivered"), value: formatCount(s?.delivered ?? 0) },
            { key: "flight", label: t("hover.inFlight"), value: formatCount(s?.active ?? 0) },
          ],
    facts: [],
    sections: [],
  };
}

export function requestHealthy(c: EdgeSimState["calls"], breaker: BreakerView | undefined, blocking: boolean): string {
  if (allAnswered(c)) return t("fallback.callsVerdict", { count: Math.round(currentHealth(c).answered) });
  if (breaker?.state === "closed")
    return callsSucceeding(c) ? t("health.callsSucceeding") : t("resilience.closedState");
  return blocking ? t("hover.holds") : t("hover.frees");
}
