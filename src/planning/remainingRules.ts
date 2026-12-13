import type { DiagramFile } from "../model/types";
import { ROUTING_LIMITS, type RouteTable } from "../model/requestRouting";

// The model charges every route table, including each saved override, even
// when only one simulation is active. Compute the room once per preview.
export function remainingRules(doc: Pick<DiagramFile, "nodes" | "simulations">, table: RouteTable) {
  let total = 0;
  const count = (props?: Record<string, unknown>) => {
    const routes = props?.routeTable as RouteTable | undefined;
    if (routes) total += routes.rules.length;
  };
  for (const node of doc.nodes) count(node.props);
  for (const sim of doc.simulations ?? []) {
    for (const patch of Object.values(sim.setup?.props ?? {})) count(patch);
    for (const { action } of sim.timeline ?? []) if (action.do === "props") count(action.props);
  }
  return Math.max(0, Math.min(ROUTING_LIMITS.rules - table.rules.length, ROUTING_LIMITS.totalRules - total));
}
