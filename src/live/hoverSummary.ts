import { t } from "../i18n";
import type { DiagramEdge, DiagramFile } from "../model/types";
import { isDependency } from "../model/relations";
import { revisionAtLeast } from "../model/revisions";
import { activeCall, type CompiledTopology } from "../sim/topology";
import { stencilRole } from "../stencils/roles";
import type { BreakerView } from "../sim/breaker";
import type { NodeSimState, EdgeSimState } from "../sim/types";
import { formatCount, formatRate } from "./format";
import { currentHealth, callsSucceeding, threadsFull } from "./healthWindow";
import { allAnswered, FAILING, fallsBehind, nodeProblems, retrying, type Problem, type ProblemKey } from "./problems";
import { isolate } from "./bidi";
import { latencyDuration } from "./latencyFormat";
import { cacheReadout } from "./cacheReadout";

export interface HoverFact {
  key: string;
  label: string;
  value: string;
  ratio?: number;
  bad?: boolean;
  /** Its words go on to a second line instead of being cut off. */
  wraps?: boolean;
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
  return [
    { key: "rate", label: t("hover.throughput"), value: formatRate(s.throughput) },
    {
      key: "queue",
      label: s.role === "topic" ? t("hover.kept") : t("hover.queue"),
      value: formatCount(s.backlog),
      bad: fallsBehind(s) && currentHealth(s).rising,
    },
    { key: "inFlight", label: t("hover.inFlight"), value: formatCount(s.inFlight) },
    { key: "latency", label: t("hover.p95"), value: latency?.samples ? latencyDuration(latency.p95) : "—" },
  ];
}

/** What each problem says, from its count, and whether it is severe. A verdict holds for a moment after what it is about
 * (healthWindow.ts), so what is said of it is only what the numbers beside it show now, or that it was so a moment ago. */
const PROBLEMS: Record<ProblemKey, [text: (count: number, s: NodeSimState) => string, severe?: boolean]> = {
  down: [() => t("hover.downVerdict"), true],
  timeout: [(count) => t("hover.timeoutVerdict", { count }), true],
  threads: [
    (_, s) => {
      const { backlog, threads: { slots, working, waiting } = { slots: 0, working: 0, waiting: 0 } } = s;
      if (s.queryLimit)
        return threadsFull(s) ? t("hover.queriesFull", { limit: formatCount(s.queryLimit) }) : t("hover.queriesLately");
      return working + waiting < slots
        ? t("hover.threadsLately")
        : backlog
          ? t("hover.threadsVerdict", { count: formatCount(slots) })
          : t("hover.threadsBusy", { count: formatCount(slots) });
    },
    true,
  ],
  breaker: [() => t("health.breakerAttention")],
  cold: [(_, s) => cacheReadout(s)!.text],
  retry: [(count) => t("hover.retryVerdict", { ratio: count.toFixed(1) }), true],
  lag: [(_, s) => (currentHealth(s).rising ? t("hover.lagVerdict") : t("hover.grewLately"))],
  loss: [(count) => t("hover.lossVerdict", { count }), true],
  failed: [(count) => t("hover.failedVerdict", { count })],
  memory: [() => t("hover.memoryVerdict"), true],
  rejected: [(count) => t("hover.rejectedVerdict", { count })],
  shed: [(count) => t("resilience.shedCount", { count })],
  unread: [() => t("hover.unreadVerdict")],
  failover: [() => t("hover.failoverVerdict")],
  paused: [() => t("hover.pausedVerdict")],
  waiting: [(_, s) => (currentHealth(s).rising ? t("health.queueGrowing") : t("hover.grewLately"))],
};
const describe = (s: NodeSimState, problems: readonly Problem[]): HoverProblem[] =>
  problems.map(({ key, count }) => ({ key, text: PROBLEMS[key][0](count, s), severe: PROBLEMS[key][1] }));

/** The verdict line of a component nothing is wrong with now. */
export function nodeHealthy(s: NodeSimState): string {
  const rate = formatRate(s.throughput);
  return s.noConsumer
    ? t("hover.unreadVerdict")
    : currentHealth(s).degraded
      ? t("fallback.verdict", { rate, count: Math.round(s.degraded!) })
      : t("hover.healthyNow", { rate });
}

export function nodeSummary(s: NodeSimState, own?: NonNullable<EdgeSimState["calls"]>[]): HoverSummary {
  const latency = s.cacheDetails?.latency?.total ?? s.latency;
  const busy = s.threads ? s.threads.working + s.threads.waiting : 0;
  const recent = currentHealth(s);
  const broker = ["queue", "topic", "stream"].includes(s.role);
  const problems = describe(s, nodeProblems(s, own));
  const has = (key: ProblemKey) => problems.some((p) => p.key === key);
  const breakerAnswered = !has("breaker") && (own ?? recent.calls).some((c) => currentHealth(c).breaker);
  const rate = {
    key: "rate",
    label: broker ? t("hover.published") : t("hover.throughput"),
    value: formatRate(s.throughput),
  };
  const queue = {
    key: "backlog",
    label: broker ? (s.noConsumer ? t("hover.kept") : t("hover.lag")) : t("hover.queue"),
    value: formatCount(s.backlog),
    bad: fallsBehind(s) && recent.rising,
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
              bad: has("threads") && busy >= s.threads.slots,
            }
          : s.queryLimit
            ? {
                key: "queries",
                label: t("hover.queries"),
                value: `${formatCount(s.inFlight)}/${formatCount(s.queryLimit)}`,
                ratio: s.inFlight / s.queryLimit,
                bad: has("threads"),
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
    ...(s.repeated ? [{ key: "repeated", label: t("hover.repeated"), value: formatCount(s.repeated) }] : []),
    ...(s.skipped ? [{ key: "skipped", label: t("hover.skipped"), value: formatCount(s.skipped) }] : []),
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
            : s.queryLimit
              ? t("hover.workingWaiting", { working: formatCount(s.inFlight), waiting: formatCount(s.backlog) })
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
    ...(c && retrying(c)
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
export function flowSummary(
  kind: "flow" | "dependency",
  s: EdgeSimState | undefined,
  /** Where it leads, and its name: nothing counts what fails on this connection alone, so what fails there is said. */
  to?: NodeSimState,
  name = "",
): HoverSummary {
  const failing = kind === "flow" && to ? nodeProblems(to, []).filter(({ key }) => FAILING.has(key)) : [];
  return {
    problems: describe(to!, failing).map((p) => ({
      ...p,
      text: t("hover.receiver", { name: isolate(name), problem: p.text }),
    })),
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
  if (allAnswered(c)) return t("fallback.callsLately", { count: Math.round(currentHealth(c).answered) });
  if (breaker?.state === "closed")
    return callsSucceeding(c) ? t("health.callsSucceeding") : t("resilience.closedState");
  return blocking ? t("hover.holds") : t("hover.frees");
}
