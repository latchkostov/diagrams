import { annotationTitle } from "../canvas/annotations";
import { GROUP_PREFIX, type DiagramFlowEdge, type FlowNode } from "../canvas/types";

/** A name inside a sentence of the app's: whichever way it's written, it turns nothing around it. */
export const isolate = (name: string) => `\u2068${name}\u2069`;

/** A thing comments can be on. */
export interface Thing {
  /** Its id in React Flow (a boundary's has a prefix). */
  flowId: string;
  name: string;
  /** A connection's start (a flow id). */
  from?: string;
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
      from: e.source,
      name: e.data?.label?.trim().split("\n")[0] || `${end(e.source)} → ${end(e.target)}`,
    });
  return out;
}

/** Whether both show the same things under the same names: true all through a drag, which only moves them. */
export const sameThings = (a: readonly FlowNode[], b: readonly FlowNode[]) =>
  a === b || (a.length === b.length && a.every((n, i) => n.id === b[i].id && n.data === b[i].data));
