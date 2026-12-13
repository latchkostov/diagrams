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
  return useMemo(() => {
    if (!enabled) return;
    if (nodes && !hasReference && (!target || target.type !== "diagram" || !target.data.props?.endpoints)) return;
    return endpointChoice(read?.() ?? editor.getDiagram(), edge.id);
  }, [enabled, nodes, hasReference, target, read, editor, edge.id]);
}
