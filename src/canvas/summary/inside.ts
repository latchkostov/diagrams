import type { DiagramFile } from "../../model/types";
import { isDependency } from "../../model/relations";
import { isDenyRule } from "../../stencils/netDevices";
import { t } from "../../i18n";
import { annotationTitle } from "../annotations";
import { toFlow } from "../convert";
import { GROUP_PREFIX, isAnnotationNode, isGroupNode, type DiagramFlowEdge, type FlowNode } from "../types";
import { around, owners } from "./members";

/** What a collapsed boundary's card, or a line for several connections, stands for: its name, and what's in it. */
export interface Inside {
  name: string;
  has(id: string): boolean;
}
/** The same in any version of the diagram, drawn that way or not. Nothing once the boundary is gone. */
export type InsideOf = (diagram: DiagramFile) => Inside | undefined;

/** What something is called on the canvas. */
export function nameOf(n: FlowNode): string {
  if (isAnnotationNode(n)) return annotationTitle(n.data);
  return n.data.label || (isGroupNode(n) ? t("chrome.untitledBoundary") : n.id);
}

/**
 * The line a connection is on when it's drawn from `source` to `target`. One line per direction and per way of talking.
 * Dependencies share one per pair, pointing where most of them do, with a second arrowhead when some point the other
 * way: one line in place of two halves the crossings.
 */
export function lineOf(e: DiagramFlowEdge, source: string, target: string) {
  const what = isDependency(e.data) ? "needs" : isDenyRule(e.data?.props) ? "deny" : (e.data?.kind ?? "async");
  const pair = what === "needs" && source > target ? `${target}>${source}` : `${source}>${target}`;
  return `rolled:${pair}:${what}`;
}

/** What's in a card (its one end), or on `line`, between two. */
export function insideOf(ends: readonly string[], line?: string): InsideOf {
  let last: { diagram: DiagramFile; inside?: Inside } | undefined;
  const read = (diagram: DiagramFile): Inside | undefined => {
    const { nodes, edges } = toFlow(diagram);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const named = ends.flatMap((id) => byId.get(id) ?? []);
    if (named.length < ends.length) return undefined;
    const owner = owners(nodes);
    const at = new Map(
      nodes.map((n) => {
        const all = [n.id, ...around(n.id, owner).map((g) => GROUP_PREFIX + g)];
        return [n.id, ends.find((end) => all.includes(end)) ?? n.id];
      }),
    );
    const own = new Set(line ? [] : nodes.flatMap((n) => (at.get(n.id) === ends[0] ? [n.id] : [])));
    for (const e of edges) {
      const [source, target] = [at.get(e.source) ?? e.source, at.get(e.target) ?? e.target];
      if (line ? source !== target && lineOf(e, source, target) === line : source === target && source === ends[0])
        own.add(e.id);
    }
    return { name: named.map(nameOf).join(" → "), has: (id) => own.has(id) };
  };
  return (diagram) => {
    if (last?.diagram !== diagram) last = { diagram, inside: read(diagram) };
    return last.inside;
  };
}
