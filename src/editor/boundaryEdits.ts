// Boundary edits on the canvas: who belongs to which boundary, wrapping things in a new one, taking one away,
// and turning a boundary into a zone or back. Pure: they take the canvas's nodes and return the next ones. When
// to read, allocate an id, open a history step, commit and say so stays with the editor (useEditor.ts).

import { annotationToFlow, groupToFlow } from "../canvas/convert";
import { toneLabel } from "../canvas/groupTones";
import { memberBoxes } from "../canvas/memberBoxes";
import { membershipAfterResize, settleMembership, type Rect } from "../canvas/membership";
import {
  isAnnotationNode as isAnnotation,
  isDiagramNode as isDiagram,
  isGroupNode as isGroup,
  type AnnotationFlowNode,
  type FlowNode,
  type GroupFlowNode,
} from "../canvas/types";
import { t } from "../i18n";
import { ANNOTATION_LIMITS, annotationGeometryReason } from "../model/annotations";
import { isHexColor } from "../model/colors";
import {
  parentBoundary,
  planBoundaryAdoption,
  planBoundaryDrop,
  selectionSubtreeIds,
  type GroupBox,
} from "../model/groupHierarchy";
import type { AnnotationColor, DiagramGroup, GroupTone } from "../model/types";
import { annotationGeometryMessage } from "./editMessages";
import { deselect } from "./elementPatches";

/** A card's size before React Flow has measured it. */
type NodeSize = { width: number; height: number };

const toneToColor: Record<string, AnnotationColor> = {
  azure: "blue",
  aws: "yellow",
  gcp: "green",
  k8s: "purple",
  onprem: "neutral",
  neutral: "neutral",
};
const colorToTone: Record<string, GroupTone> = {
  blue: "azure",
  yellow: "aws",
  green: "gcp",
  purple: "k8s",
};

export const withGroup = (n: FlowNode, group: string | undefined) => ({ ...n, data: { ...n.data, group } }) as FlowNode;

export const boundaryNode = (ns: readonly FlowNode[], groupId: string) =>
  ns.filter(isGroup).find((n) => n.data.groupId === groupId);

/** A node's box, its own size first: a resize sets it before React Flow measures it. */
export const rectOf = (n: FlowNode): Rect => ({
  x: n.position.x,
  y: n.position.y,
  width: n.width ?? n.measured?.width ?? 0,
  height: n.height ?? n.measured?.height ?? 0,
});
export const withRect = (n: FlowNode, r: Rect): FlowNode => ({
  ...n,
  position: { x: r.x, y: r.y },
  width: r.width,
  height: r.height,
});
const rounded = (r: Rect): Rect => ({
  x: Math.round(r.x),
  y: Math.round(r.y),
  width: Math.round(r.width),
  height: Math.round(r.height),
});

export const groupRects = (ns: readonly FlowNode[]): GroupBox[] =>
  ns.filter(isGroup).map((n) => ({ id: n.data.groupId, ...rectOf(n), group: n.data.group }));

/**
 * Nodes `ids` (at their new places) settled into boundaries (D12): each one in the boundary around its
 * centre, and that boundary grown to hold it when it pokes out (never onto another boundary or a node that
 * isn't a member). Returns the nodes as they should be, and the members each boundary lost.
 */
export function settleInto(ns: FlowNode[], ids: ReadonlySet<string>, nodeSize: NodeSize) {
  const all = memberBoxes(ns, nodeSize);
  const moving = all.filter((m) => ids.has(m.id));
  if (!moving.length) return { nodes: ns, left: new Map<string, string[]>() };
  const s = settleMembership(
    moving,
    groupRects(ns),
    all.filter((m) => !ids.has(m.id)),
  );
  let changed = false;
  const nodes = ns.map((n): FlowNode => {
    if (!isGroup(n) && s.group.has(n.id)) {
      const group = s.group.get(n.id);
      if (group === n.data.group) return n;
      changed = true;
      return withGroup(n, group);
    }
    const r = isGroup(n) ? s.grow.get(n.data.groupId) : undefined;
    if (!r) return n;
    changed = true;
    return withRect(n, r);
  });
  return { nodes: changed ? nodes : ns, left: s.left };
}

/** The nodes a boundary at its size in `ns` adopts and releases. */
export const membersAfterResize = (ns: readonly FlowNode[], groupId: string, nodeSize: NodeSize) =>
  membershipAfterResize(groupId, memberBoxes(ns.filter(isDiagram), nodeSize), groupRects(ns));

/** Puts each node named in `groups` in its new boundary (undefined: none). */
export const regroup = (ns: FlowNode[], groups: ReadonlyMap<string, string | undefined>) =>
  ns.map((n) => (groups.has(n.id) ? withGroup(n, groups.get(n.id)) : n));

/** The dropped boundaries `ids`, each in the boundary now around it. Planned on `ns`, applied to `cur`. */
export function regroupBoundaries(ns: readonly FlowNode[], ids: readonly string[]) {
  const plan = planBoundaryDrop(new Set(ids), groupRects(ns));
  return (cur: FlowNode[]) =>
    cur.map((n) => (isGroup(n) && plan.has(n.data.groupId) ? withGroup(n, plan.get(n.data.groupId)) : n));
}

/** Patches one boundary. A resize in place (or `adopt`) settles which nodes are inside it too. */
export function patchBoundary(
  ns: FlowNode[],
  id: string,
  patch: Partial<Omit<DiagramGroup, "id">>,
  adopt: boolean | undefined,
  nodeSize: NodeSize,
): FlowNode[] {
  const next = ns.map((n) => {
    if (!isGroup(n) || n.data.groupId !== id) return n;
    return {
      ...n,
      position: { x: patch.x ?? n.position.x, y: patch.y ?? n.position.y },
      width: patch.width ?? n.width,
      height: patch.height ?? n.height,
      data: {
        ...n.data,
        label: patch.label ?? n.data.label,
        tone: "tone" in patch ? (patch.tone ?? "neutral") : n.data.tone,
        group: "group" in patch ? patch.group || undefined : n.data.group,
        borderRadius: "borderRadius" in patch ? patch.borderRadius : n.data.borderRadius,
      },
    };
  });
  if (
    adopt ??
    (patch.x === undefined && patch.y === undefined && (patch.width !== undefined || patch.height !== undefined))
  ) {
    const { group } = membersAfterResize(next, id, nodeSize);
    if (group.size) return regroup(next, group);
  }
  return next;
}

/** `added` behind everything else, and the only thing selected. */
const addBehind = (added: FlowNode, rest: FlowNode[]): FlowNode[] => [{ ...added, selected: true }, ...deselect(rest)];

/** Whether a node is one of `ids`: a boundary answers to its own id and to its canvas id. */
export function namedBy(ids: readonly string[]) {
  const set = new Set(ids);
  return (n: FlowNode) => set.has(n.id) || (isGroup(n) && set.has(n.data.groupId));
}

/**
 * Wraps the `picked` nodes in the new boundary `id` at `bounds`, inside the boundary already around it. What is in
 * a picked boundary stays there. Planned on `ns`, applied to `cur`.
 */
export function wrapInBoundary(
  ns: readonly FlowNode[],
  picked: (n: FlowNode) => boolean,
  bounds: Rect,
  id: string,
  tone: GroupTone,
) {
  const groups = groupRects(ns);
  const inside = selectionSubtreeIds(
    ns
      .filter(isGroup)
      .filter(picked)
      .map((n) => n.data.groupId),
    groups,
  );
  const boundary = groupToFlow({
    id,
    label: tone in toneLabel ? toneLabel[tone] : t("chrome.untitledBoundary"),
    tone,
    group: parentBoundary(
      bounds,
      groups.filter((g) => !inside.has(g.id)),
    ),
    ...bounds,
  });
  return (cur: FlowNode[]) =>
    addBehind(
      boundary,
      cur.map((n) => (picked(n) && (!n.data.group || !inside.has(n.data.group)) ? withGroup(n, id) : n)),
    );
}

/** Takes the boundary `groupId` away; its members go to `parent`. */
export const dissolveBoundary = (ns: FlowNode[], groupId: string, parent: string | undefined) =>
  ns
    .filter((n) => !(isGroup(n) && n.data.groupId === groupId))
    .map((n) => (n.data.group === groupId ? withGroup(n, parent) : n));

/** A boundary turned into the zone `id`, its members moved out to its parent; or why it can't be one. */
export function boundaryToZone(ns: readonly FlowNode[], boundary: GroupFlowNode, id: string) {
  const { label, tone, group, groupId, borderRadius } = boundary.data;
  const rect = rectOf(boundary);
  if (label.length > ANNOTATION_LIMITS.maxAnnotationText)
    return t("edit.annotationTextLimit", { limit: ANNOTATION_LIMITS.maxAnnotationText });
  if (ns.filter(isAnnotation).length >= ANNOTATION_LIMITS.maxAnnotations)
    return t("edit.annotationLimit", { limit: ANNOTATION_LIMITS.maxAnnotations });
  const reason = annotationGeometryReason(rect);
  if (reason) return annotationGeometryMessage(reason);
  const zone = annotationToFlow({
    id,
    kind: "zone",
    text: label,
    ...rounded(rect),
    color: isHexColor(tone) ? tone : (toneToColor[tone] ?? "blue"),
    group,
    borderRadius,
  });
  return (cur: FlowNode[]) => addBehind(zone, dissolveBoundary(cur, groupId, group));
}

/** A zone turned into the boundary `id`, adopting what is inside it. Planned on `ns`, applied to `cur`. */
export function zoneToBoundary(ns: readonly FlowNode[], zone: AnnotationFlowNode, id: string) {
  const { text, color, group, borderRadius } = zone.data;
  const bounds = rectOf(zone);
  const plan = planBoundaryAdoption({
    bounds,
    existingGroups: groupRects(ns),
    elements: memberBoxes(ns).filter((n) => n.id !== zone.id),
    requestedParentId: group,
  });
  const boundary = groupToFlow({
    id,
    label: text || t("chrome.untitledBoundary"),
    tone: isHexColor(color) ? color : (colorToTone[color ?? ""] ?? "neutral"),
    group: plan.outerGroupId,
    ...rounded(bounds),
    borderRadius,
  });
  const groups = new Set(plan.adoptedGroupIds);
  const elements = new Set(plan.adoptedElementIds);
  return (cur: FlowNode[]) =>
    addBehind(
      boundary,
      cur
        .filter((n) => n.id !== zone.id)
        .map((n) => ((isGroup(n) && groups.has(n.data.groupId)) || elements.has(n.id) ? withGroup(n, id) : n)),
    );
}
