// What works out a new layout: Auto-layout's layers and Tidy up's plan. Only those two commands need it, so it is a
// download of its own, fetched once the canvas is idle (layoutCode.ts).

import { memberBoxes } from "../canvas/memberBoxes";
import { planKeep, type Rect } from "../canvas/membership";
import type { DiagramFlowEdge, DiagramFlowNode, FlowNode } from "../canvas/types";
import type { Positions } from "./arrange";
import { boxOf, isSolid, type NodeSize } from "./arrangeNodes";
import { groupRects } from "./boundaryEdits";
import { allOrders, fewestCrossings } from "./fewestCrossings";
import { layeredLayout } from "./layout";
import { canNest, nestedLayout } from "./nestedLayout";
import { planBoundaryRefits } from "./boundaryFit";
import { estimateCardSize } from "../canvas/nodes/size";
import type { DiagramFile } from "../model/types";
import { tidyLayout } from "./tidy";

/** Auto-layout: every component in columns along the flow, in the order that makes the fewest lines cross. */
export function autoLayout(diagram: DiagramFile): Positions {
  const { nodes, edges, groups = [], annotations = [], direction } = diagram;
  const sized = nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));
  const orders = allOrders(edges.length);
  return fewestCrossings<Positions>(
    [
      ...orders.map((order) => () => layeredLayout({ nodes, edges, direction, order })),
      ...(canNest(diagram) ? orders.slice(1).map((o) => () => nestedLayout({ ...diagram, nodes: sized }, o)) : []),
    ],
    (at) => {
      const placed = sized.map((n) => ({ ...n, ...at.get(n.id) }));
      const fitted = planBoundaryRefits(groups, [...placed, ...annotations]);
      return { nodes: placed, groups: groups.map((g) => ({ ...g, ...fitted.get(g.id) })), edges, direction };
    },
    edges.length,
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
