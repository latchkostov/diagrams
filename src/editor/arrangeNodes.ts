// Arrangement on the canvas: what a command moves, where a moved boundary's contents go, tidying, stepping clear and
// stacking order. Pure: canvas nodes in, a plan or the next nodes out. When to read, carry the lines, open a history
// step, commit and say so stays with the editor (useEditor.ts); the geometry is in arrange.ts, tidy.ts and layout.ts.

import { isObstacle } from "../canvas/annotations";
import { nudgeOnGrid } from "../canvas/guides";
import { memberBoxes } from "../canvas/memberBoxes";
import { planKeep, type Rect } from "../canvas/membership";
import { overlaps, placeFree } from "../canvas/placement";
import {
  GROUP_PREFIX,
  isAnnotationNode as isAnnotation,
  isDiagramNode as isDiagram,
  isGroupNode as isGroup,
  type DiagramFlowEdge,
  type DiagramFlowNode,
  type FlowNode,
} from "../canvas/types";
import type { Box, Positions } from "./arrange";
import { arrangementSelection } from "./arrangementSelection";
import { groupRects, rectOf, withRect } from "./boundaryEdits";
import { planBoundaryRefits } from "./boundaryFit";
import { tidyLayout } from "./tidy";
import type { ArrangementOperands, XY } from "./types";

/** A card's size before React Flow has measured it. */
type NodeSize = { width: number; height: number };

/** A node's box, its measured size first. */
export const boxOf = (n: FlowNode, nodeSize: NodeSize): Box => ({
  id: n.id,
  ...n.position,
  width: n.measured?.width ?? n.width ?? nodeSize.width,
  height: n.measured?.height ?? n.height ?? nodeSize.height,
});

/** What other things sit on and are never stacked above: zones and boundaries. */
export const isBackdrop = (n: FlowNode) => isGroup(n) || (isAnnotation(n) && n.data.kind === "zone");

/** What new and moved things stay off: cards, notes and shapes (not boundaries, zones or text). */
export const isSolid = (n: FlowNode) => isDiagram(n) || (isAnnotation(n) && isObstacle(n.data.kind));

/** What an arrangement moves: the outermost selected subtrees, never what they contain. */
export function arrangementOperands(ns: readonly FlowNode[], selection: ArrangementOperands): FlowNode[] {
  if (!("nodeIds" in selection)) {
    const ids = new Set(selection);
    return ns.filter((n) => ids.has(n.id) && !isGroup(n));
  }
  const operands = arrangementSelection(
    selection,
    ns.filter(isGroup).map((g) => ({ id: g.data.groupId, group: g.data.group })),
    ns.filter((n) => !isGroup(n)).map((n) => ({ id: n.id, group: n.data.group })),
  );
  // The sole model-to-canvas boundary. Geometry and movement maps use canvas IDs from here on.
  const selected = new Set([...operands.nodeIds, ...operands.groupIds.map((id) => GROUP_PREFIX + id)]);
  return ns.filter((n) => selected.has(n.id));
}

/** `ns` as a selection: boundaries by their model id. */
export const selectionOf = (ns: readonly FlowNode[]) => ({
  nodeIds: ns.filter((n) => !isGroup(n)).map((n) => n.id),
  groupIds: ns.filter(isGroup).map((n) => n.data.groupId),
});

/** How far `n` is from `to`, or undefined when it is already there (or has nowhere to go). */
const offset = (n: FlowNode, to: XY | undefined): XY | undefined =>
  to && (to.x !== n.position.x || to.y !== n.position.y)
    ? { x: to.x - n.position.x, y: to.y - n.position.y }
    : undefined;

/** How far each node that `pos` really moves goes. */
export function positionDeltas(ns: readonly FlowNode[], pos: ReadonlyMap<string, XY>) {
  const moved = new Map<string, XY>();
  for (const n of ns) {
    const d = offset(n, pos.get(n.id));
    if (d) moved.set(n.id, d);
  }
  return moved;
}

/** How far each node dragged from `origins` has gone, still ones included. */
export function movedSince(ns: readonly FlowNode[], origins: ReadonlyMap<string, XY>) {
  const moved = new Map<string, XY>();
  for (const n of ns) {
    const p = origins.get(n.id);
    if (p) moved.set(n.id, { x: n.position.x - p.x, y: n.position.y - p.y });
  }
  return moved;
}

/** `pos`, and what the boundaries it moves contain: each goes along with the nearest moved boundary around it. */
export function withContents(ns: readonly FlowNode[], pos: ReadonlyMap<string, XY>): ReadonlyMap<string, XY> {
  const groups = ns.filter(isGroup);
  // Cache misses too: stationary deep subtrees must not repeatedly scan shared ancestors.
  const resolved = new Map<string, XY | undefined>();
  for (const g of groups) {
    const d = offset(g, pos.get(g.id));
    if (d) resolved.set(g.data.groupId, d);
  }
  if (!resolved.size) return pos;
  const parents = new Map(groups.map((g) => [g.data.groupId, g.data.group]));
  const deltaOf = (cur: string | undefined) => {
    const path = new Set<string>();
    while (cur && !resolved.has(cur) && !path.has(cur)) {
      path.add(cur);
      cur = parents.get(cur);
    }
    const delta = cur ? resolved.get(cur) : undefined;
    for (const id of path) resolved.set(id, delta);
    return delta;
  };
  const all = new Map(pos);
  for (const n of ns) {
    const delta = !all.has(n.id) && deltaOf(n.data.group);
    if (delta) all.set(n.id, { x: n.position.x + delta.x, y: n.position.y + delta.y });
  }
  return all;
}

const placed = (n: FlowNode, to: XY | undefined): FlowNode => (offset(n, to) ? { ...n, position: to! } : n);
/** A boundary at its box in `rects` (by boundary id); anything else as it is. */
export const resized = (n: FlowNode, rects: ReadonlyMap<string, Rect>) => {
  const r = isGroup(n) ? rects.get(n.data.groupId) : undefined;
  return r ? withRect(n, r) : n;
};

/** Each node at its place in `pos`; the ones already there, or not in it, are untouched. */
export const placeNodes = (ns: FlowNode[], pos: ReadonlyMap<string, XY>) => ns.map((n) => placed(n, pos.get(n.id)));

/** The nodes `ids` moved together. */
export const shiftNodes = (ns: FlowNode[], ids: ReadonlySet<string>, by: XY) =>
  ns.map((n) => (ids.has(n.id) ? { ...n, position: { x: n.position.x + by.x, y: n.position.y + by.y } } : n));

/** The arrow keys on the grid: the move that puts the selection's corner on the next line that way (or `far`). */
export function gridNudge(ns: readonly FlowNode[], dx: -1 | 0 | 1, dy: -1 | 0 | 1, far: boolean): XY | undefined {
  const at = ns.filter((n) => n.selected).map((n) => n.position);
  if (!at.length) return undefined;
  const step = far ? 50 : null;
  return {
    x: nudgeOnGrid(Math.min(...at.map((p) => p.x)), dx, 10, step),
    y: nudgeOnGrid(Math.min(...at.map((p) => p.y)), dy, 10, step),
  };
}

/**
 * Where tidying `picked` puts them, and the growth of the boundaries that keeps every one of them in its own there;
 * null when there is no room. Only they move: anything else, selected or not, stays put and is an obstacle.
 */
export function planTidy(
  ns: readonly FlowNode[],
  picked: readonly DiagramFlowNode[],
  edges: readonly DiagramFlowEdge[],
  direction: "LR" | "TB" | undefined,
  nodeSize: NodeSize,
): { pos: Positions; grow: Map<string, Rect> } | null {
  const moving = new Set(picked.map((n) => n.id));
  const groups = groupRects(ns);
  const stay = memberBoxes(ns, nodeSize).filter((m) => !moving.has(m.id));
  const fit = (pos: Positions) =>
    planKeep(
      picked.map((n) => ({ ...boxOf(n, nodeSize), ...pos.get(n.id)!, group: n.data.group })),
      groups,
      stay,
    );
  const pos = tidyLayout({
    nodes: picked.map((n) => ({ ...boxOf(n, nodeSize), label: n.data.label })),
    edges: edges.map((e) => ({ from: e.source, to: e.target, label: e.data?.label })),
    direction,
    // The tidied nodes land clear of everything that stays (boundaries, zones and text are backdrops).
    others: ns.filter((n) => !moving.has(n.id) && isSolid(n)).map((n) => boxOf(n, nodeSize)),
    // Members stay in their boundaries, which must be able to grow to hold them there.
    accept: (p) => fit(p) !== null,
  });
  const grow = pos && fit(pos);
  return pos && grow && { pos, grow };
}

/** The positions and the boundaries' growth together, as planned. */
export const placeTidied = (ns: FlowNode[], plan: { pos: Positions; grow: ReadonlyMap<string, Rect> }) =>
  ns.map((n) => (isGroup(n) ? resized(n, plan.grow) : placed(n, plan.pos.get(n.id))));

/** The boxes that fit every boundary to what is in it, by boundary id. */
export const refitsOf = (ns: readonly FlowNode[], nodeSize: NodeSize) =>
  planBoundaryRefits(
    ns.filter(isGroup).map((n) => ({ ...boxOf(n, nodeSize), id: n.data.groupId, group: n.data.group })),
    memberBoxes(ns, nodeSize),
  );

/** The box of the text `id`, or null when it isn't a text or is still the box it was `before`. */
export function changedText(ns: readonly FlowNode[], id: string, before: Rect | undefined): Rect | null {
  const n = ns.find((x) => x.id === id);
  if (!n || !isAnnotation(n) || n.data.kind !== "text") return null;
  // Its own size first: the measure lags a box that just grew.
  const b = rectOf(n);
  return before && b.x === before.x && b.y === before.y && b.width === before.width && b.height === before.height
    ? null
    : b;
}

/**
 * The nearest free place for a text at `b` that now covers (or touches) something it didn't cover `before`, and what
 * that was. Null when it may stay: a text placed over something on purpose does.
 */
export function stepClear(
  b: Rect,
  before: Rect | undefined,
  solid: readonly Rect[],
  marks: readonly Rect[],
): { hit: "node" | "edge"; position: XY } | null {
  const near = (r: Rect, o: Rect) => overlaps({ x: r.x - 4, y: r.y - 4, width: r.width + 8, height: r.height + 8 }, o);
  const covers = (list: readonly Rect[]) => list.some((o) => near(b, o) && !(before && near(before, o)));
  const hit = covers(solid) ? "node" : covers(marks) ? "edge" : null;
  if (!hit) return null;
  const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const to = placeFree(c, b, [...solid, ...marks], { margin: 12, step: 10, maxRings: 40 });
  if (to.x === c.x && to.y === c.y) return null;
  return { hit, position: { x: Math.round(to.x - b.width / 2), y: Math.round(to.y - b.height / 2) } };
}

/** The nodes that pass `test` before (so drawn under) the rest, each part in its own order. */
const under = (ns: FlowNode[], test: (n: FlowNode) => boolean) => [...ns.filter(test), ...ns.filter((n) => !test(n))];

/** `ids` over everything else. */
export const toFront = (ns: FlowNode[], ids: ReadonlySet<string>) => under(ns, (n) => !ids.has(n.id));

/** `ids` behind the other nodes and annotations, never behind the backdrops. */
export const toBack = (ns: FlowNode[], ids: ReadonlySet<string>) =>
  under(
    under(ns, (n) => ids.has(n.id)),
    isBackdrop,
  );
