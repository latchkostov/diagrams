import { SpatialGrid } from "../geometry/spatial";
import { FRAME_CARD_SPACE } from "./frameBounds";
import { intersects, segmentHitsRect, type Rect } from "../geometry/rect";
import { pointAlong } from "../geometry/path";
import { nudgeRoutes } from "../geometry/nudge";
import { routeOrthogonal } from "../geometry/orthogonal";
import type { RouteInput } from "../geometry/router";

export type FrameEnd = "in" | "pinned" | "out";
export type FrameSide = "left" | "right" | "top" | "bottom";
export type Point = { x: number; y: number };
/** A remote node above or below the pane owns that pin row, even when its route detours sideways. */
export function pinAnchor(crossing: Point, side: FrameSide, target: Point, frame: Rect) {
  if (target.y < frame.y) side = "top";
  else if (target.y > frame.y + frame.height) side = "bottom";
  const axis = side === "left" || side === "right" ? "y" : "x";
  const length = axis === "y" ? frame.height : frame.width;
  const point = { ...crossing, [axis]: Math.max(frame[axis], Math.min(target[axis], frame[axis] + length)) };
  if (side === "top") point.y = frame.y;
  if (side === "bottom") point.y = frame.y + frame.height;
  return { point, side };
}
/** One decoration pass shares a finite collision budget and an index of occupied bands.
 * Exhaustion stacks titles above every obstacle, so imports remain linear plus capped search work.
 */
export class TitleBands {
  private obstacles: Rect[] = [];
  private index = new SpatialGrid<Rect>();
  private budget = { remaining: 32_768 };
  private ceiling = Infinity;

  constructor(obstacles: readonly Rect[]) {
    for (const rect of obstacles) this.reserve(rect);
  }

  private reserve(rect: Rect) {
    this.obstacles.push(rect);
    this.index.insert(rect, rect);
    this.ceiling = Math.min(this.ceiling, rect.y);
    return rect;
  }

  place(region: Rect, size: { width: number; height: number }): Rect {
    const top = region.y - size.height - 4;
    const left = region.x + Math.min(10, region.width - size.width - 10);
    const fallback = () => this.reserve({ x: left, y: Math.min(top, this.ceiling - size.height - 4), ...size });
    // Charge row collection/sorting before allocating; never scan an imported prefix after exhaustion.
    this.budget.remaining -= this.obstacles.length * (1 + Math.ceil(Math.log2(this.obstacles.length + 1)));
    if (this.budget.remaining < 0) return fallback();
    const rows = [top, ...this.obstacles.map((r) => r.y - size.height - 4).filter((y) => y < top)].sort(
      (a, b) => b - a,
    );
    for (const y of rows) {
      const hits = this.index.query(
        { x: region.x - size.width - 4, y: y - 2, width: region.width + size.width * 2 + 8, height: size.height + 4 },
        this.budget,
      );
      if (!hits) return fallback();
      const across = hits.map(({ item }) => item).filter((r) => r.y < y + size.height + 2 && r.y + r.height > y - 2);
      this.budget.remaining -= across.length * (1 + Math.ceil(Math.log2(across.length + 1)));
      if (this.budget.remaining < 0) return fallback();
      const xs = [left, ...across.flatMap((r) => [r.x - size.width - 4, r.x + r.width + 4])]
        .filter((x) => x + size.width >= region.x && x <= region.x + region.width)
        .sort((a, b) => Math.abs(a - left) - Math.abs(b - left));
      for (const x of xs) {
        this.budget.remaining -= across.length + 1;
        if (this.budget.remaining < 0) return fallback();
        const box = { x, y, ...size };
        if (!across.some((r) => intersects(inflateTitle(box), r))) return this.reserve(box);
      }
    }
    return fallback();
  }
}

/** Reserve a readable title band above a region, clear of cards, routes and earlier titles. */
export function titleBand(region: Rect, size: { width: number; height: number }, obstacles: readonly Rect[]): Rect {
  return new TitleBands(obstacles).place(region, size);
}
const inflateTitle = (r: Rect): Rect => ({ x: r.x - 2, y: r.y - 2, width: r.width + 4, height: r.height + 4 });
/** Frame-only lanes use screen pixels, independent of the camera's zoom. */
export function frameLanes(
  routes: ReadonlyMap<string, Point[]>,
  blockers: readonly Rect[],
  fixed: ReadonlySet<string> = new Set(),
) {
  return nudgeRoutes(routes, blockers, { separation: 8, tolerance: 8, fixed });
}

/** The main router's solid cards, annotations, captions and boundary headers, in screen pixels. */
export function frameObstacles(input: RouteInput, screen: (p: Point) => Point): Rect[] {
  const rect = (r: Rect): Rect => {
    const a = screen(r),
      b = screen({ x: r.x + r.width, y: r.y + r.height });
    return { ...a, width: b.x - a.x, height: b.y - a.y };
  };
  return [
    ...input.nodes.flatMap((n) => [rect(n.rect), ...(n.extra ? [rect(n.extra)] : [])]),
    ...(input.groups ?? []).map((g) => rect(g.header)),
  ];
}
export const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** Round 6: endpoint state, rather than stroke emphasis, decides every part of an edge. */
export function edgeInFrame(a: FrameEnd, b: FrameEnd, _near: boolean) {
  const inside = a === "in" || b === "in";
  return {
    draw: inside,
    pill: inside && a !== "out" && b !== "out",
    arrow: a === "in" && b === "in",
    particles: inside,
  };
}

export function cullLabel(box: Rect, frame: Rect, inner: Rect): boolean {
  if (!contains(frame, box)) return true;
  const w = Math.max(0, Math.min(box.x + box.width, inner.x + inner.width) - Math.max(box.x, inner.x));
  const h = Math.max(0, Math.min(box.y + box.height, inner.y + inner.height) - Math.max(box.y, inner.y));
  return w * h < (box.width * box.height) / 2;
}

/** The first place a path from a painted node crosses the inner frame. */
export function frameCrossing(
  points: readonly Point[],
  frame: Rect,
  extendEnd = false,
): { point: Point; side: FrameSide } | null {
  if (extendEnd && points.length > 1) {
    const end = points.at(-1)!;
    const before = points.at(-2)!;
    const length = Math.hypot(end.x - before.x, end.y - before.y);
    if (length) {
      const distance = (2 * Math.max(frame.width, frame.height)) / length;
      points = [...points, { x: end.x + (end.x - before.x) * distance, y: end.y + (end.y - before.y) * distance }];
    }
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const candidates: { t: number; point: Point; side: FrameSide }[] = [];
    for (const [side, axis, value] of [
      ["left", "x", frame.x],
      ["right", "x", frame.x + frame.width],
      ["top", "y", frame.y],
      ["bottom", "y", frame.y + frame.height],
    ] as const) {
      const delta = b[axis] - a[axis];
      if (!delta) continue;
      const t = (value - a[axis]) / delta;
      if (t < 0 || t > 1) continue;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (
        p.x >= frame.x - 0.01 &&
        p.x <= frame.x + frame.width + 0.01 &&
        p.y >= frame.y - 0.01 &&
        p.y <= frame.y + frame.height + 0.01
      )
        candidates.push({ t, point: p, side });
    }
    if (candidates.length) {
      const { point, side } = candidates.sort((l, r) => l.t - r.t)[0];
      return { point, side };
    }
  }
  return null;
}

export interface FramePin {
  id: string;
  name: string;
  side: FrameSide;
  crossing: Point;
  width: number;
  spotlit: boolean;
  box: Rect;
}
/** Pins and edge labels share the same occupied screen rectangles. */
function clearFrameBox(box: Rect, inner: Rect, blockers: readonly Rect[]): boolean {
  return contains(inner, box) && !blockers.some((block) => intersects(box, block));
}

export function stackPins(
  pins: readonly Omit<FramePin, "box">[],
  inner: Rect,
  height = 28,
  blockers: readonly Rect[] = [],
): FramePin[] {
  const placed: FramePin[] = [];
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
  for (const pin of pins) {
    const width = Math.min(pin.width, inner.width);
    let x = clamp(pin.crossing.x - width / 2, inner.x, inner.x + inner.width - width);
    let y = clamp(pin.crossing.y - height / 2, inner.y, inner.y + inner.height - height);
    if (pin.side === "left") x = inner.x;
    if (pin.side === "right") x = inner.x + inner.width - width;
    if (pin.side === "top") y = inner.y;
    if (pin.side === "bottom") y = inner.y + inner.height - height;
    const vertical = pin.side === "left" || pin.side === "right";
    const inward =
      pin.side === "top" ? 1 : pin.side === "bottom" ? -1 : y + height / 2 < inner.y + inner.height / 2 ? 1 : -1;
    const occupied = [...blockers, ...placed.map((p) => p.box)];
    // Try the crossing first, then the closest clear spaces along that frame side.
    // Horizontal sides can also stack inward when their whole row is occupied.
    const along = vertical ? "y" : "x";
    const extent = vertical ? height : width;
    const positions = [
      vertical ? y : x,
      inner[along],
      inner[along] + (vertical ? inner.height : inner.width) - extent,
      ...occupied.flatMap((b) => [b[along] - extent - 6, b[along] + (vertical ? b.height : b.width) + 6]),
    ].sort(
      (a, b) =>
        (vertical ? Number((a - y) * inward < 0) - Number((b - y) * inward < 0) : 0) ||
        Math.abs(a - (vertical ? y : x)) - Math.abs(b - (vertical ? y : x)) ||
        (a - b) * -inward,
    );
    const rows = vertical ? 0 : Math.ceil(inner.height / (height + 6));
    let box: Rect | undefined;
    for (let row = 0; row <= rows && !box; row++)
      for (const position of positions) {
        const candidate = { x, y: y + row * (height + 6) * inward, width, height, [along]: position };
        if (clearFrameBox(candidate, inner, occupied)) {
          box = candidate;
          break;
        }
      }
    // An overfull frame must never paint a pin over a card.
    if (box) placed.push({ ...pin, box });
  }
  return placed;
}

/** A separate bottom row: routes stop at its top, above the reserved legend. */
export function pinRow(inner: Rect, height: number): { routes: Rect; row: Rect; top: Rect } {
  return {
    routes: { ...inner, y: inner.y + height + 12, height: Math.max(0, inner.height - 2 * (height + 12)) },
    row: { ...inner, y: inner.y + inner.height - height, height },
    top: { ...inner, height },
  };
}

/** Retain the route up to its first seam, then join the pin orthogonally.
 * No second, diagonal leader: the connection itself owns its endpoint.
 */
export function routeToPin(
  points: readonly Point[],
  frame: Rect,
  pin: FramePin,
  obstacles: readonly Rect[] = [],
): Point[] {
  const kept: Point[] = [];
  for (const point of points) {
    // A painted card's port can be in the seam reserved around the route
    // area. Keep that first endpoint, then turn inward before joining a pin.
    if (kept.length && !contains(frame, { ...point, width: 0, height: 0 })) break;
    kept.push(point);
  }
  if (!kept.length) return [];
  const anchor = { x: pin.box.x + pin.box.width / 2, y: pin.box.y + pin.box.height / 2 };
  if (pin.side === "left") anchor.x = pin.box.x + pin.box.width;
  if (pin.side === "right") anchor.x = pin.box.x;
  if (pin.side === "top") anchor.y = pin.box.y + pin.box.height;
  if (pin.side === "bottom") anchor.y = pin.box.y;
  if (obstacles.length && points.length > 1) {
    const a = points[0],
      b = points[1];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const result = routeOrthogonal({
      source: a,
      sourceDir: Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) },
      target: anchor,
      targetDir:
        pin.side === "left"
          ? { x: 1, y: 0 }
          : pin.side === "right"
            ? { x: -1, y: 0 }
            : pin.side === "top"
              ? { x: 0, y: 1 }
              : { x: 0, y: -1 },
      obstacles,
      pad: 8,
      stub: 16,
    });
    if (result.ok) return result.points;
  }
  const last = kept.at(-1)!;
  // Turn above the bottom row rather than running a trunk through other pins.
  if (pin.side === "bottom")
    return [...kept, { x: last.x, y: frame.y + frame.height }, { x: anchor.x, y: frame.y + frame.height }, anchor];
  if (pin.side === "top") return [...kept, { x: last.x, y: frame.y }, { x: anchor.x, y: frame.y }, anchor];
  return [
    ...kept,
    pin.side === "left" || pin.side === "right" ? { x: anchor.x, y: last.y } : { x: last.x, y: anchor.y },
    anchor,
  ];
}

/** Unretained neighbours stop before the pin rows instead of crossing them. */
export function clipFrameRoute(points: readonly Point[], frame: Rect): Point[] {
  if (!points.length) return [];
  const kept = [points[0]];
  for (const point of points.slice(1)) {
    if (!contains(frame, { ...point, width: 0, height: 0 })) {
      const crossing = frameCrossing([kept.at(-1)!, point], frame);
      if (crossing) kept.push(crossing.point);
      break;
    }
    kept.push(point);
  }
  return kept;
}

/** Screen-space ink for one settled frame. Anchor the grid to the diagram
 * so a pan alone cannot change which cells count against a search limit. */
export class FrameInk {
  private paths = new SpatialGrid<{ id: string; a: Point; b: Point }>();
  private homes = new SpatialGrid<{ id: string; box: Rect }>();
  private blocks = new SpatialGrid<Rect>();
  private solids = new SpatialGrid<Rect>();

  constructor(
    private tx: number,
    private ty: number,
  ) {}

  private local(box: Rect) {
    return { x: box.x - this.tx, y: box.y - this.ty, width: box.width, height: box.height };
  }

  path(id: string, points: readonly Point[]) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      this.paths.insert(
        this.local({
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          width: Math.abs(b.x - a.x),
          height: Math.abs(b.y - a.y),
        }),
        { id, a, b },
      );
    }
  }

  home(id: string, box: Rect) {
    this.homes.insert(this.local(box), { id, box });
  }

  block(box: Rect) {
    this.blocks.insert(this.local(box), box);
  }

  obstacle(box: Rect) {
    this.solids.insert(this.local(box), box);
  }

  // Check the candidate itself, never the entire route between its endpoints.
  // A saturated cell cannot establish clearance. Other slots get a fresh budget.
  private clear<T>(index: SpatialGrid<T>, box: Rect, hit: (item: T) => boolean) {
    const nearby = index.query(this.local(box), { remaining: 256 });
    return !!nearby && !nearby.some(({ item }) => hit(item));
  }

  clearPath(box: Rect, own?: string) {
    return this.clear(this.paths, box, ({ id, a, b }) => id !== own && segmentHitsRect(a, b, box));
  }

  place(id: string, box: Rect, path: readonly Point[], inner: Rect, kind: "enlarged" | "baseline" | "focus") {
    const offHomes = (candidate: Rect) =>
      this.clear(this.homes, candidate, (home) => home.id !== id && intersects(candidate, home.box));
    const clear = (candidate: Rect) => {
      const hits = (r: Rect) => intersects(candidate, r);
      if (!this.clear(this.blocks, candidate, hits)) return false;
      if (kind !== "focus" && !this.clear(this.solids, candidate, hits)) return false;
      return kind !== "enlarged" || (offHomes(candidate) && this.clearPath(candidate, id));
    };
    // Enlarged ink must clear every home. At baseline size, prefer a free
    // slot away from later labels before resorting to the nearest free slot.
    return placeFrameLabel(box, path, inner, [], clear, kind === "enlarged" ? undefined : offHomes);
  }
}

/** Moving along one axis can leave roundoff on the other after projecting through zoom.
 * Keep genuine subpixel offsets, but serialize a stationary axis consistently. */
export function frameLabelTranslation(dx: number, dy: number, zoom: number): string {
  if (Math.abs(dx) <= 0.01 && Math.abs(dy) <= 0.01) return "";
  const pixels = (delta: number) => (Math.abs(delta) < 1e-9 ? 0 : delta / zoom);
  return `${pixels(dx)}px ${pixels(dy)}px`;
}

/**
 * Slide along the edge itself; never move authored data or jump a label onto another route. A label that has
 * to move prefers a slot away from later labels. If none exists, use the nearest clear slot.
 */
export function placeFrameLabel(
  box: Rect,
  points: readonly Point[],
  inner: Rect,
  blockers: readonly Rect[],
  accept: (box: Rect) => boolean = () => true,
  preferred: (box: Rect) => boolean = () => true,
): Rect | null {
  const clear = (r: Rect) => clearFrameBox(r, inner, blockers) && accept(r);
  if (clear(box)) return box;
  if (!points.length) return null;
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  const candidates = Array.from({ length: 15 }, (_, i) => {
    const p = pointAlong(points, 0.15 + i * 0.05).point;
    return {
      x: p.x - box.width / 2,
      y: p.y - box.height / 2,
      width: box.width,
      height: box.height,
      distance: (p.x - cx) ** 2 + (p.y - cy) ** 2,
    };
  }).sort((a, b) => a.distance - b.distance);
  let fallback: Rect | null = null;
  for (const candidate of candidates) {
    if (!clear(candidate)) continue;
    if (preferred(candidate)) return candidate;
    fallback ??= candidate;
  }
  return fallback;
}

export function frameCardBounds(card: Rect): Rect {
  return {
    ...card,
    y: card.y - FRAME_CARD_SPACE.top,
    height: card.height + FRAME_CARD_SPACE.top + FRAME_CARD_SPACE.bottom,
  };
}

export { FRAME_CARD_SPACE, innerFrame, oneHop, fitRectangle, visibleCanvas } from "./frameBounds";
