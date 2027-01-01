import { fleetReadout, replicaPage as buildReplicaPage } from "../autoscaling";
import { latencyMetrics } from "../latency";
import { retryWindow } from "../retryPolicy";
import { roundDots } from "../units";
import { replicaRange } from "../../model/resourceRuntime";
import { readPartitionLag } from "../keyedLines";
import type { CacheRuntime } from "../cache/cacheBridge";
import type { SimEngine } from "../types";
import { requireScalingRuntime } from "../scalingBridge";
import type { Edge, Node } from "./model";

/** Completed response times are authoritative for cache nodes everywhere. */
export function responseLatency(node: Node) {
  return node.cache?.latency ?? node.latency;
}

/** Dots queued at a node (pending, continuations and staged deliveries), or its fullest broker group: the one
 * backlog that measure() and frames report. */
export function queueBacklog(node: Node): number {
  let backlog = node.pendingUnits + node.resumeUnits + node.stagedUnits;
  for (const group of node.groups) backlog = Math.max(backlog, group.pendingUnits);
  return roundDots(backlog);
}

/** A node's deployment since the last restart. */
export const readDeployment = (node?: Node) => node?.rollout && requireScalingRuntime().rollout.readRollout(node);

/**
 * Pure read-only engine metric and status queries.
 * Positional accessors keep internal port names out of shipped code and read current roots after restore.
 */
export function createReadouts(
  nodes: Map<string, Node>,
  faultEdges: Map<string, Edge>,
  time: () => number,
  scale: () => number,
  capacityMultiplier: () => number,
  waits: () => boolean,
  threadOccupancy: (node: Node) => number,
  inSystem: () => number,
  cacheRuntime: () => CacheRuntime | undefined,
): Pick<
  SimEngine,
  | "effectiveProps"
  | "fleet"
  | "threadUsage"
  | "deployment"
  | "replicaPage"
  | "lostTotal"
  | "measure"
  | "timeoutLosses"
  | "queuedCalls"
  | "partitionLag"
  | "fallbackCalls"
  | "replicaBounds"
  | "observeCacheItem"
> {
  return {
    effectiveProps: (nodeId) => structuredClone(nodes.get(nodeId)?.rawProps ?? {}),
    fleet(nodeId) {
      const n = nodes.get(nodeId);
      return n?.fleet && n.props.resources ? fleetReadout(n.fleet) : undefined;
    },
    deployment: (nodeId) => readDeployment(nodes.get(nodeId)),
    threadUsage(nodeId) {
      const node = nodes.get(nodeId);
      return waits() && node?.waits
        ? { working: node.threadWeight.work / scale(), waiting: node.threadWeight.wait / scale() }
        : undefined;
    },
    replicaPage(nodeId, page) {
      const n = nodes.get(nodeId);
      return n?.fleet && n.props.resources ? buildReplicaPage(n.fleet, n.props.resources, time(), scale(), page) : [];
    },
    lostTotal(only) {
      let lost = 0;
      for (const node of nodes.values()) if (!only || node.id === only) lost += node.dropped + node.shedLost;
      return roundDots(lost);
    },
    fallbackCalls: (nodeId) => roundDots(nodes.get(nodeId)?.fallbacks ?? 0),
    measure(metric) {
      if ("system" in metric) return inSystem();
      const node = nodes.get(metric.node);
      if (!node) return undefined;
      const s = scale();
      const field = metric.field;
      const cache = node.cache;
      if (field === "p95" || field === "p50") {
        const recorder =
          cache || node.role === "source" ? responseLatency(node) : (node.responseLatency ?? node.latency);
        return recorder ? latencyMetrics(recorder)[field] : 0;
      }
      if (field === "originFetches") return (cache?.counts.fetches ?? 0) / s;
      if (field === "itemFetches") return cache ? cacheRuntime()!.itemFetches(cache) / s : 0;
      if (field === "hitRatio" || field === "originOffload") {
        const window = cache && cacheRuntime()!.window(cache, time());
        return field === "hitRatio"
          ? window && window.hits + window.misses
            ? (100 * window.hits) / (window.hits + window.misses)
            : 0
          : window?.requests
            ? 100 * (1 - window.fetches / window.requests)
            : 0;
      }
      if (field === "inFlight") return threadOccupancy(node);
      // Counters read as reports do, to 1e-9 dots, so a partial dot's exact total meets an expectation.
      if (field === "timedOut" || field === "retried" || field === "shortCircuited")
        return roundDots(node.outgoing.reduce((sum, edge) => sum + (edge.calls[field] ?? 0), 0));
      if (field === "amplification") {
        let requests = 0,
          attempts = 0;
        const now = time();
        for (const edge of node.outgoing)
          if (edge.retry) {
            const w = retryWindow(edge.retry.window, now);
            requests += w.requests;
            attempts += w.attempts;
          }
        return requests ? attempts / requests : 1;
      }
      if (field === "goodput" || field === "throughput") return node.throughput;
      if (field === "threadsWaiting" || field === "threadsBusy")
        return waits() && node.waits
          ? (field === "threadsWaiting" ? node.threadWeight.wait : node.threadWeight.work + node.threadWeight.wait) / s
          : 0;
      if (field === "backlog") return queueBacklog(node);
      if (field === "lag") {
        const unconsumed = node.role === "queue" && !node.groups.length ? node.pendingUnits : 0;
        if (metric.group !== undefined)
          return roundDots(
            node.groups.find((group) => group.name === metric.group)?.pendingUnits ??
              (metric.group === "queue" ? unconsumed : 0),
          );
        let lag = unconsumed;
        for (const group of node.groups) lag = Math.max(lag, group.pendingUnits);
        return roundDots(lag);
      }
      return roundDots(node[field] ?? 0);
    },
    timeoutLosses(expected) {
      const out: Record<string, number> = {};
      for (const [id, node] of nodes) {
        let sum = 0;
        for (const [edge, count] of node.timeoutLosses) if (expected.has(edge)) sum += count;
        out[id] = sum;
      }
      return out;
    },
    queuedCalls(edgeId: string): number {
      return faultEdges.get(edgeId)?.poolPending.length ?? 0;
    },
    partitionLag: (nodeId, message) => readPartitionLag(nodes.get(nodeId), scale(), message),
    replicaBounds(nodeId) {
      const a = nodes.get(nodeId)?.props.autoscaling;
      if (a?.mode !== "on") return undefined;
      const multiplier = capacityMultiplier();
      const { min, max } = replicaRange(a.controller, multiplier);
      return { min, max, multiplier };
    },
    observeCacheItem(nodeId, rule, item) {
      const cache = nodes.get(nodeId)?.cache;
      return cache && cacheRuntime()!.observeItem(cache, rule, item);
    },
  };
}
