// Topology edits stay synchronous; routing form helpers load with their optional controls.
import { revisionAtLeast } from "./revisions";
import type { DiagramFile, PlanningModel } from "./types";
import { ROUTING_LIMITS, type RouteTable } from "./requestRouting";
import { flowEdges } from "./relations";

/** Routing turned on for a document: its planning with request routes (an empty list counts). */
export function withRouting(planning: PlanningModel | undefined): PlanningModel | undefined {
  if (!planning || !revisionAtLeast(planning.revision, "p3-a1")) return planning;
  return planning.requestRoutes ? planning : { ...planning, requestRoutes: [] };
}

/** A router's ordinary outgoing flows, in diagram order: what Send to may pick. */
export function outgoingFlows(d: Pick<DiagramFile, "edges">, node: string): string[] {
  return flowEdges(d.edges)
    .filter((e) => e.from === node && e.props?.dlq !== true)
    .map((e) => e.id);
}

/**
 * The first table: no rules and a Default that forwards to today's outgoing connections, equally, so adding routes
 * keeps the traffic where it went. Removing that Default is the explicit choice to refuse (404) the rest.
 */
export function firstTable(targets: readonly string[]): RouteTable {
  return targets.length
    ? {
        rules: [],
        default: { targets: targets.slice(0, ROUTING_LIMITS.targets).map((edgeId) => ({ edgeId, weight: 1 })) },
      }
    : { rules: [] };
}

/** The document with a first route table on a router (Default keeps today's connections): one undo step. */
export function withRouteTable(d: DiagramFile, nodeId: string): DiagramFile {
  const next = structuredClone(d);
  next.planning = withRouting(next.planning);
  const node = next.nodes.find((n) => n.id === nodeId);
  if (node) node.props = { ...node.props, routeTable: firstTable(outgoingFlows(next, nodeId)) };
  return next;
}
