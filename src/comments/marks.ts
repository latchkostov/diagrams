import type { ReactFlowState } from "@xyflow/react";
import type { CommentSpot } from "../canvas/comments/panel";
import type { EdgeRoute } from "../canvas/geometry/router";
import { pointAlong } from "../canvas/geometry/path";
import { isSummaryCard } from "../canvas/types";

/** Something to mark: the open threads on one thing or place, or a new comment waiting to be sent. */
export interface MarkItem {
  spot: CommentSpot;
  /** The flow id of what it's on, or its place. */
  on: string | { x: number; y: number };
  threads: readonly string[];
  /** The waiting comment's key. */
  draft?: string;
}

export interface Mark {
  id: string;
  x: number;
  y: number;
  /** More than one thing's: the marker stands for all of them. */
  spots: CommentSpot[];
  threads: string[];
  drafts: string[];
}

/** Markers nearer than this on screen (px) become one. */
export const APART = 32;
/** Below this zoom cards are plain tiles, not much bigger than a marker: a dot on the corner has to do. */
export const DOTS_BELOW = 0.3;
const DOTS_APART = 20;

/**
 * Where a marker points: the end corner of what it's on, just above a connection's middle, or the place. It stands
 * outside that corner, so it covers nothing of the thing: not its description's sign, nor what Checks puts there.
 */
export function markPlace(
  s: Pick<ReactFlowState, "nodeLookup" | "transform">,
  routes: ReadonlyMap<string, EdgeRoute>,
  on: MarkItem["on"],
  rtl: boolean,
): { x: number; y: number } | undefined {
  if (typeof on !== "string") return { x: on.x, y: on.y };
  const n = s.nodeLookup.get(on);
  if (n) {
    const w = n.measured?.width ?? n.width;
    const { x, y } = n.internals.positionAbsolute;
    const zoom = s.transform[2];
    // A collapsed boundary's + is on that corner (12 px of it above the card): the marker goes above that.
    const above = isSummaryCard(n) ? (zoom < DOTS_BELOW ? 19 : 13) / Math.min(1, zoom) : 0;
    return n.hidden || !w ? undefined : { x: rtl ? x : x + w, y: y - above };
  }
  const route = routes.get(on);
  if (!route?.points.length) return undefined;
  const { x, y } = pointAlong(route.points, 0.5).point;
  return { x, y: y - (route.label?.height ?? 0) / 2 - 2 / s.transform[2] };
}

/**
 * The markers to draw at this zoom. The nearer things get on screen, the more of them share one with their count. Each
 * looks only at those around it, so many cost no more each than a few.
 */
export function marks(
  s: Pick<ReactFlowState, "nodeLookup" | "transform">,
  routes: ReadonlyMap<string, EdgeRoute>,
  items: readonly MarkItem[],
  rtl = false,
): Mark[] {
  const zoom = s.transform[2];
  const apart = (zoom < DOTS_BELOW ? DOTS_APART : APART) / zoom;
  const out: Mark[] = [];
  const cells = new Map<string, Mark[]>();
  for (const item of items) {
    const at = markPlace(s, routes, item.on, rtl);
    if (!at) continue;
    const [cx, cy] = [Math.floor(at.x / apart), Math.floor(at.y / apart)];
    let near: Mark | undefined;
    for (let dx = -1; dx <= 1 && !near; dx++)
      for (let dy = -1; dy <= 1 && !near; dy++)
        near = cells.get(`${cx + dx},${cy + dy}`)?.find((m) => Math.hypot(m.x - at.x, m.y - at.y) < apart);
    if (!near) {
      const id = typeof item.on === "string" ? item.on : (item.threads[0] ?? "new");
      near = { id, ...at, spots: [], threads: [], drafts: [] };
      out.push(near);
      const cell = `${cx},${cy}`;
      const list = cells.get(cell);
      if (list) list.push(near);
      else cells.set(cell, [near]);
    }
    near.spots.push(item.spot);
    near.threads.push(...item.threads);
    if (item.draft !== undefined) near.drafts.push(item.draft);
  }
  return out;
}

export interface Size {
  width: number;
  height: number;
}
/** What the open list covers of the pane's sides (its width and margin in comments.css). */
export interface Covered {
  left: number;
  right: number;
}
const LIST = 328;
/** The list stands at the start of the line. A pane too narrow for a conversation beside it counts as free. */
export const coveredBy = (list: boolean, rtl: boolean, pane: number): Covered =>
  !list || pane < LIST + 336 ? { left: 0, right: 0 } : rtl ? { left: 0, right: LIST } : { left: LIST, right: 0 };

/**
 * Where a conversation opens in a pane: beside what it's on, on the side with room (right, left, below, above), else
 * at the pane's right edge. Always wholly inside, and clear of the list.
 */
export function besidePlace(
  anchor: { x: number; y: number; width: number; height: number } | undefined,
  size: Size,
  pane: Size,
  covered: Covered = { left: 0, right: 0 },
  gap = 14,
): { x: number; y: number } {
  const keep = (v: number, max: number, min = 0) => Math.max(min + 8, Math.min(v, max - 8));
  const end = pane.width - covered.right;
  const inside = (x: number) => keep(x, end - size.width, covered.left);
  if (!anchor) return { x: inside(Infinity), y: 8 };
  const right = anchor.x + anchor.width + gap;
  const left = anchor.x - gap - size.width;
  const at = (x: number, y: number) => ({ x: inside(x), y: keep(y, pane.height - size.height) });
  if (right >= covered.left && right + size.width + 8 <= end) return at(right, anchor.y);
  if (left >= covered.left + 8 && left + size.width <= end) return at(left, anchor.y);
  const below = anchor.y + anchor.height + gap;
  if (below + size.height + 8 <= pane.height) return at(anchor.x, below);
  const above = anchor.y - gap - size.height;
  return above >= 8 ? at(anchor.x, above) : at(Infinity, anchor.y);
}
