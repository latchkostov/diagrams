import { isolate } from "./bidi";
import { formatNumber } from "../i18n/number";
import { t } from "../i18n";
import { flowEdges } from "../model/relations";
import type { DiagramFile } from "../model/types";
import type { LiveState } from "./controller";
import { simulationEdges } from "../sim/topology";
import type { EdgeSimProps } from "../sim/types";
import { callPolicy } from "../sim/callPolicy";
import { stencilRole } from "../stencils/roles";
import { deployResult } from "./drillWords";

interface BudgetRecoveryEvidence {
  /** Recovery is measured at this request edge, not at an arbitrary upstream node. */
  boundary: { edge: string; from: string; to: string };
  scope: "request-edge-recovery";
  successfulRequestsPerSecond: number;
  // No incident-loss total: snapshots lack unique originating-request outcomes across paths.
}

function budgetRecoveryEvidence(state: LiveState, diagram: DiagramFile): BudgetRecoveryEvidence | undefined {
  for (const e of diagram.edges) {
    const caller = e.props?.caller as EdgeSimProps["caller"];
    const calls = state.snapshot.edges[e.id]?.calls;
    const target = state.snapshot.nodes[e.to];
    if (
      e.kind === "sync" &&
      caller?.retry?.budget &&
      !caller.breaker &&
      (calls?.failed ?? 0) > 0 &&
      target?.status === "up" &&
      target.backlog < (target.threads?.slots ?? 48) &&
      (calls?.windowRequests ?? 0) > 0 &&
      (calls?.windowSucceeded ?? 0) >= 0.9 * calls!.windowRequests! &&
      (!state.snapshot.edges[e.id]?.breaker || state.snapshot.edges[e.id].breaker!.state === "closed")
    )
      return {
        boundary: { edge: e.id, from: e.from, to: e.to },
        scope: "request-edge-recovery",
        successfulRequestsPerSecond: calls!.windowSucceeded! / 10,
      };
  }
}

/** The final run evidence, in real units. Authored expectation labels and IDs are never parsed as prose. */
export function runEndResult(state: LiveState, diagram: DiagramFile): string | undefined {
  if (!state.run?.done) return;
  const configured = simulationEdges(diagram, state.running ?? undefined);
  const effective = { ...configured, edges: flowEdges(configured.edges) };
  const most = Math.max(
    0,
    ...diagram.nodes.map(({ id }) => {
      const sample = state.snapshot.nodes[id];
      return (sample?.dropped ?? 0) + (sample?.shedLost ?? 0);
    }),
  );
  const deployed = deployResult(state.run.drills, most, diagram);
  if (deployed) return deployed;
  for (const node of effective.nodes) {
    const purge = state.snapshot.nodes[node.id]?.cacheDetails?.purge;
    const edge = effective.edges.find((e) => e.id === purge?.edge);
    if (!purge || !edge || !(purge.peakFetchRate > 0)) continue;
    const origin = effective.nodes.find((n) => n.id === edge.to)?.label ?? edge.to;
    const target = state.snapshot.nodes[edge.to];
    if (
      purge.hard &&
      purge.tailItems > 1 &&
      purge.refillMs >= 120_000 &&
      target?.backlog > (target.threads?.slots ?? 0)
    )
      return t("cache.coldTailLesson", {
        origin: isolate(origin),
        items: isolate(formatNumber(purge.tailItems)),
      });
    return t("cache.coldLesson", {
      rate: isolate(formatNumber(purge.peakFetchRate, { maximumFractionDigits: 0 })),
      origin: isolate(origin),
      recovery:
        purge.recoveredAfterMs === undefined
          ? t("cache.coldUnrecovered")
          : t("cache.coldRecovered", {
              seconds: isolate(formatNumber(purge.recoveredAfterMs / 1000, { maximumFractionDigits: 1 })),
            }),
    });
  }
  for (const node of effective.nodes) {
    const peak = state.snapshot.nodes[node.id]?.cacheDetails?.peakHerd;
    if (!peak || peak.fetches < Math.max(20, 4 * (state.snapshot.scale ?? 1))) continue;
    const edge = effective.edges.find(
      (e) => e.from === node.id && e.kind === "sync" && (!peak.edge || e.id === peak.edge),
    );
    const table = node.props?.cache as import("../model/caching").CacheTable | undefined;
    return t("cache.stampedeLesson", {
      rule: table?.rules.find((r) => r.id === peak.rule)?.label || peak.rule || t("cache.everythingElse"),
      count: peak.fetches,
      origin: effective.nodes.find((n) => n.id === edge?.to)?.label ?? t("cache.origin"),
    });
  }
  const resilience = effective.edges.find(
    (e) =>
      (e.props?.caller as EdgeSimProps["caller"])?.retry && (state.snapshot.edges[e.id]?.calls?.windowRetried ?? 0) > 0,
  );
  if (resilience) {
    const calls = state.snapshot.edges[resilience.id]?.calls;
    const target = state.snapshot.nodes[resilience.to];
    const ratio = calls?.windowRequests ? calls.windowAttempts! / calls.windowRequests : 1;
    if (target && ratio >= 2 && target.backlog > 0)
      return t("resilience.runStuck", {
        name: effective.nodes.find((n) => n.id === resilience.to)?.label ?? resilience.to,
        ratio: ratio.toFixed(1),
      });
  }
  const budgetRecovery = budgetRecoveryEvidence(state, effective);
  if (budgetRecovery) {
    return t("resilience.runBudgetRecovered", {
      name: effective.nodes.find((n) => n.id === budgetRecovery.boundary.to)?.label ?? budgetRecovery.boundary.to,
      rate: isolate(`${formatNumber(budgetRecovery.successfulRequestsPerSecond, { maximumFractionDigits: 1 })}/s`),
    });
  }
  // When a fallback answered, what visitors got matters more than the breaker's recovery.
  const recovered = effective.edges.find((e) => {
    const calls = state.snapshot.edges[e.id]?.calls;
    return (calls?.shortCircuited ?? 0) > 0 && !calls?.fallback;
  });
  if (recovered) {
    const target = state.snapshot.nodes[recovered.to],
      calls = state.snapshot.edges[recovered.id]?.calls;
    if (
      target &&
      target.status === "up" &&
      state.snapshot.edges[recovered.id]?.breaker?.state === "closed" &&
      (calls?.windowRequests ?? 0) > 0 &&
      (calls?.windowSucceeded ?? 0) > 0 &&
      target.backlog < (target.threads?.slots ?? 48) &&
      (calls?.windowSucceeded ?? 0) >= 0.9 * (calls?.windowRequests ?? Infinity)
    )
      return t("resilience.runRecovered", {
        name: effective.nodes.find((n) => n.id === recovered.to)?.label ?? recovered.to,
        count: calls!.shortCircuited!,
      });
  }
  const nodes = new Map(effective.nodes.map((n) => [n.id, n]));
  const statusEdge = effective.edges.find((e) =>
    (e.props?.requestFilter as EdgeSimProps["requestFilter"])?.methods?.includes("GET"),
  );
  const statusNode = statusEdge && nodes.get(statusEdge.to);
  const status = statusNode && state.snapshot.nodes[statusNode.id];
  const call =
    statusEdge &&
    effective.edges.find((e) => e.from === statusEdge.from && e.id !== statusEdge.id && e.kind === "sync");
  const policy = call?.props?.caller as EdgeSimProps["caller"];
  const caller = call && state.snapshot.nodes[call.from];
  const gatewayEdge =
    call && effective.edges.find((e) => e.to === call.from && (e.props?.caller as EdgeSimProps["caller"])?.deadlineMs);
  const gatewayDeadline = (gatewayEdge?.props?.caller as EdgeSimProps["caller"])?.deadlineMs;
  // These say what the run measured, in the diagram's own names: any diagram of this shape gets them.
  const label = (id: string) => nodes.get(id)?.label || t("fault.unnamedTarget");
  const other = statusNode && status && { status: label(statusNode.id), count: Math.round(status.processed) };
  const pool = callPolicy("", policy).pool;
  if (call && other && pool)
    return t("runResult.poolLimit", {
      ...other,
      name: label(call.from),
      target: label(call.to),
      pool,
      mode: callPolicy(nodes.get(call.from)?.stencil ?? "", policy).blocking ? "held" : "free",
    });
  const timedOut = (edge: { id: string }) => Math.round(state.snapshot.edges[edge.id]?.calls?.timedOut ?? 0);
  if (call && other && caller?.threads && gatewayEdge && gatewayDeadline) {
    const { slots, working, waiting } = caller.threads;
    const ended = { ...other, name: label(call.from), slots, free: Math.max(0, Math.round(slots - working - waiting)) };
    if (policy?.deadlineMs && timedOut(call))
      return t("runResult.callsTimedOut", {
        ...ended,
        target: label(call.to),
        seconds: policy.deadlineMs / 1000,
        timeouts: timedOut(call),
      });
    if (timedOut(gatewayEdge))
      return t("runResult.gatewayTimedOut", {
        ...ended,
        gateway: label(gatewayEdge.from),
        seconds: gatewayDeadline / 1000,
        timeouts: timedOut(gatewayEdge),
      });
  }
  const scaled = effective.nodes.find(
    (n) =>
      state.snapshot.nodes[n.id]?.threads &&
      state.snapshot.nodes[n.id]?.fleet &&
      (state.configuration[n.id]?.autoscaling as import("../sim/types").NodeSimProps["autoscaling"])?.mode === "on",
  );
  const fleet = scaled && state.snapshot.nodes[scaled.id].fleet;
  const incoming =
    scaled &&
    effective.edges.find(
      (e) => e.to === scaled.id && ["queue", "topic", "stream"].includes(stencilRole(nodes.get(e.from)?.stencil ?? "")),
    );
  const broker = incoming && nodes.get(incoming.from);
  if (scaled && fleet && broker) {
    const outgoing = effective.edges.find((e) => e.from === scaled.id && e.kind === "sync");
    const free = outgoing && !callPolicy(scaled.stencil, outgoing.props?.caller as EdgeSimProps["caller"]).blocking;
    const a = state.configuration[scaled.id]?.autoscaling as import("../sim/types").NodeSimProps["autoscaling"];
    const metrics = a?.mode === "on" && "settings" in a.controller ? a.controller.settings.metrics : [];
    // Only what it scaled on for certain: one kind of metric, and one this sentence has a word for.
    const only = (test: (source: (typeof metrics)[number]["source"]) => boolean) =>
      metrics.length > 0 && metrics.every((m) => test(m.source));
    return t("runResult.scaled", {
      name: label(scaled.id),
      mode: free
        ? "free"
        : only((s) => s.kind === "pods")
          ? "busy"
          : only((s) => s.kind === "resource" && s.resource === "cpu")
            ? "cpu"
            : "other",
      peak: Math.max(fleet.ready, ...fleet.history.map((p) => p.ready)),
      broker: label(broker.id),
      count: Math.round(state.snapshot.nodes[broker.id].backlog),
    });
  }
  for (const node of effective.nodes) {
    const c = state.snapshot.nodes[node.id]?.cache;
    const origin = effective.edges.find((e) => e.from === node.id && e.kind === "sync");
    if (c && c.hits > 0 && origin) {
      const seconds = Math.max(0.01, state.snapshot.time / 1000);
      return t("cache.runLesson", {
        node: node.label,
        hit: Math.round(100 * c.hitRatio),
        origin: effective.nodes.find((n) => n.id === origin.to)?.label ?? origin.to,
        fetch: formatNumber(c.fetches / seconds, { maximumFractionDigits: 0 }),
        rate: formatNumber(c.requests / seconds, { maximumFractionDigits: 0 }),
      });
    }
  }
  const degraded = effective.nodes.reduce(
    (sum, node) => sum + (stencilRole(node.stencil) === "source" ? (state.snapshot.nodes[node.id]?.degraded ?? 0) : 0),
    0,
  );
  const largest = diagram.nodes.reduce<{ count: number; label: string }>(
    (loss, node) => {
      const sample = state.snapshot.nodes[node.id];
      // Match expectations and Checks' dropped evidence. Dead-letter transfers are retained traffic, and work whose
      // caller answered from a fallback was never lost.
      const count = (sample?.dropped ?? 0) + (sample?.shedLost ?? 0);
      return count > loss.count ? { count, label: node.label || t("fault.unnamedTarget") } : loss;
    },
    { count: 0, label: "" },
  );
  if (largest.count > 0) return t("runResult.loss", largest);
  if (state.run.expectations.some((expectation) => expectation.status === "fail")) return t("runResult.noLossFailed");
  if (state.run.expectations.some((expectation) => expectation.status === "pending"))
    return t("runResult.noLossPending");
  if (degraded) return t("runResult.degraded", { count: Math.round(degraded) });
  return t("runResult.noLoss");
}
