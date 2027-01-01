import { stencilRole } from "../stencils/roles";
import { flowEdges } from "./relations";
import { revisionAtLeast } from "./revisions";
import type { DiagramFile } from "./types";

/**
 * Whether a latency budget can be about a component: what only holds messages, or takes no part in a run, measures no
 * time of its own, and a sender only where it waits for its calls.
 */
export function hasOwnLatency({ nodes, edges, planning }: DiagramFile, id: string | undefined): boolean {
  const node = nodes.find((n) => n.id === id);
  const role = node && stencilRole(node.stencil);
  return role === "source"
    ? revisionAtLeast(planning?.revision, "p3-w1") && flowEdges(edges).some((e) => e.from === id && e.kind === "sync")
    : !!role && !/topic|queue|stream|none/.test(role);
}
