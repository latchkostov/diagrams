// Chooses between a few finished layouts of the same diagram: the one whose lines cross least
// (docs/research/fewer-crossings.md). Straight lines, which take no time, say which are worth a look; what is chosen
// was routed as the canvas routes it. The first candidate is the layout as it was before orders were searched, and
// nothing is chosen that crosses more often than it does or costs more overall. Where that would take too long to
// check, the first stands.

import { auditLayout, countViolations } from "../canvas/geometry/audit";
import { countCrossings } from "../canvas/geometry/crossings";
import { intersects, type Point, type Rect } from "../canvas/geometry/rect";
import { groupHeaderRect, Router } from "../canvas/geometry/router";
import type { Side } from "../model/types";
import { ORDERS } from "./layerOrder";

export interface Picture {
  nodes: readonly (Rect & { id: string; group?: string })[];
  groups?: readonly (Rect & { id: string; label?: string; group?: string })[];
  edges: readonly { id?: string; from: string; to: string; sourceSide?: Side; targetSide?: Side }[];
  direction?: "LR" | "TB";
}

/** Lines routed to choose one layout, over all candidates. A layout is always compared with at least one other. */
export const ROUTED = 400;
/** With more lines than this the layout stays as it was: routing them twice takes too long. */
export const MOST_LINES = 150;
/** With more lines than this only one order is tried. */
const ALL_ORDERS = 64;
/** A crossing is worth this much extra line (px): a layout ten times the size isn't easier to follow. */
const CROSSING = 1500;

export interface Followed {
  crossings: number;
  length: number;
  /** Cards on cards, on notes or on a boundary's name. */
  covered: number;
  /** Lines on top of each other or through a card, where the router found no better way. */
  tangled: number;
  /** Cards that a boundary they aren't in is drawn around: they look like a part of it. */
  strangers: number;
}

/** How easy a picture is to follow, routed or by straight lines from middle to middle. */
export function follow({ nodes, groups = [], edges, direction }: Picture, routed: boolean): Followed {
  const boxes = nodes.map(({ id, x, y, width, height }) => ({ id, rect: { x, y, width, height } }));
  const headers = groups.map((g) => ({ id: g.id, rect: g, header: groupHeaderRect(g, g.label ?? "") }));
  const drawn = edges.map((e, i) => ({ ...e, id: e.id ?? `${i}`, source: e.from, target: e.to }));
  let lines: { id: string; source: string; target: string; points: readonly Point[] }[];
  if (routed) {
    const routes = new Router().route({ nodes: boxes, groups: headers, edges: drawn, direction });
    lines = drawn.flatMap((e) => (routes.has(e.id) ? [{ ...e, points: routes.get(e.id)!.points }] : []));
  } else {
    const middle = new Map(nodes.map((n) => [n.id, { x: n.x + n.width / 2, y: n.y + n.height / 2 }]));
    lines = drawn.flatMap((e) => {
      const [a, b] = [middle.get(e.from), middle.get(e.to)];
      return a && b && a !== b ? [{ ...e, points: [a, b] }] : [];
    });
  }
  const wrong = countViolations(auditLayout({ nodes: boxes, groups: headers, edges: routed ? lines : [] }));
  let length = 0;
  for (const { points } of lines)
    for (let i = 1; i < points.length; i++)
      length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  const parent = new Map(groups.map((g) => [g.id, g.group]));
  let strangers = 0;
  for (const g of groups)
    for (const n of nodes) {
      if (!intersects(n, g)) continue;
      let at = n.group;
      for (let i = 0; at !== undefined && at !== g.id && i < groups.length; i++) at = parent.get(at);
      if (at !== g.id) strangers++;
    }
  return {
    strangers,
    crossings: countCrossings(lines.map((l) => l.points)),
    length,
    covered: wrong["node-node"] + wrong["header-node"],
    tangled: wrong["edge-node"] + wrong["edge-overlap"],
  };
}

export const costOf = (f: Followed) => (f.crossings + f.tangled + f.strangers) * CROSSING + f.length;

/**
 * The best of the layouts `candidates` makes, or nothing when there is no room for the first. Straight lines pick the
 * most promising, and the router has the last word. What is tried depends on how many lines there are, never on the
 * clock: everyone gets the same picture.
 */
export function fewestCrossings<T>(candidates: readonly (() => T | null)[], picture: (layout: T) => Picture): T | null {
  const first = candidates[0]();
  if (first === null) return first;
  const start = picture(first);
  const lines = start.edges.length;
  if (lines < 2 || lines > MOST_LINES) return first;
  const others = candidates.slice(1).flatMap((make) => {
    const layout = make();
    if (layout === null) return [];
    const drawn = picture(layout);
    return [{ layout, drawn, cost: costOf(follow(drawn, false)) }];
  });
  others.sort((a, b) => a.cost - b.cost);
  const before = follow(start, true);
  let [best, least] = [first, costOf(before)];
  for (const { layout, drawn } of others.slice(0, Math.max(1, Math.floor(ROUTED / lines) - 1))) {
    const now = follow(drawn, true);
    if (
      now.crossings + now.tangled > before.crossings + before.tangled ||
      now.covered > before.covered ||
      costOf(now) >= least - 1
    )
      continue;
    [best, least] = [layout, costOf(now)];
  }
  return best;
}

/** Every order a layout can be made with: 0 as it was, then the searched ones. */
export const allOrders = (lines: number) => [
  0,
  1,
  ...(lines > ALL_ORDERS ? [] : Array.from({ length: ORDERS - 1 }, (_, i) => i + 2)),
];
