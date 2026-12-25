import type { ReactFlowState } from "@xyflow/react";
import type { CommentSpot } from "../canvas/comments/panel";
import type { EdgeRoute } from "../canvas/geometry/router";
import { pointAlong } from "../canvas/geometry/path";

/** Something to mark: the open threads on one thing or place, or a new comment waiting to be sent. */
export interface MarkItem {
  spot: CommentSpot;
  /** The flow id of what it's on, or its place. */
  on: string | { x: number; y: number };
  threads: readonly string[];
  draft?: boolean;
}

export interface Mark {
  id: string;
  x: number;
  y: number;
  /** More than one thing's: the marker stands for all of them. */
  spots: readonly CommentSpot[];
  threads: readonly string[];
  draft: boolean;
}

/** Markers nearer than this on screen (px) become one. */
export const APART = 32;

/** Where a thing's marker goes: the top corner of what it's on, just above a connection's middle, or the place. */
export function markPlace(
  s: Pick<ReactFlowState, "nodeLookup" | "transform">,
  routes: ReadonlyMap<string, EdgeRoute>,
  on: MarkItem["on"],
): { x: number; y: number } | undefined {
  if (typeof on !== "string") return on;
  const n = s.nodeLookup.get(on);
  if (n) {
    const w = n.measured?.width ?? n.width;
    return n.hidden || !w ? undefined : { x: n.internals.positionAbsolute.x + w, y: n.internals.positionAbsolute.y };
  }
  const route = routes.get(on);
  if (!route?.points.length) return undefined;
  const { x, y } = pointAlong(route.points, 0.5).point;
  return { x, y: y - (route.label?.height ?? 0) / 2 - 14 / s.transform[2] };
}

/** The markers to draw at this zoom. The nearer things get on screen, the more of them share one with their count. */
export function marks(
  s: Pick<ReactFlowState, "nodeLookup" | "transform">,
  routes: ReadonlyMap<string, EdgeRoute>,
  items: readonly MarkItem[],
): Mark[] {
  const zoom = s.transform[2];
  const out: Mark[] = [];
  const placed = items
    .flatMap((item) => {
      const at = markPlace(s, routes, item.on);
      return at ? [{ ...at, item }] : [];
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  for (const { x, y, item } of placed) {
    const near = out.find((m) => Math.hypot(m.x - x, m.y - y) * zoom < APART);
    if (near) {
      near.spots = [...near.spots, item.spot];
      near.threads = [...near.threads, ...item.threads];
      near.draft = near.draft && !!item.draft;
    } else {
      const id = typeof item.on === "string" ? item.on : (item.threads[0] ?? "new");
      out.push({ id, x, y, spots: [item.spot], threads: item.threads, draft: !!item.draft });
    }
  }
  return out;
}

export const sameMarks = (a: readonly Mark[], b: readonly Mark[]) =>
  a.length === b.length &&
  a.every((m, i) => {
    const o = b[i];
    return (
      m.id === o.id &&
      m.x === o.x &&
      m.y === o.y &&
      m.draft === o.draft &&
      m.spots.length === o.spots.length &&
      m.threads.length === o.threads.length &&
      m.threads.every((t, j) => t === o.threads[j])
    );
  });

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
