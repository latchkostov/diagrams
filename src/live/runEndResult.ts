import { isolate } from "./bidi";
import { formatNumber } from "../i18n/number";
import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import type { LiveState } from "./controller";
import { simulationEdges } from "../sim/topology";
import type { EdgeSimProps } from "../sim/types";
import { callPolicy } from "../sim/callPolicy";
import { stencilRole } from "../stencils/roles";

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
  const effective = simulationEdges(diagram, state.running ?? undefined);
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
  const name = (call && nodes.get(call.from)?.label) ?? call?.from ?? "";
  if (call && status && statusNode && policy?.poolConnections)
    return t("runResult.poolLesson", {
      name,
      mode: callPolicy(nodes.get(call.from)?.stencil ?? "", policy).blocking ? "held" : "free",
      status: statusNode.label,
      count: status.processed,
    });
  if (call && status && statusNode && caller?.threads && gatewayEdge && gatewayDeadline) {
    if (policy?.deadlineMs && state.snapshot.edges[call.id]?.calls?.timedOut)
      return t("runResult.timeoutLesson", {
        name,
        seconds: policy.deadlineMs / 1000,
        gatewaySeconds: gatewayDeadline / 1000,
        free: Math.max(0, caller.threads.slots - caller.threads.working - caller.threads.waiting),
        status: statusNode.label,
        count: status.processed,
      });
    if (state.snapshot.edges[gatewayEdge.id]?.calls?.timedOut)
      return t("runResult.stalledLesson", {
        name,
        gateway: effective.nodes.find((n) => n.id === gatewayEdge.from)?.label ?? gatewayEdge.from,
        seconds: gatewayDeadline / 1000,
        status: statusNode.label,
        count: status.processed,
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
    const busy =
      a?.mode === "on" &&
      "settings" in a.controller &&
      a.controller.settings.metrics.some((m) => m.source.kind === "pods");
    return t("runResult.busyLesson", {
      name: scaled.label,
      mode: free ? "free" : busy ? "busy" : "cpu",
      peak: Math.max(fleet.ready, ...fleet.history.map((p) => p.ready)),
      broker: broker.label,
      count: state.snapshot.nodes[broker.id].backlog,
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
  // A node reached only by calls that a fallback answers, there or further up, can't lose a request.
  const answered = new Map<string, boolean>();
  const answers = (id: string): boolean => {
    const known = answered.get(id);
    if (known !== undefined) return known;
    answered.set(id, false);
    const calls = effective.edges.filter((e) => e.to === id && (!e.relation || e.relation === "flow"));
    const all =
      calls.length > 0 &&
      calls.every(
        (e) => e.kind === "sync" && (!!(e.props?.caller as EdgeSimProps["caller"])?.fallback || answers(e.from)),
      );
    answered.set(id, all);
    return all;
  };
  const largest = diagram.nodes.reduce<{ count: number; label: string }>(
    (loss, node) => {
      const sample = state.snapshot.nodes[node.id];
      // Match expectations and Checks' dropped evidence. Dead-letter transfers are retained traffic.
      const count = degraded && answers(node.id) ? 0 : (sample?.dropped ?? 0) + (sample?.shedLost ?? 0);
      return count > loss.count ? { count, label: node.label || t("fault.unnamedTarget") } : loss;
    },
    { count: 0, label: "" },
  );
  if (largest.count > 0) return t("runResult.loss", largest);
  if (degraded) return t("runResult.degraded", { count: Math.round(degraded) });
  if (state.run.expectations.some((expectation) => expectation.status === "fail")) return t("runResult.noLossFailed");
  if (state.run.expectations.some((expectation) => expectation.status === "pending"))
    return t("runResult.noLossPending");
  return t("runResult.noLoss");
}
