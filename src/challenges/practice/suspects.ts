import { canProbeEdge } from "../../model/outageEligibility";
import type { DiagramFile } from "../../model/types";
import { stencilRole } from "../../stencils/roles";
import { suspects } from "../incident";

/** What there is to look at: everything that has a part in the traffic. */
export function practiceSuspects(diagram: DiagramFile) {
  const stencil = new Map(diagram.nodes.map((n) => [n.id, n.stencil]));
  const edges = new Map(diagram.edges.map((e) => [e.id, e]));
  const { components, connections } = suspects(diagram);
  return {
    components: components.filter(({ id }) => stencilRole(stencil.get(id)!) !== "none"),
    connections: connections.filter(({ id }) => canProbeEdge(edges.get(id), stencil.get(edges.get(id)!.to))),
  };
}
