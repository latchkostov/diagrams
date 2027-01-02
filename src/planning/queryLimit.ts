import { managedKind } from "../model/admissionPresets";
import { brokerRole } from "../model/brokerRoutes";
import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, DiagramNode } from "../model/types";
import type { NodeSimProps } from "../sim/types";
import { isDatabase, takesQueryLimit } from "../sim/defaults";
import { stencilRole } from "../stencils/roles";

/** Whether a diagram may move to a later p4 without playing otherwise. */
export function movesAlone(d: DiagramFile): boolean {
  const { revision } = d.planning ?? {};
  return (
    revisionAtLeast(revision, "p4-w4") ||
    (revisionAtLeast(revision, "p3-w3") &&
      !d.nodes.some((n) => brokerRole(stencilRole(n.stencil)) || managedKind(n.stencil)))
  );
}

/**
 * Whether the inspector offers a limit on a database's queries at once (docs/research/database-limits.md): from p4-w5,
 * and where setting one may move the diagram there, because nothing else would change: from p4-w4, and from p3-w3
 * without brokers or managed components, which p4 treats differently. Others have their own upgrade for that first.
 */
export function offersQueryLimit(d: DiagramFile, stencil: string): boolean {
  return takesQueryLimit(stencil, d.planning) || (isDatabase(stencil) && movesAlone(d));
}

/** What a setting of a component is in the diagram, and in its simulations at the start and later. */
export const savedValues = (d: DiagramFile, n: DiagramNode, key: keyof NodeSimProps): unknown[] => [
  n.props?.[key],
  ...(d.simulations ?? []).flatMap((s) => [
    s.setup?.props?.[n.id]?.[key],
    ...(s.timeline ?? []).map(({ action }) =>
      action.do === "props" && action.node === n.id ? action.props[key] : undefined,
    ),
  ]),
];

/** The other databases with a saved limit that doesn't count yet, and does as soon as this one's is set. */
export function wokenQueryLimits(d: DiagramFile, id: string): string[] {
  if (revisionAtLeast(d.planning?.revision, "p4-w5")) return [];
  return d.nodes
    .filter((n) => n.id !== id && isDatabase(n.stencil))
    .filter((n) => savedValues(d, n, "querySlots").some((value) => value !== undefined))
    .map((n) => n.label);
}
