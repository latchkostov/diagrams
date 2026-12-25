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
import { PATTERNS, type PatternId, type PatternShape } from "./catalog";
import { canJoin, freshPattern, joined, type Ends } from "./join";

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

/** What of yours the pattern joins: the component before it and, in a connection, the one after it too. */
export function patternJoin(id: PatternId, { nodes, edges }: Pick<PieceCanvas, "nodes" | "edges">, to: PatternTarget) {
  const edge = edges.find((e) => e.id === to.into);
  const start = cardOf(nodes, edge ? edge.source : to.after);
  const end = cardOf(nodes, edge?.target);
  if (!start || (edge && !end)) return undefined;
  const ends = endsOf({ start, end, edge });
  return canJoin(id, ends) ? { start, end, edge } : undefined;
}
interface Joined {
  start: DiagramFlowNode;
  end?: DiagramFlowNode;
  edge?: DiagramFlowEdge;
}
const endOf = (n: DiagramFlowNode) => ({ id: n.id, stencil: n.data.stencil });
const endsOf = ({ start, end, edge }: Joined): Ends => ({
  start: endOf(start),
  ...(end && edge ? { end: endOf(end), edge: edgeFromFlow(edge) } : {}),
});
export type PatternJoin = NonNullable<ReturnType<typeof patternJoin>>;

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
 * How far the pattern's `unit` moves from where it's wanted, and the boundary it ends up in. In `home` when it, or it
 * grown, can hold the whole pattern; else clear of every boundary. Never on anything, never half in.
 */
function locate(
  unit: Box,
  home: string | undefined,
  nodes: readonly FlowNode[],
  obstacles: readonly Box[],
  nodeSize: PieceCanvas["nodeSize"],
): Spot {
  const groups = groupRects(nodes);
  const solid: Box[] = [
    ...obstacles,
    ...nodes.filter((n) => isAnnotationNode(n) && n.data.kind === "text").map((n) => rectOf(n)),
  ];
  if (home) {
    const own = around(home, groups);
    const members = memberBoxes(nodes, nodeSize);
    const holds: { grown?: Map<string, Rect> | null } = {};
    const by = findClearTranslation([unit], [...solid, ...groups.filter((g) => !own.has(g.id))], {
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
  const by = findClearTranslation([unit], others, { margin: MARGIN, step: 40 });
  if (by) return { by };
  const past = pastAll(unit, others);
  return { by: { x: Math.ceil(past.x / 10) * 10, y: 0 } };
}

const snap = (v: number) => Math.round(v / 10) * 10;
const middle = (b: Box): XY => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** The canvas with the pattern in it, selected, and the ids of its parts by their name in the catalogue. */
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
  const { nodes: cards, edges: links } = joined(id, fresh, join && endsOf(join), meta.planning);

  const size = (n: DiagramNode): Box => {
    const { width, height } = estimateCardSize(n.label, n.sublabel);
    return { x: n.x, y: n.y, width: Math.max(width, nodeSize.width), height: Math.max(height, nodeSize.height) };
  };
  const unit = boundsOf(cards.map(size))!;
  // Where it's wanted: its entry one gap after yours and level with it, in the middle of the connection, or centred.
  let want: XY;
  const startBox = join && rectBox(join.start, nodeSize);
  if (startBox && !join.end) {
    const entry = middle(
      size(fresh.nodes.find((n) => n.id === fresh.edges.find((e) => e.from === fresh.parts.get(shape.starter))!.to)!),
    );
    const from = middle(startBox);
    want =
      direction === "TB"
        ? { x: from.x - entry.x, y: startBox.y + startBox.height + FLOW_GAP - unit.y }
        : { x: startBox.x + startBox.width + FLOW_GAP - unit.x, y: from.y - entry.y };
  } else {
    const ends = join?.end && boundsOf([startBox!, rectBox(join.end, nodeSize)]);
    const c = to.at ?? (ends ? middle(ends) : canvas.viewCenter());
    want = { x: c.x - unit.width / 2 - unit.x, y: c.y - unit.height / 2 - unit.y };
  }
  const by = { x: snap(want.x), y: snap(want.y) };
  const shared = join?.end && join.end.data.group !== join.start.data.group ? undefined : join?.start.data.group;
  const home = join ? shared : to.at && groupAtPoint(groupRects(nodes), to.at.x, to.at.y);
  // The connection it goes into is drawn anew, so its line is no obstacle.
  const obstacles = canvas.obstacles.filter((o) => !o.edge || o.edge !== join?.edge?.id);
  const spot = locate({ ...unit, x: unit.x + by.x, y: unit.y + by.y }, home, nodes, obstacles, nodeSize);
  by.x += spot.by.x;
  by.y += spot.by.y;

  const added = cards.map((n) => ({
    ...withGroup(nodeToFlow({ ...n, x: n.x + by.x, y: n.y + by.y }), spot.home),
    selected: true,
  })) as FlowNode[];
  const drawn = links.map(edgeToFlow);
  const first = join?.edge && drawn.find((e) => e.id === join.edge?.id);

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
    parts: fresh.parts,
    ...(join ? { join } : {}),
  };
}

const rectBox = (n: FlowNode, fallback: { width: number; height: number }): Box => {
  const b = rectOf(n);
  return { ...b, width: b.width || fallback.width, height: b.height || fallback.height };
};
