import { annotationTitle } from "../canvas/annotations";
import { GROUP_PREFIX, type DiagramFlowEdge, type FlowNode } from "../canvas/types";

/** A thing comments can be on. */
export interface Thing {
  /** Its id in React Flow (a boundary's has a prefix). */
  flowId: string;
  name: string;
  edge?: true;
}

/** Every thing of the diagram by its element id, with the name people know it by. */
export function thingsOf(nodes: readonly FlowNode[], edges: readonly DiagramFlowEdge[]): Map<string, Thing> {
  const out = new Map<string, Thing>();
  for (const n of nodes)
    if (n.type === "boundary") out.set(n.data.groupId, { flowId: n.id, name: n.data.label.trim() || n.data.groupId });
    else
      out.set(n.id, {
        flowId: n.id,
        name: n.type === "annotation" ? annotationTitle(n.data) : n.data.label.trim() || n.id,
      });
  const end = (flowId: string) => {
    const id = flowId.startsWith(GROUP_PREFIX) ? flowId.slice(GROUP_PREFIX.length) : flowId;
    return out.get(id)?.name ?? id;
  };
  for (const e of edges)
    out.set(e.id, {
      flowId: e.id,
      edge: true,
      name: e.data?.label?.trim().split("\n")[0] || `${end(e.source)} → ${end(e.target)}`,
    });
  return out;
}
