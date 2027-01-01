// Chooses between a few finished layouts of the same diagram: the one whose lines cross least
// (docs/research/fewer-crossings.md). Straight lines, which take no time, say which are worth a look; what is chosen
// was routed as the canvas routes it. The first candidate is the layout as it was before orders were searched, or one of
// Auto-layout's own that is on the canvas already. Nothing is chosen that crosses more often than it does or costs more
// overall. Where that would take too long to check, the first stands.

import { auditLayout, countViolations } from "../canvas/geometry/audit";
import { countCrossings } from "../canvas/geometry/crossings";
import { intersects, union, type Point, type Rect } from "../canvas/geometry/rect";
import { groupHeaderRect, Router } from "../canvas/geometry/router";
import type { Side } from "../model/types";
import { ORDERS } from "./layerOrder";

export interface Picture {
  nodes: readonly (Rect & { id: string; group?: string })[];
  groups?: readonly (Rect & { id: string; label?: string; group?: string })[];
  edges: readonly {
    id?: string;
    from: string;
    to: string;
    sourceSide?: Side;
    targetSide?: Side;
    /** The bends it keeps in this picture (`keptBends`): the line runs through them, and isn't routed. */
    waypoints?: readonly Point[];
  }[];
  direction?: "LR" | "TB";
}

/** Lines routed to choose one layout, over all candidates. A layout is always compared with at least one other. */
export const ROUTED = 400;
/** With more lines, or more components, than this the layout stays as it was: checking another takes too long. */
export const MOST = 150;
export const tooMany = (lines: number, boxes: number) => lines > MOST || boxes > MOST;
/** With more lines than this only one order is tried. */
const ALL_ORDERS = 64;
/** A crossing, and anything else that counts like one, is worth this much extra line (px): a layout ten times the size isn't easier to follow. */
const CROSSING = 1500;
/**
 * The zoom above which the overview names every component (canvas/chipLayout.ts). At 0.4 the 360 px from one column to
 * the next leave a chip 100 px for its name, 16 letters; at 0.35 names get shorter and chips start to overlap.
 */
export const READABLE = 0.4;

/** The zoom at which all of it fits an ordinary laptop's canvas, 1440 x 800 less the room `FIT` leaves around it. */
export const fitZoom = (width: number, height: number) =>
  Math.min((1440 - 32 - 40) / Math.max(1, width), (800 - 32 - 72) / Math.max(1, height));

export interface Followed {
  crossings: number;
  length: number;
  /** Cards on cards, on notes or on a boundary's name. */
  covered: number;
  /** Lines on top of each other or through a card, where the router found no better way. */
  tangled: number;
  /** Cards that a boundary they aren't in is drawn around: they look like a part of it. */
  strangers: number;
  /**
   * About how many names are cut short or covered when all of it is on the screen. Measured over the examples, that is
   * 6 % of them at 0.35, 40 % at 0.3, 70 % at 0.25 and all at 0.2, which this follows closely enough.
   */
  unread: number;
}

/** A line's bends in a new layout: a layout command removes them where either end moves (routeCarry.ts). */
export const keptBends = <E extends { from: string; to: string; waypoints?: readonly Point[] }>(
  edges: readonly E[],
  moved: (id: string) => boolean,
): E[] => edges.map((e) => (e.waypoints && (moved(e.from) || moved(e.to)) ? { ...e, waypoints: undefined } : e));

/** How easy a picture is to follow, routed or by straight lines from middle to middle. */
export function follow({ nodes, groups = [], edges, direction }: Picture, routed: boolean): Followed {
  const boxes = nodes.map(({ id, x, y, width, height }) => ({ id, rect: { x, y, width, height } }));
  const headers = groups.map((g) => ({ id: g.id, rect: g, header: groupHeaderRect(g, g.label ?? "") }));
  const middle = new Map(nodes.map((n) => [n.id, { x: n.x + n.width / 2, y: n.y + n.height / 2 }]));
  const drawn = edges.map((e, i) => ({ id: e.id ?? `${i}`, source: e.from, target: e.to, bends: e.waypoints ?? [] }));
  // Only what a route depends on: a label takes time to place, and the router leaves out what has bends.
  const toRoute = edges.flatMap(({ sourceSide, targetSide }, i) =>
    drawn[i].bends.length ? [] : [{ ...drawn[i], sourceSide, targetSide }],
  );
  const routes = routed && new Router().route({ nodes: boxes, groups: headers, edges: toRoute, direction });
  const lines = drawn.flatMap(({ bends, ...e }) => {
    const [a, b] = [middle.get(e.source), middle.get(e.target)];
    if (!a || !b) return [];
    if (routes && !bends.length) return routes.has(e.id) ? [{ ...e, points: routes.get(e.id)!.points }] : [];
    return a === b && !bends.length ? [] : [{ ...e, points: [a, ...bends, b] }];
  });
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
  const all = union([...nodes, ...groups]);
  return {
    strangers,
    unread: all ? nodes.length * Math.max(0, READABLE / fitZoom(all.width, all.height) - 1) : 0,
    crossings: countCrossings(lines.map((l) => l.points)),
    length,
    covered: wrong["node-node"] + wrong["header-node"],
    tangled: wrong["edge-node"] + wrong["edge-overlap"],
  };
}

export const costOf = (f: Followed) => (f.crossings + f.tangled + f.strangers + f.unread) * CROSSING + f.length;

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
  if (lines < 2 || tooMany(lines, start.nodes.length)) return first;
  const plain = follow(start, false);
  // Orders and shapes often come out the same. Each layout is tried once, so copies don't use up the lines to route.
  const places = (p: Picture) => JSON.stringify(p.nodes.map((n) => [n.id, n.x, n.y]));
  const seen = new Set([places(start)]);
  const others = candidates.slice(1).flatMap((make) => {
    const layout = make();
    if (layout === null) return [];
    const drawn = picture(layout);
    const own = places(drawn);
    if (seen.has(own)) return [];
    seen.add(own);
    const straight = follow(drawn, false);
    // One that crosses more often even with straight lines is hardly ever taken, so it is looked at last.
    return [{ layout, drawn, more: Number(straight.crossings > plain.crossings), cost: costOf(straight) }];
  });
  others.sort((a, b) => a.more - b.more || a.cost - b.cost);
  const before = follow(start, true);
  let [best, cost] = [first, costOf(before)];
  for (const { layout, drawn } of others.slice(0, Math.max(1, Math.floor(ROUTED / lines) - 1))) {
    const now = follow(drawn, true);
    if (
      now.crossings + now.tangled > before.crossings + before.tangled ||
      now.covered > before.covered ||
      costOf(now) >= cost - 1
    )
      continue;
    [best, cost] = [layout, costOf(now)];
  }
  return best;
}

/** The searched orders a layout can be made with: what comes first for a candidate is the layout without one. */
export const allOrders = (lines: number) => (lines > ALL_ORDERS ? ORDERS.slice(0, 1) : ORDERS);
