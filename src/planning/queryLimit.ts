import { managedKind } from "../model/admissionPresets";
import { brokerRole } from "../model/brokerRoutes";
import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, PlanningModel } from "../model/types";
import { isDatabase, takesQueryLimit } from "../sim/defaults";
import { stencilRole } from "../stencils/roles";

/**
 * Whether the inspector offers a limit on a database's queries at once (docs/research/database-limits.md): from p4-w5,
 * and where setting one may move the diagram there, because nothing else would change: from p4-w4, and from p3-w3
 * without brokers or managed components, which p4 treats differently. Others have their own upgrade for that first.
 */
export function offersQueryLimit(d: DiagramFile, stencil: string): boolean {
  const { revision } = d.planning ?? {};
  return (
    takesQueryLimit(stencil, d.planning) ||
    (isDatabase(stencil) &&
      (revisionAtLeast(revision, "p4-w4") ||
        (revisionAtLeast(revision, "p3-w3") &&
          !d.nodes.some((n) => brokerRole(stencilRole(n.stencil)) || managedKind(n.stencil)))))
  );
}

/** The other databases with a saved limit that doesn't count yet, and does as soon as this one's is set. */
export function wokenQueryLimits(d: DiagramFile, id: string): string[] {
  if (revisionAtLeast(d.planning?.revision, "p4-w5")) return [];
  const saved = (node: string) =>
    (d.simulations ?? []).some(
      (s) =>
        s.setup?.props?.[node]?.querySlots !== undefined ||
        s.timeline?.some(
          ({ action }) => action.do === "props" && action.node === node && action.props.querySlots !== undefined,
        ),
    );
  return d.nodes
    .filter((n) => n.id !== id && isDatabase(n.stencil) && (n.props?.querySlots !== undefined || saved(n.id)))
    .map((n) => n.label);
}

/** The limit set, on a diagram that plays it. */
export function withQueryLimit(d: DiagramFile, id: string, querySlots: number): DiagramFile {
  const planning: PlanningModel = { ...d.planning, revision: "p4-w5" };
  return {
    ...d,
    planning,
    nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, querySlots } } : n)),
  };
}
