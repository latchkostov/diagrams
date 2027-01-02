import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, DiagramNode } from "../model/types";
import { mayBeIdempotent } from "../sim/defaults";
import { stencilRole } from "../stencils/roles";
import { movesAlone, wokenQueryLimits } from "./queryLimit";

/**
 * Whether the inspector offers to make a component idempotent (docs/research/duplicate-work.md): from p4-w6, and where
 * the switch may move the diagram there because nothing else would change: no saved limit or switch would wake up.
 */
export function offersIdempotent(d: DiagramFile, node: DiagramNode): boolean {
  if (!mayBeIdempotent(stencilRole(node.stencil), node.props ?? {})) return false;
  if (revisionAtLeast(d.planning?.revision, "p4-w6")) return true;
  const saved = d.nodes.some((n) => n.id !== node.id && n.props?.idempotent);
  const set = JSON.stringify(d.simulations ?? []).includes('"idempotent":true');
  return movesAlone(d) && !saved && !set && !wokenQueryLimits(d, "").length;
}
