// Putting a pattern into the open diagram: what it joins, where it goes and what becomes of the connection it goes
// into. Pure: the canvas as it is in, the canvas with the pattern out (docs/research/patterns.md).

import { edgeFromFlow, edgeToFlow, nodeToFlow } from "../canvas/convert";
import { memberBoxes } from "../canvas/memberBoxes";
import { groupAtPoint, growToHold, growthBlocked, type MemberBox, type Rect } from "../canvas/membership";
import { estimateCardSize } from "../canvas/nodes/size";
import { boundsOf, findClearTranslation, FLOW_GAP, overlaps, pastAll, type Box } from "../canvas/placement";
import {
  isAnnotationNode,
  isDiagramNode,
  type DiagramFlowEdge,
  type DiagramFlowNode,
  type FlowNode,
} from "../canvas/types";
import { groupRects, rectOf, withGroup, withRect } from "../editor/boundaryEdits";
import { deselect } from "../editor/elementPatches";
import type { Piece, PieceCanvas, XY } from "../editor/types";
import type { DiagramNode } from "../model/types";
import { PATTERNS, spot as slot, type PatternId, type PatternShape } from "./catalog";
import { firstPart, freshPattern, joined, joinOf, type Ends, type Join } from "./join";

/** Where to add it: after a component, into a connection, or at a point. Nothing: a free place in the view. */
export interface PatternTarget {
  after?: string;
  into?: string;
  at?: XY;
}
/** Room kept around a pattern (flow px): more than a copy's, since it reads as one thing. */
const MARGIN = 30;

const cardOf = (nodes: readonly FlowNode[], id: string | undefined) =>
  nodes.filter(isDiagramNode).find((n) => n.id === id);

/** What of yours the pattern joins, and how: the component before it or, on a connection, the two at its ends. */
export function patternJoin(
  id: PatternId,
  { nodes, edges }: Pick<PieceCanvas, "nodes" | "edges">,
  to: PatternTarget,
): PatternJoin | undefined {
  const edge = edges.find((e) => e.id === to.into);
  const start = cardOf(nodes, edge ? edge.source : to.after);
  const end = cardOf(nodes, edge?.target);
  if (!start || (edge && !end)) return undefined;
  const ends = {
    start: endOf(start),
    ...(end && edge ? { end: endOf(end), edge: edgeFromFlow(edge) } : {}),
  };
  const how = joinOf(id, ends);
  return how && { start, end, edge, ends, how };
}
const endOf = (n: DiagramFlowNode) => ({ id: n.id, stencil: n.data.stencil });
export interface PatternJoin {
  start: DiagramFlowNode;
  end?: DiagramFlowNode;
  edge?: DiagramFlowEdge;
  ends: Ends;
  how: Join;
}

/** The boundaries grown to hold `unit`, from `home` outwards; null when one would reach something that isn't its own. */
function hold(home: string, unit: Rect, nodes: readonly FlowNode[], members: readonly MemberBox[]) {
  const groups = groupRects(nodes);
  const byId = new Map(groups.map((g) => [g.id, g]));
  const grown = new Map<string, Rect>();
  let inside = unit;
  for (let id: string | undefined = home; id; id = byId.get(id)?.group) {
    const g = byId.get(id);
    if (!g || grown.has(id)) break;
    const rect = growToHold(g, inside);
    if (!rect) break;
    if (growthBlocked(g, rect, groups, members, grown)) return null;
    grown.set(id, rect);
    inside = rect;
  }
  return grown;
}

/** Every boundary around `home`, itself included. */
function around(home: string, groups: readonly { id: string; group?: string }[]) {
  const ids = new Set<string>();
  for (let id: string | undefined = home; id && !ids.has(id); id = groups.find((g) => g.id === id)?.group) ids.add(id);
  return ids;
}

/** How far it moves, the boundary it goes into and what has to grow for that. */
interface Spot {
  by: XY;
  home?: string;
  grown?: Map<string, Rect>;
}
/**
 * How far the pattern's `boxes` move, together, from where they're wanted, and the boundary they end up in. In `home`
 * when it, or it grown, can hold the whole pattern; else clear of every boundary. Never on anything, never half in.
 */
function locate(
  boxes: readonly Box[],
  home: string | undefined,
  nodes: readonly FlowNode[],
  obstacles: readonly Box[],
  nodeSize: PieceCanvas["nodeSize"],
): Spot {
  const unit = boundsOf(boxes)!;
  const groups = groupRects(nodes);
  const solid: Box[] = [
    ...obstacles,
    ...nodes.filter((n) => isAnnotationNode(n) && n.data.kind === "text").map((n) => rectOf(n)),
  ];
  if (home) {
    const own = around(home, groups);
    const members = memberBoxes(nodes, nodeSize);
    const holds: { grown?: Map<string, Rect> | null } = {};
    const by = findClearTranslation(boxes, [...solid, ...groups.filter((g) => !own.has(g.id))], {
      margin: MARGIN,
      accept: (d) => {
        const at = { ...unit, x: unit.x + d.x, y: unit.y + d.y };
        // Right beside or in it: a boundary doesn't stretch across empty canvas to reach a pattern.
        const box = groups.find((g) => g.id === home)!;
        const reach = {
          x: box.x - FLOW_GAP,
          y: box.y - FLOW_GAP,
          width: box.width + FLOW_GAP * 2,
          height: box.height + FLOW_GAP * 2,
        };
        return overlaps(at, reach) && !!(holds.grown = hold(home, at, nodes, members));
      },
    });
    if (by && holds.grown) return { by, home, grown: holds.grown };
  }
  const others = [...solid, ...groups];
  const by = findClearTranslation(boxes, others, { margin: MARGIN, step: 40 });
  if (by) return { by };
  const past = pastAll(unit, others);
  return { by: { x: Math.ceil(past.x / 10) * 10, y: 0 } };
}

const snap = (v: number) => Math.round(v / 10) * 10;
const middle = (b: Box): XY => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** The canvas with the pattern in it, selected, and which component is which part of the catalogue's: yours too. */
export function placePattern(
  id: PatternId,
  canvas: PieceCanvas,
  to: PatternTarget = {},
): Piece & { parts: Map<string, string>; join?: PatternJoin } {
  const { nodes, edges, meta, nodeSize, allocateId } = canvas;
  const shape: PatternShape = PATTERNS[id];
  const join = patternJoin(id, canvas, to);
  const direction = meta.direction ?? "LR";
  // Fresh ids for everything, the made-up ends included; then yours take the ends' places.
  const taken = new Set([
    ...nodes.map((n) => (n.type === "boundary" ? n.data.groupId : n.id)),
    ...edges.map((e) => e.id),
  ]);
  const fresh = freshPattern(id, direction, taken, allocateId);
  const { nodes: cards, edges: links } = joined(id, fresh, join?.ends, join?.how, meta.planning);

  const size = (n: DiagramNode): Box => {
    const { width, height } = estimateCardSize(n.label, n.sublabel);
    return { x: n.x, y: n.y, width: Math.max(width, nodeSize.width), height: Math.max(height, nodeSize.height) };
  };
  /** How far it would move to be beside what it joins, or centred. */
  function wanted(): XY {
    const unit = boundsOf(cards.map(size))!;
    const along = direction === "TB" ? "y" : "x";
    const across = direction === "TB" ? "x" : "y";
    const startBox = join && rectBox(join.start, nodeSize);
    const placeOf = (yours: string) => Object.entries(join!.how.as).find(([, id]) => id === yours)![0];
    if (join && startBox && !join.end) {
      // One gap after yours. Level with it, or as the catalogue draws them when there's more than one card beside it.
      const entry = size(cards.find((n) => n.id === fresh.parts.get(firstPart(id, join.how)!))!);
      const at = slot(shape.parts[placeOf(join.start.id)].at, direction);
      const level = join.how.way === "after" || cards.length === 1;
      const want = { x: 0, y: 0 };
      const next = level ? unit : entry;
      want[along] = startBox[along] + (along === "x" ? startBox.width : startBox.height) + FLOW_GAP - next[along];
      want[across] = level ? middle(startBox)[across] - middle(entry)[across] : startBox[across] - at[across];
      return want;
    }
    if (join?.end && join.how.way === "onto") {
      // Around the other end, as the catalogue has them around that part.
      const at = slot(shape.parts[placeOf(join.end.id)].at, direction);
      const end = rectBox(join.end, nodeSize);
      return { x: end.x - at.x, y: end.y - at.y };
    }
    const ends = join?.end && boundsOf([startBox!, rectBox(join.end, nodeSize)]);
    const c = to.at ?? (ends ? middle(ends) : canvas.viewCenter());
    return { x: c.x - unit.width / 2 - unit.x, y: c.y - unit.height / 2 - unit.y };
  }

  const by: XY = { x: 0, y: 0 };
  let spot: Spot = { by };
  if (cards.length) {
    // It's placed as one. Around a component of yours that is one of its own, row by row: that leaves room for yours.
    const own = join && join.how.way !== "after" && join.how.way !== "into";
    const rows = new Map<number, Box[]>();
    for (const [part, { at }] of Object.entries(shape.parts)) {
      const card = cards.find((n) => n.id === fresh.parts.get(part));
      const row = own ? at[1] : 0;
      if (card) rows.set(row, [...(rows.get(row) ?? []), size(card)]);
    }
    const boxes = [...rows.values()].map((row) => boundsOf(row)!);
    const want = wanted();
    by.x = snap(want.x);
    by.y = snap(want.y);
    const shared = join?.end && join.end.data.group !== join.start.data.group ? undefined : join?.start.data.group;
    const home = join ? shared : to.at && groupAtPoint(groupRects(nodes), to.at.x, to.at.y);
    // A connection it goes into is drawn anew, so its line is no obstacle.
    const redrawn = join?.how.way === "into" ? join.edge?.id : undefined;
    const obstacles = canvas.obstacles.filter((o) => !o.edge || o.edge !== redrawn);
    spot = locate(
      boxes.map((b) => ({ ...b, x: b.x + by.x, y: b.y + by.y })),
      home,
      nodes,
      obstacles,
      nodeSize,
    );
    by.x += spot.by.x;
    by.y += spot.by.y;
  }

  const added = cards.map((n) => ({
    ...withGroup(nodeToFlow({ ...n, x: n.x + by.x, y: n.y + by.y }), spot.home),
    selected: true,
  })) as FlowNode[];
  const drawn = links.map(edgeToFlow);
  const first = join?.edge && drawn.find((e) => e.id === join.edge?.id);
  // Nothing new to select: the connection that changed is, so that Properties shows its settings.
  if (first && !added.length) first.selected = true;

  return {
    nodes: [
      ...deselect(nodes).map((n) => {
        const rect = n.type === "boundary" ? spot.grown?.get(n.data.groupId) : undefined;
        return rect ? withRect(n, rect) : n;
      }),
      ...added,
    ],
    edges: [
      ...deselect(edges).map((e) => (first && e.id === first.id ? first : e)),
      ...drawn.filter((e) => e !== first),
    ],
    // A router's table names the diagram's request routes, which an older file may not have a list for yet.
    ...(meta.planning && !meta.planning.requestRoutes && cards.some((n) => n.props?.routeTable)
      ? { meta: { ...meta, planning: { ...meta.planning, requestRoutes: [] } } }
      : {}),
    parts: new Map(
      [...fresh.parts, ...Object.entries(join?.how.as ?? {})].filter(([p]) => !join?.how.without.includes(p)),
    ),
    ...(join ? { join } : {}),
  };
}

const rectBox = (n: FlowNode, fallback: { width: number; height: number }): Box => {
  const b = rectOf(n);
  return { ...b, width: b.width || fallback.width, height: b.height || fallback.height };
};
