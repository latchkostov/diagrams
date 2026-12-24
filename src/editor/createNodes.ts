// New things on the canvas: where they go, the cards and annotations themselves, and a pasted payload's nodes. Pure:
// canvas nodes and values in, a place or new nodes out. When to read, allocate an id, open a history step, commit and
// say so stays with the editor (useEditor.ts); the search for a free place is in canvas/placement.ts, and what a
// payload holds and how its ids change in clipboard.ts.

import { defaultSize, defaultText } from "../canvas/annotations";
import { annotationToFlow, groupAt, groupToFlow, nodeToFlow } from "../canvas/convert";
import type { EdgeMark } from "../canvas/edgeMarks";
import {
  clearOffset,
  COPY_MARGIN,
  FLOW_GAP,
  isClear,
  pastAll,
  placeCopy,
  placeToward,
  type Box,
  type Toward,
} from "../canvas/placement";
import {
  GROUP_PREFIX,
  type AnnotationFlowNode,
  type DiagramFlowEdge,
  type DiagramFlowNode,
  type FlowNode,
} from "../canvas/types";
import { foregroundLayerOrder } from "../model/layers";
import { newPlanningProps } from "../model/planning";
import type { AnnotationKind, AnnotationShape, DiagramAnnotation, PlanningModel } from "../model/types";
import { getStencil } from "../stencils/registry";
import { boxOf, isBackdrop, isSolid } from "./arrangeNodes";
import type { ClipboardPayload } from "./clipboard";
import type { Selection, XY } from "./types";

/** A card's size before React Flow has measured it. */
type NodeSize = { width: number; height: number };

export const snap10 = (v: number) => Math.round(v / 10) * 10;

/** The box of this size centred on `c`, on the grid. */
export const centredOn = (c: XY, { width, height }: NodeSize): Box => ({
  x: snap10(c.x - width / 2),
  y: snap10(c.y - height / 2),
  width,
  height,
});

/**
 * What a copy stays off: cards, notes and shapes (not boundaries, zones or text, which things may sit
 * on) and the drawn edges. `skip` leaves out the copy itself: its nodes and the edges between them.
 */
export function obstaclesOf(
  ns: readonly FlowNode[],
  edges: readonly DiagramFlowEdge[],
  marks: readonly EdgeMark[],
  nodeSize: NodeSize,
  skip: ReadonlySet<string>,
): EdgeMark[] {
  const own = new Set(edges.filter((e) => skip.has(e.source) && skip.has(e.target)).map((e) => e.id));
  return [
    ...ns.filter((n) => !skip.has(n.id) && isSolid(n)).map((n) => boxOf(n, nodeSize)),
    ...marks.filter((m) => !m.edge || !own.has(m.edge)),
  ];
}

/**
 * The grid-snapped move that puts `b` clear of `others`, starting from the wanted move `d`: checked
 * after snapping, and past everything when it isn't clear (never on top of anything).
 */
function snappedClear(b: Box, d: XY, others: readonly Box[]): XY {
  const snapped = { x: snap10(d.x), y: snap10(d.y) };
  if (isClear({ ...b, x: b.x + snapped.x, y: b.y + snapped.y }, others)) return snapped;
  const past = pastAll(b, others);
  return { x: Math.ceil(past.x / 10) * 10, y: snap10(past.y) };
}

/** The shortest such move from where `b` is. */
export const clearMove = (b: Box, others: readonly Box[]) => snappedClear(b, clearOffset(b, others), others);

/**
 * How far the copy of `from` goes. Ctrl+D on the copy Ctrl+D just made (`last`: what that one copied) takes the same
 * step again, or the gap chosen by moving the copy, when there is room; else one gap beside it.
 */
export function duplicateMove(from: Box, last: XY | undefined, others: readonly Box[], direction?: "LR" | "TB"): XY {
  if (last) {
    const step = { x: from.x - last.x, y: from.y - last.y };
    const target = { ...from, x: snap10(from.x + step.x), y: snap10(from.y + step.y) };
    if (isClear(target, others, COPY_MARGIN)) return snappedClear(from, step, others);
  }
  return snappedClear(from, placeCopy(from, others, direction), others);
}

/** How far a payload copied from `from` goes to have its top-left at `want`, or the nearest clear place. */
export function pasteMove(from: Box, want: XY, others: readonly Box[]): XY {
  const placed = { ...from, x: snap10(want.x), y: snap10(want.y) };
  const d = clearMove(placed, others);
  return { x: placed.x + d.x - from.x, y: placed.y + d.y - from.y };
}

/**
 * Where a node connected to `from` goes. Dropped `at` a point, centred there; else on its `toward` side, one gap that
 * way, stepping across past what's there. Then (a crowded side) the nearest free place on the grid. Never on anything.
 * `destination` says what is made: a copy of `from` (true), a shape or a card.
 */
export function connectedSpot(
  from: Box,
  destination: boolean | "shape" | "stencil",
  nodeSize: NodeSize,
  others: readonly Box[],
  toward: Toward,
  at?: XY,
): Box {
  const { width, height } = destination === true ? from : destination === "shape" ? defaultSize.shape : nodeSize;
  const size = { width, height };
  let spot = at && centredOn(at, size);
  // A short grow drag must still leave a visible connector, just like clicking the grow chip.
  if (!spot || !isClear(spot, [from], COPY_MARGIN)) {
    if (at) {
      const dx = at.x - (from.x + from.width / 2),
        dy = at.y - (from.y + from.height / 2);
      toward = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "down" : "up";
    }
    spot = centredOn(placeToward(from, size, others, toward, COPY_MARGIN, FLOW_GAP), size);
  }
  const d = clearMove(spot, others);
  return { ...spot, x: spot.x + d.x, y: spot.y + d.y };
}

/** Halfway between the middles of two boxes. */
export const midpoint = (a: Box, b: Box): XY => ({
  x: (a.x + a.width / 2 + b.x + b.width / 2) / 2,
  y: (a.y + a.height / 2 + b.y + b.height / 2) / 2,
});

type CardData = DiagramFlowNode["data"];

/** What a new card from a stencil holds. */
export function stencilData(stencilId: string, planning: PlanningModel | undefined): CardData {
  const s = getStencil(stencilId);
  return {
    stencil: s.id,
    label: s.label,
    sublabel: s.defaultSublabel,
    props: newPlanningProps(s.simRole, planning, s.id),
  };
}

/**
 * What a connected copy of a card holds. It has only its new connection: a route table naming the original's
 * connections can't come along.
 */
export function copiedData(data: CardData): CardData {
  const props = data.props && structuredClone(data.props);
  if (props) delete props.routeTable;
  return { ...data, props };
}

/** A new card, selected, in the boundary of `ns` around `centre`. */
export const newCard = (id: string, data: CardData, { x, y }: XY, ns: FlowNode[], centre: XY): DiagramFlowNode => ({
  id,
  type: "diagram",
  position: { x, y },
  selected: true,
  data: { ...data, group: groupAt(ns, centre.x, centre.y) },
});

export const selectedAnnotation = (a: DiagramAnnotation): AnnotationFlowNode => ({
  ...annotationToFlow(a),
  selected: true,
});

/** A new annotation with its kind's own text, selected. */
export const newAnnotation = (
  id: string,
  kind: AnnotationKind,
  { x, y, width, height }: Box,
  shape?: AnnotationShape,
) =>
  selectedAnnotation({
    id,
    kind,
    text: defaultText[kind],
    x,
    y,
    width,
    height,
    ...(kind === "shape" ? { shape: shape ?? "rect" } : {}),
  });

/** The payload's boxes where they were copied from: a card still on the canvas by its size there. */
export const payloadBoxes = (
  p: ClipboardPayload,
  nodeOf: (id: string) => FlowNode | undefined,
  nodeSize: NodeSize,
): Box[] => [
  ...p.nodes.map(({ id, x, y }) => {
    const n = nodeOf(id);
    const { width, height } = n ? boxOf(n, nodeSize) : nodeSize;
    return { x, y, width, height };
  }),
  ...[...(p.annotations ?? []), ...p.groups].map(({ x, y, width, height }) => ({ x, y, width, height })),
];

/**
 * The canvas nodes of a payload that has its new ids and places, selected: `below` go under everything (zones) and
 * `above` over it. `joining` are those that aren't in a boundary of the payload's own: one landing in a boundary
 * already there joins it, and the boundary grows to hold it (D12).
 */
export function pastedNodes(p: ClipboardPayload, ns: readonly FlowNode[], { width, height }: NodeSize) {
  const own = new Set(p.groups.map((g) => g.id));
  const groups = p.groups.map((g) => ({ ...groupToFlow(g), selected: true }));
  const all = [...ns, ...groups];
  const nodes = p.nodes.map((n): DiagramFlowNode => {
    const f = nodeToFlow(n);
    const group = n.group && own.has(n.group) ? n.group : groupAt(all, n.x + width / 2, n.y + height / 2);
    return { ...f, data: { ...f.data, group }, selected: true };
  });
  const notes = (p.annotations ?? []).map(selectedAnnotation);
  const items = new Map([...nodes, ...notes].map((n) => [n.id, n]));
  return {
    below: notes.filter(isBackdrop),
    above: [...groups, ...foregroundLayerOrder(p).map((id) => items.get(id)!)],
    joining: new Set([...items.values()].filter((n) => !(n.data.group && own.has(n.data.group))).map((n) => n.id)),
  };
}

/** Old flow id → new, for a payload and the same one with its new ids. */
export const pastedIds = (from: ClipboardPayload, to: ClipboardPayload) =>
  new Map([
    ...from.nodes.map((n, i) => [n.id, to.nodes[i].id] as const),
    ...(from.annotations ?? []).map((a, i) => [a.id, to.annotations![i].id] as const),
    ...from.groups.map((g, i) => [GROUP_PREFIX + g.id, GROUP_PREFIX + to.groups[i].id] as const),
  ]);

/** The same selection whatever its order. */
export const selectionKey = (sel: Partial<Selection>) =>
  [...(sel.nodeIds ?? []), ...(sel.groupIds ?? []).map((g) => GROUP_PREFIX + g)].sort().join(" ");

/** The selection of the copies made of `sel` (`ids`: old flow id → new). */
export const copiedSelection = (sel: Partial<Selection>, ids: ReadonlyMap<string, string>): Selection => ({
  nodeIds: (sel.nodeIds ?? []).map((id) => ids.get(id) ?? id),
  groupIds: (sel.groupIds ?? []).map((g) => ids.get(GROUP_PREFIX + g)?.slice(GROUP_PREFIX.length) ?? g),
  edgeIds: [],
});
