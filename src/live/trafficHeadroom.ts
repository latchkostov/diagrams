import type { DiagramFile, Simulation } from "../model/types";
import { probeIterations } from "../planning/workBudget";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { brokerRole, compileTopology, simulationEdges } from "../sim/topology";
import { resolveMultiplier } from "../sim/units";
import { isModeled, TRAFFIC_STOPS, type RunStatus } from "./capacityModel";

export interface TrafficLimit {
  nodeId: string;
  label: string;
  /** Absent when only a route quota was exceeded. A managed router may report both. */
  utilization?: number;
  /** Throttled requests per second, keyed by route (empty ID for unaddressed traffic). */
  routes: { routeId: string; throttled: number }[];
}

export type TrafficCaveat =
  | { reason: "budget" | "nonconvergent" | "no-demand" | "no-limit" }
  | {
      reason:
        | "unknown-capacity"
        | "outage"
        | "no-reader"
        | "zero-capacity"
        | "admission"
        | "route-rejected"
        | "shared-threads";
      nodeId: string;
    };

export type TrafficProbe = { traffic: number } & (
  | { kind: "checking" }
  | { kind: "not-exceeded" }
  | { kind: "exceeded"; limits: TrafficLimit[]; caveats: TrafficCaveat[] }
  | { kind: "unavailable"; caveats: TrafficCaveat[] }
);

/**
 * Use the heat map's effective inputs. Each next() tests at most one setting, holding the current
 * fleet and workload mix fixed. Stop scheduling after the first non-checking result.
 * Only sampled settings are compared: cache and routing effects need not be monotonic.
 */
export function* trafficHeadroom(
  d: DiagramFile,
  sim: Simulation,
  status?: RunStatus,
  readyReplicas?: Readonly<Record<string, number>>,
): Generator<TrafficProbe, void> {
  const current = resolveMultiplier(sim.multipliers?.traffic);
  // The effective simulation already incorporates the inputs. Include its profiles and setup
  // in the shared budget before compiling anything. workBudget only reads these state fields.
  const maxIterations = probeIterations(d, sim);
  if (!maxIterations) {
    yield { kind: "unavailable", traffic: current, caveats: [{ reason: "budget" }] };
    return;
  }

  const topology = compileTopology(simulationEdges(d, sim));
  const settings = [current, ...TRAFFIC_STOPS.filter((stop) => stop > current && stop <= 10)];
  // A missing managed ceiling limits what we can conclude about the whole system.
  // Still look for known limits elsewhere, and name every gap alongside the result.
  const gaps = new Map<string, TrafficCaveat>();
  function gap(reason: Extract<TrafficCaveat, { nodeId: string }>["reason"], nodeId: string) {
    gaps.set(reason + ":" + nodeId, { reason, nodeId });
  }
  for (const traffic of settings) {
    const workload = { ...sim, multipliers: { ...sim.multipliers, traffic } };
    const plan = analyzePlanningCapacity(d, workload, {
      topology,
      status,
      readyReplicas,
      maxIterations,
    });
    if (!plan.converged) {
      yield {
        kind: "unavailable",
        traffic,
        caveats: [
          { reason: maxIterations < 256 && plan.iterations >= maxIterations ? "budget" : "nonconvergent" },
          ...gaps.values(),
        ],
      };
      return;
    }

    const limits: TrafficLimit[] = [];
    const caveats: TrafficCaveat[] = [];
    let demand = false;
    let finiteLimit = false;
    for (const { id: nodeId } of d.nodes) {
      const n = plan.nodes[nodeId];
      if (!(n.offered > 0)) continue;
      demand = true;
      if (n.status && n.role !== "none") {
        gap("outage", nodeId);
        continue;
      }
      const routes: TrafficLimit["routes"] = [];
      let rejected = false;
      for (const [routeId, route] of Object.entries(plan.routeDemand?.[nodeId] ?? {})) {
        if (!(route.offered > 0)) continue;
        if (route.throttled > route.offered * 1e-12) routes.push({ routeId, throttled: route.throttled });
        if (route.rejected > 0) rejected = true;
      }
      const modeled = isModeled(n.role) || n.device || n.managed || n.waits?.poolCeiling !== undefined;
      if (rejected) gap("route-rejected", nodeId);
      if (n.managed && n.capacity === 0) caveats.push({ reason: "admission", nodeId });
      else if (brokerRole(n.role) && !topology.outgoing.get(nodeId)?.length) gap("no-reader", nodeId);
      else if (modeled && n.capacity === 0) {
        // A paused or down consumer can zero a whole broker group. Its own outage
        // is listed separately. Continue testing other branches at higher loads.
        const waiting =
          brokerRole(n.role) &&
          topology.outgoing.get(nodeId)?.some((edge) => plan.connections[edge.id] > 0 && plan.nodes[edge.to]?.status);
        if (!waiting) caveats.push({ reason: "zero-capacity", nodeId });
      } else if (n.managed && !Number.isFinite(n.capacity)) gap("unknown-capacity", nodeId);

      if (n.mayLag === nodeId && !(n.utilization > 1)) caveats.push({ reason: "shared-threads", nodeId });
      const comparable = modeled && n.capacity > 0 && Number.isFinite(n.capacity);
      if (comparable) finiteLimit = true;
      const over = comparable && n.utilization > 1 + 1e-9;
      if (over || routes.length)
        limits.push({ nodeId, label: n.label, ...(over ? { utilization: n.utilization } : {}), routes });
    }
    if (!demand && traffic > 0 && !caveats.length) caveats.push({ reason: "no-demand" });
    // An unmanaged router's quota may only become visible when it starts throttling.
    if (!limits.length && !caveats.length && traffic !== settings.at(-1)) {
      yield { kind: "checking", traffic };
      continue;
    }
    caveats.push(...gaps.values());
    if (!finiteLimit && !limits.length && !caveats.length) caveats.push({ reason: "no-limit" });
    if (limits.length) yield { kind: "exceeded", traffic, limits, caveats };
    else if (caveats.length) yield { kind: "unavailable", traffic, caveats };
    else yield { kind: "not-exceeded", traffic };
    return;
  }
}
