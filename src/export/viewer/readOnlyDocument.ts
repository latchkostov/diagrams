import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { collapsedIds } from "../../model/collapsed";
import type { EditorApi } from "../../editor/types";
import { DIAGRAM_FORMAT, type DiagramFile } from "../../model/types";
import { fromFlow, toFlow, type DiagramMeta } from "../../canvas/convert";
import type { DiagramFlowEdge, FlowNode } from "../../canvas/types";
import type { CanvasHandle } from "../../canvas/document/useCanvasDocument";

const EMPTY_DIAGRAM: DiagramFile = { format: DIAGRAM_FORMAT, title: "Untitled diagram", nodes: [], edges: [] };

/** Viewer roots always pass `initial` and never read or write browser library storage. */
export function useDocumentLoad(initial: DiagramFile | undefined) {
  const [loaded] = useState(() => {
    const original = initial ?? EMPTY_DIAGRAM;
    const flow = toFlow(original);
    const json = JSON.stringify(fromFlow(flow.meta, flow.nodes, flow.edges));
    return {
      original,
      flow,
      originalJson: json,
      loadedJson: json,
      collapsed: collapsedIds(original),
      identity: undefined,
    };
  });
  return loaded;
}

const flushSave = (): boolean | undefined => undefined;

export function useDocumentSave({
  meta,
  nodes,
  edges,
  slug,
  saveRevision,
}: {
  meta: DiagramMeta;
  nodes: FlowNode[];
  edges: DiagramFlowEdge[];
  slug: string;
  saveRevision: string;
}) {
  const latest = useRef({ meta, nodes, edges, slug, revision: saveRevision });
  useLayoutEffect(() => {
    latest.current = { meta, nodes, edges, slug, revision: saveRevision };
  });
  const exampleCopyFailed = useRef(false);
  return { latest, exampleCopyFailed, flushSave };
}

export function useAutosave() {}

export function useDocumentHandle({
  ref,
  meta,
  nodes,
  edges,
  editor,
}: {
  ref?: Ref<CanvasHandle>;
  meta: DiagramMeta;
  nodes: FlowNode[];
  edges: DiagramFlowEdge[];
  editor: EditorApi;
}) {
  useImperativeHandle(
    ref,
    () => ({
      getDiagram: () => fromFlow(meta, nodes, edges),
      flush: () => {},
      setTitle: () => {},
      getDocumentVersion: editor.getDocumentVersion,
    }),
    [meta, nodes, edges, editor],
  );
}
