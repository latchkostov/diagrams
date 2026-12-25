// How easy a drawn diagram is to follow, in numbers: crossings first, then crowded sides, bends and length, and lines
// through cards or labels. Used by the measurements in docs/research/fewer-crossings.md and by the property tests.
import type { InternalNode } from "@xyflow/react";
import { toFlow } from "../../canvas/convert";
import { routeInputFromStore } from "../../canvas/edges/useEdgeRoute";
import { auditLayout, countViolations } from "../../canvas/geometry/audit";
import { countCrossings } from "../../canvas/geometry/crossings";
import { segmentHitsRect, type Rect } from "../../canvas/geometry/rect";
import { Router, type RouteInput, type RouteResult } from "../../canvas/geometry/router";
import * as geometry from "../../canvas/geometry/shaped";
import { createProjection } from "../../canvas/summary/project";
import type { DiagramFlowEdge, FlowNode } from "../../canvas/types";
import type { DiagramFile } from "../../model/types";

export interface Drawn {
  crossings: number;
  /** Line ends on a side with so many others that they stand closer together than the router's 14 px. */
  crowded: number;
  bends: number;
  length: number;
  throughCards: number;
  throughLabels: number;
  /** Two lines on top of each other, labels on labels, cards on cards: everything the overlap audit finds. */
  overlaps: number;
}

export function measureRoutes(input: RouteInput, routes: RouteResult): Drawn {
  const edges = input.edges.flatMap((e) => {
    const r = routes.get(e.id);
    return r ? [{ id: e.id, source: e.source, target: e.target, points: r.points }] : [];
  });
  const labels = edges.flatMap((e) => {
    const l = routes.get(e.id)!.label;
    const rect = l && { x: l.x - l.width / 2, y: l.y - l.height / 2, width: l.width, height: l.height };
    return rect ? [{ id: e.id, rect }] : [];
  });
  const found = countViolations(
    auditLayout({
      nodes: input.nodes.map((n) => ({ id: n.id, rect: n.rect as Rect })),
      groups: input.groups?.map((g) => ({ id: g.id, header: g.header })),
      edges,
      labels,
    }),
  );
  const sides = new Map<string, { ends: number; room: number }>();
  const rects = new Map(input.nodes.map((n) => [n.id, n.rect]));
  for (const e of edges) {
    const r = routes.get(e.id)!;
    for (const [node, side] of [
      [e.source, r.sourceSide],
      [e.target, r.targetSide],
    ] as const) {
      const rect = rects.get(node)!;
      const at = sides.get(`${node} ${side}`) ?? {
        ends: 0,
        room: Math.floor(((side === "left" || side === "right" ? rect.height : rect.width) - 20) / 14) + 1,
      };
      at.ends++;
      sides.set(`${node} ${side}`, at);
    }
  }
  let length = 0;
  for (const { points } of edges)
    for (let i = 1; i < points.length; i++)
      length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  let throughLabels = 0;
  for (const l of labels)
    for (const e of edges)
      if (e.id !== l.id && e.points.some((p, i) => i > 0 && segmentHitsRect(e.points[i - 1], p, l.rect, 1)))
        throughLabels++;
  const { "edge-node": throughCards, ...rest } = found;
  return {
    crossings: countCrossings(edges.map((e) => e.points)),
    crowded: [...sides.values()].reduce((n, s) => n + Math.max(0, s.ends - s.room), 0),
    bends: edges.reduce((n, e) => n + Math.max(0, e.points.length - 2), 0),
    length: Math.round(length),
    throughCards,
    throughLabels,
    overlaps: Object.values(rest).reduce((a, b) => a + b, 0),
  };
}

/** What the canvas routes for these nodes and lines, with estimated card sizes. */
export function canvasInput(
  nodes: readonly FlowNode[],
  edges: readonly DiagramFlowEdge[],
  direction: "LR" | "TB",
): RouteInput {
  const internal = nodes.map((n) => ({ ...n, internals: { positionAbsolute: n.position } }));
  const input = routeInputFromStore(internal as unknown as InternalNode<FlowNode>[], edges, {
    style: "smoothstep",
    direction,
  });
  return { ...input, geometry };
}

export function measureFlow(nodes: readonly FlowNode[], edges: readonly DiagramFlowEdge[], direction: "LR" | "TB") {
  const input = canvasInput(nodes, edges, direction);
  return measureRoutes(input, new Router().route(input));
}

/** A diagram as the canvas draws it, with these boundaries collapsed. */
export function measureDiagram(d: DiagramFile, collapsed: readonly string[] = []): Drawn {
  const { nodes, edges } = toFlow(d);
  const direction = d.direction ?? "LR";
  const s = collapsed.length
    ? createProjection()(nodes, edges, new Set(collapsed), direction, undefined, { captions: false })
    : undefined;
  return measureFlow(s?.nodes ?? nodes, s?.edges ?? edges, direction);
}
