// What a patch from a menu, the inspector or the AI does to one element on the canvas. Pure: each takes the
// element and returns the next one. Which elements, checking the result and committing it stay with the editor
// (useEditor.ts). Moving an edge's ends is edgeEdits.ts; boundaries are boundaryEdits.ts.

import { isConnectable, textSizePx } from "../canvas/annotations";
import type { AnnotationFlowNode, DiagramFlowEdge, DiagramFlowNode } from "../canvas/types";
import { annotationCoordinate, annotationSize, annotationText } from "../model/annotations";
import { changeNodeStencil } from "../model/changeNodeStencil";
import { connectionProps } from "../model/connectionDefaults";
import { editMessageProps } from "../model/messageRules";
import { isDependency, relationOf } from "../model/relations";
import type { DiagramAnnotation, DiagramEdge, DiagramNode } from "../model/types";

function withoutUndefined<T extends Record<string, unknown>>(o: T): T | undefined {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  return Object.keys(out).length ? out : undefined;
}

/** Nodes or edges with none selected: the ones that already weren't are returned as they are. */
export const deselect = <T extends { selected?: boolean }>(items: readonly T[]): T[] =>
  items.map((x) => (x.selected ? { ...x, selected: false } : x));

/** One function for every annotation patch (one or many). */
export function patchAnnotation(
  n: AnnotationFlowNode,
  patch: Partial<Omit<DiagramAnnotation, "id">>,
): AnnotationFlowNode {
  const data = { ...n.data };
  if ("text" in patch) data.text = annotationText(patch.text ?? "");
  if ("color" in patch) data.color = patch.color;
  if ("textSize" in patch) data.textSize = patch.textSize;
  if ("group" in patch) data.group = patch.group || undefined;
  if ("shape" in patch && data.kind === "shape") data.shape = patch.shape;
  if ("borderRadius" in patch) data.borderRadius = patch.borderRadius;
  const kind = patch.kind ?? data.kind;
  data.kind = kind;
  if (kind !== "shape") data.shape = undefined;
  let width = patch.width ?? n.width;
  let height = patch.height ?? n.height;
  // Text has no frame to fill: a new text size scales its box with the type, so a one-line
  // title stays one line (instead of wrapping and spilling out of a box sized for 14px).
  if (kind === "text" && "textSize" in patch && patch.width === undefined && patch.height === undefined) {
    const r = textSizePx[data.textSize ?? "m"] / textSizePx[n.data.textSize ?? "m"];
    if (r !== 1 && width && height) {
      width = Math.round(width * r);
      height = Math.round(height * r);
    }
  }
  return {
    ...n,
    data,
    connectable: isConnectable(kind),
    position: {
      x: annotationCoordinate(patch.x ?? n.position.x),
      y: annotationCoordinate(patch.y ?? n.position.y),
    },
    width: annotationSize(width ?? 1),
    height: annotationSize(height ?? 1),
  };
}

export function patchNode(n: DiagramFlowNode, patch: Partial<Omit<DiagramNode, "id">>): DiagramFlowNode {
  const data = patch.stencil ? changeNodeStencil(n.data, patch.stencil) : { ...n.data };
  if ("label" in patch) data.label = patch.label ?? "";
  if ("sublabel" in patch) data.sublabel = patch.sublabel || undefined;
  if ("description" in patch) data.description = patch.description || undefined;
  if ("group" in patch) data.group = patch.group || undefined;
  if ("props" in patch) data.props = patch.props && withoutUndefined(editMessageProps(patch.props, n.data.props ?? {}));
  const x = patch.x ?? n.position.x;
  const y = patch.y ?? n.position.y;
  const position = x === n.position.x && y === n.position.y ? n.position : { x, y };
  return { ...n, data, position };
}

/** Shallow-merges a node's props; `undefined` values delete keys. */
export const patchNodeProps = (n: DiagramFlowNode, patch: Record<string, unknown>): DiagramFlowNode => ({
  ...n,
  data: { ...n.data, props: withoutUndefined({ ...n.data.props, ...editMessageProps(patch, n.data.props ?? {}) }) },
});

export function patchEdge(e: DiagramFlowEdge, patch: Partial<Omit<DiagramEdge, "id">>): DiagramFlowEdge {
  const data = { kind: "async" as const, ...e.data };
  if ("label" in patch) data.label = patch.label || undefined;
  if ("kind" in patch) data.kind = patch.kind ?? "async";
  if ("relation" in patch) {
    // A relationship someone picks (the menu, Make it a flow) is theirs, even when it's the one it already had
    // (Request on a Message, Config on an inferred Config): a stencil change never re-infers it.
    data.relation = isDependency(patch) ? relationOf(patch) : undefined;
    data.relationOrigin = patch.relationOrigin ?? "explicit";
  } else if ("relationOrigin" in patch) data.relationOrigin = patch.relationOrigin;
  if ("sourceSide" in patch) data.sourceSide = patch.sourceSide;
  if ("targetSide" in patch) data.targetSide = patch.targetSide;
  if ("waypoints" in patch) data.waypoints = patch.waypoints?.length ? structuredClone(patch.waypoints) : undefined;
  if ("props" in patch) data.props = patch.props && withoutUndefined(patch.props);
  return {
    ...e,
    source: patch.from ?? e.source,
    target: patch.to ?? e.target,
    data:
      patch.to && data.props?.groupOrigin === "inferred"
        ? { ...data, props: { ...data.props, group: patch.to } }
        : data,
  };
}

/** Merges an edge's props with the connection rules; `undefined` values delete keys. */
export const patchEdgeProps = (e: DiagramFlowEdge, patch: Record<string, unknown>): DiagramFlowEdge => ({
  ...e,
  data: { kind: "async", ...e.data, props: withoutUndefined(connectionProps(e.data?.props, patch)) },
});
