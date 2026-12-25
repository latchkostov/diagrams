// Chooses between a few finished layouts of the same diagram: the one whose lines cross least
// (docs/research/fewer-crossings.md). A small diagram is routed as the canvas would route it; a bigger one is judged by
// straight lines, which take no time. The first candidate is the layout as it was before orders were searched, and
// nothing is chosen that crosses more often than it does by the same measure.

import { auditLayout, countViolations } from "../canvas/geometry/audit";
import { intersects, type Point, type Rect } from "../canvas/geometry/rect";
import { groupHeaderRect, Router } from "../canvas/geometry/router";
import type { Side } from "../model/types";
import { ORDERS } from "./layerOrder";

export interface Picture {
  nodes: readonly (Rect & { id: string; group?: string })[];
  groups?: readonly (Rect & { id: string; label?: string; group?: string })[];
  edges: readonly { from: string; to: string; sourceSide?: Side; targetSide?: Side }[];
  direction?: "LR" | "TB";
}

/** Lines routed at most to choose one layout, over all candidates: about 8 ms for a command on the canvas. */
export const ROUTED = 64;
/** For a whole file being read, which takes longer anyway and shows nothing before it's done. */
export const ROUTED_ONCE = 130;
/** A crossing is worth this much extra line (px): a layout ten times the size isn't easier to follow. */
const CROSSING = 1500;

const turn = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

/** How often lines cross. Touching at an end isn't crossing. */
export function countCrossings(lines: readonly (readonly Point[])[]): number {
  const parts = lines.flatMap((points, line) =>
    points.slice(1).map((b, i) => {
      const a = points[i];
      return { line, a, b, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x) };
    }),
  );
  parts.sort((p, q) => p.left - q.left);
  let n = 0;
  for (let i = 0; i < parts.length; i++) {
    const { line, a, b, right } = parts[i];
    for (let j = i + 1; j < parts.length && parts[j].left < right; j++) {
      const { a: c, b: d } = parts[j];
      if (parts[j].line === line) continue;
      if (Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) continue;
      if (turn(a, b, c) * turn(a, b, d) < -1e-6 && turn(c, d, a) * turn(c, d, b) < -1e-6) n++;
    }
  }
  return n;
}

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
  const drawn = edges.map((e, i) => ({ ...e, id: `${i}`, source: e.from, target: e.to }));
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

const costOf = (f: Followed) => (f.crossings + f.tangled + f.strangers) * CROSSING + f.length;

/**
 * The best of the layouts `candidates` makes; those that return nothing are out. Straight lines pick the most
 * promising, and the router, when there are few enough lines, has the last word. What is tried depends on how many
 * lines there are, never on the clock: everyone gets the same picture.
 */
export function fewestCrossings<T>(
  candidates: readonly (() => T | null)[],
  picture: (layout: T) => Picture,
  lines: number,
  budget = ROUTED,
): T | null {
  const first = candidates[0]();
  if (lines < 2 && first !== null) return first;
  const others = candidates.slice(1).flatMap((make) => {
    const layout = make();
    return layout === null ? [] : [{ layout, drawn: picture(layout) }];
  });
  if (first === null) return others[0]?.layout ?? null;
  const tries = Math.floor(budget / Math.max(1, lines)) - 1;
  const cheap = others.map((o) => ({ ...o, cost: costOf(follow(o.drawn, false)) })).sort((a, b) => a.cost - b.cost);
  const routed = tries > 0;
  const before = follow(picture(first), routed);
  let [best, least] = [first, costOf(before)];
  for (const { layout, drawn } of routed ? cheap.slice(0, tries) : cheap) {
    const now = follow(drawn, routed);
    if (now.crossings + now.tangled > before.crossings + before.tangled || now.covered > before.covered ||  costOf(now) >= least - 1) continue;
    [best, least] = [layout, costOf(now)];
  }
  return best;
}

/** Every order a layout can be made with: 0 as it was, then the searched ones. */
export const allOrders = (lines: number) => [
  0,
  1,
  ...(lines > ROUTED ? [] : Array.from({ length: ORDERS - 1 }, (_, i) => i + 2)),
];
