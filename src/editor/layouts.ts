// What works out a new layout: Auto-layout's layers and Tidy up's plan. Only those two commands need it, so it is a
// download of its own, fetched once the canvas is idle (layoutCode.ts).

import { memberBoxes } from "../canvas/memberBoxes";
import { planKeep, type Rect } from "../canvas/membership";
import { isGroupNode, type DiagramFlowEdge, type DiagramFlowNode, type FlowNode } from "../canvas/types";
import { isObstacle } from "../canvas/annotations";
import type { Positions } from "./arrange";
import { boxOf, isSolid, type NodeSize } from "./arrangeNodes";
import { groupRects } from "./boundaryEdits";
import { allOrders, fewestCrossings, type Picture } from "./fewestCrossings";
import { layeredLayout } from "./layout";
import { canNest, nestedLayout, SHAPES } from "./nestedLayout";
import { planBoundaryRefits } from "./boundaryFit";
import { estimateCardSize } from "../canvas/nodes/size";
import type { DiagramFile } from "../model/types";
import { tidyLayout } from "./tidy";

/** What the canvas draws once the components are moved: boundaries close up around them, and notes and shapes stay. */
export function pictureOf({ nodes, edges, groups = [], annotations = [], direction }: DiagramFile) {
  const sized = nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));
  const solid = annotations.filter((a) => isObstacle(a.kind));
  return (at: Positions): Picture => {
    const placed = sized.map((n) => ({ ...n, ...at.get(n.id) }));
    const fitted = planBoundaryRefits(groups, [...placed, ...annotations]);
    return {
      nodes: [...placed, ...solid],
      groups: groups.map((g) => ({ ...g, ...fitted.get(g.id) })),
      edges,
      direction,
    };
  };
}

/** Auto-layout: every component in columns along the flow, in the order that makes the fewest lines cross. */
export function autoLayout(diagram: DiagramFile): Positions {
  const { nodes, edges, direction } = diagram;
  const sized = nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));
  const orders = allOrders(edges.length);
  return fewestCrossings<Positions>(
    [
      () => layeredLayout({ nodes, edges, direction }),
      ...orders.map((order) => () => layeredLayout({ nodes, edges, direction, order })),
      ...(canNest(diagram)
        ? SHAPES.flatMap((shape) => orders.map((o) => () => nestedLayout({ ...diagram, nodes: sized }, o, shape)))
        : []),
    ],
    pictureOf(diagram),
  )!;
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
  const touching = edges.filter((e) => moving.has(e.source) || moving.has(e.target));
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
        edges: touching.map((e) => ({ id: e.id, from: e.source, to: e.target, ...e.data })),
        direction,
      };
    },
  });
  const grow = pos && fit(pos);
  return pos && grow && { pos, grow };
}
