import { useMemo } from "react";
import { endpointChoice } from "../../editor/endpointChoice";
import type { EditorApi } from "../../editor/types";
import type { PlanningReader } from "../../planning/selectedCacheInput";
import type { DiagramFlowEdge } from "../types";

/** Inspect this render's target first. Ordinary connections need no diagram snapshot. */
export function useEndpointChoice(
  enabled: boolean,
  edge: DiagramFlowEdge,
  read: PlanningReader | undefined,
  editor: EditorApi,
) {
  const inputs = enabled ? read?.inputs?.() : undefined;
  const nodes = inputs && "meta" in inputs ? inputs.nodes : undefined;
  const target = useMemo(() => nodes?.find((n) => n.id === edge.target), [nodes, edge.target]);
  const hasReference = edge.data?.props?.endpointId !== undefined;
  const rendered = useMemo(() => {
    if (!enabled || !read) return;
    if (nodes && !hasReference) {
      const endpoints = target?.type === "diagram" && target.data.props?.endpoints;
      if (!Array.isArray(endpoints) || !endpoints.length) return;
    }
    return endpointChoice(read(), edge.id);
  }, [enabled, nodes, hasReference, target, read, edge.id]);

  // Without a render snapshot, the editor's indexed node lookup is enough
  // to skip ordinary Requests. A stale ID still needs the repair control.
  if (!enabled || read) return rendered;
  if (!hasReference) {
    const endpoints = editor.getNode(edge.target)?.props?.endpoints;
    if (!Array.isArray(endpoints) || !endpoints.length) return;
  }
  return endpointChoice(editor.getDiagram(), edge.id);
}
