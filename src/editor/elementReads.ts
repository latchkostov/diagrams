import { annotationFromFlow, edgeFromFlow, groupFromFlow, nodeFromFlow, pruneParent } from "../canvas/convert";
import type { AnnotationFlowNode, DiagramFlowEdge, DiagramFlowNode, FlowNode, GroupFlowNode } from "../canvas/types";
import type { EditorApi } from "./types";

/**
 * Menus and inspectors ask for individual items repeatedly. Index the last committed arrays independently,
 * on demand. Keep the flow records, not their file projections: each read returns a fresh value, just like save.
 */
export function elementReads(
  state: () => { getNodes(): FlowNode[]; getEdges(): DiagramFlowEdge[] },
): Pick<EditorApi, "getNode" | "getAnnotation" | "getGroup" | "getEdge"> {
  let lastNodes: FlowNode[] | undefined;
  let lastEdges: DiagramFlowEdge[] | undefined;
  const cards = new Map<string, DiagramFlowNode>();
  const annotations = new Map<string, AnnotationFlowNode>();
  const groups = new Map<string, GroupFlowNode>();
  const edges = new Map<string, DiagramFlowEdge>();

  function indexNodes() {
    const nodes = state().getNodes();
    if (nodes === lastNodes) return;
    lastNodes = nodes;
    cards.clear();
    annotations.clear();
    groups.clear();
    for (const node of nodes) {
      if (node.type === "boundary") groups.set(node.data.groupId, node);
      else if (node.type === "annotation") annotations.set(node.id, node);
      else cards.set(node.id, node);
    }
  }

  return {
    getNode(id) {
      indexNodes();
      const node = cards.get(id);
      return node && pruneParent(nodeFromFlow(node), groups);
    },
    getAnnotation(id) {
      indexNodes();
      const node = annotations.get(id);
      return node && pruneParent(annotationFromFlow(node), groups);
    },
    getGroup(id) {
      indexNodes();
      const node = groups.get(id);
      return node && pruneParent(groupFromFlow(node), groups);
    },
    getEdge(id) {
      const current = state().getEdges();
      if (current !== lastEdges) {
        lastEdges = current;
        edges.clear();
        for (const edge of current) edges.set(edge.id, edge);
      }
      const edge = edges.get(id);
      return edge && edgeFromFlow(edge);
    },
  };
}
