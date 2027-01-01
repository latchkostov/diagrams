import { flowEdges } from "../model/relations";
import type { DiagramFile, DiagramNode } from "../model/types";
import { stencilRole } from "../stencils/roles";
import type { LiveInputs } from "./playbackInputs";
import { emptyInputs, freeRate } from "./playbackInputs";

/** The sources with a connection for their messages to take, in the diagram's order. */
export function connectedSources(d: DiagramFile): DiagramNode[] {
  const ids = new Set(d.nodes.map((n) => n.id));
  const from = new Set(flowEdges(d.edges).flatMap((e) => (ids.has(e.to) && e.to !== e.from ? [e.from] : [])));
  return d.nodes.filter((n) => stencilRole(n.stencil) === "source" && from.has(n.id));
}

/** Whether Free play has any traffic: a source with a rate, and a connection to send it over. */
export const sendsAnything = (d: DiagramFile, inputs: LiveInputs = emptyInputs()): boolean =>
  connectedSources(d).some((n) => freeRate(d, n.id, inputs) > 0);
