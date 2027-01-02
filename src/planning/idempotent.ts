import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, DiagramNode } from "../model/types";
import { mayBeIdempotent, resolveProps } from "../sim/defaults";
import { stencilRole } from "../stencils/roles";
import { movesAlone, savedValues, wokenQueryLimits } from "./queryLimit";

/**
 * Whether the inspector offers to make a component idempotent (docs/research/duplicate-work.md): from p4-w6, and where
 * the switch may move the diagram there because nothing else would play otherwise: no saved limit or switch wakes up.
 */
export function offersIdempotent(d: DiagramFile, node: DiagramNode): boolean {
  if (!mayBeIdempotent(stencilRole(node.stencil), node.props ?? {})) return false;
  if (revisionAtLeast(d.planning?.revision, "p4-w6")) return true;
  const saved = (n: DiagramNode) => savedValues(d, n, "idempotent").slice(n.id === node.id ? 1 : 0);
  return movesAlone(d) && !d.nodes.some((n) => saved(n).includes(true)) && !wokenQueryLimits(d, "").length;
}

/**
 * Whether that move may change Expected, and the checks that go by it: from p4-w5 they count the time that stores and
 * gateways take (planningSimulation in sim/capacityPlanning.ts).
 */
export const changesExpected = (d: DiagramFile): boolean =>
  !revisionAtLeast(d.planning?.revision, "p4-w5") &&
  d.nodes.some((n) => {
    const role = stencilRole(n.stencil);
    return (
      (role === "store" || role === "gateway") &&
      d.edges.some((e) => e.to === n.id) &&
      [undefined, ...(d.simulations ?? [])].some(
        (s) =>
          resolveProps(role, n.label, { ...n.props, ...s?.setup?.props?.[n.id] }, n.stencil, d.planning).latencyMs > 0,
      )
    );
  });
