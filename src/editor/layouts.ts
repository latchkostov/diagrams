// What works out a new layout: Auto-layout's layers and Tidy up's plan. Only those two commands need it, so it is a
// download of its own, fetched once the canvas is idle (layoutCode.ts).

import { memberBoxes } from "../canvas/memberBoxes";
import { planKeep, type Rect } from "../canvas/membership";
import { isGroupNode, type DiagramFlowEdge, type DiagramFlowNode, type FlowNode } from "../canvas/types";
import { isObstacle } from "../canvas/annotations";
import type { Positions } from "./arrange";
import { boxOf, isSolid, type NodeSize } from "./arrangeNodes";
import { groupRects } from "./boundaryEdits";
import { allOrders, fewestCrossings, keptBends, type Picture } from "./fewestCrossings";
import { layeredLayout } from "./layout";
import { asPlaced, canNest, nestedLayout, SHAPES, type Shape } from "./nestedLayout";
import type { Order } from "./layerOrder";
import { planBoundaryRefits } from "./boundaryFit";
import { estimateCardSize } from "../canvas/nodes/size";
import type { DiagramFile } from "../model/types";
import { tidyLayout } from "./tidy";

/** What the canvas draws once the components are moved: boundaries close up around them, and notes and shapes stay. */
export function pictureOf({ nodes, edges, groups = [], annotations = [], direction }: DiagramFile) {
  const sized = nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));
  const solid = annotations.filter((a) => isObstacle(a.kind));
  const now = new Map(nodes.map((n) => [n.id, n]));
  return (at: Positions): Picture => {
    const placed = sized.map((n) => ({ ...n, ...at.get(n.id) }));
    const fitted = planBoundaryRefits(groups, [...placed, ...annotations]);
    return {
      nodes: [...placed, ...solid],
      groups: groups.map((g) => ({ ...g, ...fitted.get(g.id) })),
      edges: keptBends(edges, moves(now, at)),
      direction,
    };
  };
}

/** Whether a component gets another place. */
const moves = (now: ReadonlyMap<string, { x: number; y: number }>, at: Positions) => (id: string) => {
  const [a, b] = [now.get(id), at.get(id)];
  return !!a && !!b && (a.x !== b.x || a.y !== b.y);
};

const sized = ({ nodes }: DiagramFile) => nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));

/** Auto-layout: every component in columns along the flow, in the order that makes the fewest lines cross. */
export function autoLayout(diagram: DiagramFile): Positions {
  const { nodes, edges, direction } = diagram;
  const orders = allOrders(edges.length);
  // Whole pixels, as in the file: the second time, every component is then exactly where it was.
  const whole = (at: Positions): Positions =>
    new Map([...at].map(([id, { x, y }]) => [id, { x: Math.round(x), y: Math.round(y) }]));
  const flat = (order?: Order) => () => whole(layeredLayout({ nodes, edges, direction, order }));
  const nested = (order: Order, shape: Shape) => () => {
    const at = whole(nestedLayout({ ...diagram, nodes: sized(diagram) }, order, shape));
    // One that wouldn't be known the next time could then be replaced by something worse.
    return isLaidOut({ ...diagram, nodes: nodes.map((n) => ({ ...n, ...at.get(n.id) })) }) ? at : null;
  };
  const now = () => new Map(nodes.map(({ id, x, y }) => [id, { x, y }]));
  return fewestCrossings<Positions>(
    [
      ...(isLaidOut(diagram) ? [now] : []),
      flat(),
      ...orders.map(flat),
      ...(canNest(diagram) ? SHAPES.flatMap((shape) => orders.map((o) => nested(o, shape))) : []),
    ],
    pictureOf(diagram),
  )!;
}

/**
 * Whether Auto-layout could have made this arrangement: laid out again in the order it has, nothing moves. Then it is
 * the one to beat, so pressing twice never makes a picture worse. Any other drawing is laid out, however good it is.
 */
export function isLaidOut(diagram: DiagramFile): boolean {
  const { nodes, direction } = diagram;
  const boxes = sized(diagram);
  const order = asPlaced(diagram, boxes);
  // A line that closes a loop points backwards. Turned around, it leaves every component in the column it is in.
  const along = new Map(nodes.map((n) => [n.id, direction === "TB" ? n.y : n.x]));
  const back = (e: { from: string; to: string }) => along.get(e.from)! > along.get(e.to)!;
  const edges = diagram.edges.map((e) => (back(e) ? { ...e, from: e.to, to: e.from } : e));
  // Each place was rounded, so two of them can be a pixel further apart.
  const stays = (at: Positions) => {
    const moves = nodes.map((n) => ({ x: at.get(n.id)!.x - n.x, y: at.get(n.id)!.y - n.y }));
    return moves.every((m) => Math.abs(m.x - moves[0].x) < 2 && Math.abs(m.y - moves[0].y) < 2);
  };
  return (
    stays(layeredLayout({ nodes, edges, direction, order })) ||
    (canNest(diagram) && SHAPES.some((shape) => stays(nestedLayout({ ...diagram, nodes: boxes }, order, shape))))
  );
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
  const solid = ns.filter((n) => isSolid(n));
  const names = new Map(ns.filter(isGroupNode).map(({ data }) => [data.groupId, data.label]));
  const now = new Map(picked.map((n) => [n.id, n.position]));
  const touching = edges
    .filter((e) => moving.has(e.source) || moving.has(e.target))
    .map((e) => ({ id: e.id, from: e.source, to: e.target, ...e.data }));
  const pos = tidyLayout({
    nodes: picked.map((n) => ({ ...boxOf(n, nodeSize), label: n.data.label })),
    edges: edges.map((e) => ({ from: e.source, to: e.target, label: e.data?.label })),
    direction,
    // The tidied nodes land clear of everything that stays (boundaries, zones and text are backdrops).
    others: solid.filter((n) => !moving.has(n.id)).map((n) => boxOf(n, nodeSize)),
    // Members stay in their boundaries, which must be able to grow to hold them there.
    accept: (p) => fit(p) !== null,
    // Their lines to what stays are seen too, and go around the names of the boundaries.
    picture: (p) => {
      const grown = fit(p);
      return {
        nodes: solid.map((n) => ({ ...boxOf(n, nodeSize), ...p.get(n.id), group: n.data.group })),
        groups: groups.map((g) => ({ ...g, ...grown?.get(g.id), label: names.get(g.id) })),
        edges: keptBends(touching, moves(now, p)),
        direction,
      };
    },
  });
  const grow = pos && fit(pos);
  return pos && grow && { pos, grow };
}
