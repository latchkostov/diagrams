// The sides on which lines leave and enter the cards of a summary, so that fewer of them cross
// (docs/research/fewer-crossings.md). The router's own choice stands unless another one saves a crossing. A side is
// judged by the plain elbow a line would draw from it, and the router checks the result.

import type { Side } from "../../model/types";
import { auditLayout, type Violation } from "../geometry/audit";
import { countCrossings } from "../geometry/crossings";
import { pickSides, SIDES } from "../edges/routing";
import { spreadPorts, type PortEnd } from "../geometry/ports";
import {
  centerOf,
  inflate,
  intersects,
  segmentHitsRect,
  sideNormal,
  union,
  type Point,
  type Rect,
} from "../geometry/rect";
import { ROUTE_PAD, Router, type RouteInput } from "../geometry/router";

export type Sides = { sourceSide: Side; targetSide: Side };

/** With more lines than this, the router's own sides stay: checking others would take too long. */
export const MOST_LINES = 70;
/** What a line through a card, a corner and a length of 4,000 px count for, in crossings. */
const THROUGH = 1;
const BEND = 0.1;
const LENGTH = 1 / 4000;
/** What another pair of sides has to save, so that nothing moves for a little less length. */
const WORTH = 0.5;
const ROUNDS = 3;
/** Searches for a path the router may do to check other sides, over all tries: fewer when each try draws more lines. */
const searchesFor = (lines: number) => 24 - 0.3 * lines;
/** What drawing one line again without a search counts for, in searches. */
const REDRAW = 0.15;
/** Pairs of lines, and of lines and cards, compared at most for the estimates. */
const WORK = 30_000;

interface Way {
  points: Point[];
  cost: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function wayOf(points: Point[], cost: number): Way {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  return {
    points,
    cost,
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
}

/** How often two lines of upright and level stretches cross. */
function crossings(p: Way, q: Way): number {
  if (p.left >= q.right || q.left >= p.right || p.top >= q.bottom || q.top >= p.bottom) return 0;
  let n = 0;
  for (let i = 1; i < p.points.length; i++) {
    const [a, b] = [p.points[i - 1], p.points[i]];
    const level = a.y === b.y;
    for (let j = 1; j < q.points.length; j++) {
      const c = q.points[j - 1];
      const d = q.points[j];
      if (level === (c.y === d.y)) continue;
      const [h, k, v, w] = level ? [a, b, c, d] : [c, d, a, b];
      if ((h.x - v.x) * (k.x - v.x) < 0 && (v.y - h.y) * (w.y - h.y) < 0) n++;
    }
  }
  return n;
}

/**
 * Other sides for some of the `free` lines, by id. They're only taken when the router then draws fewer crossings, with
 * nothing on top of anything it wasn't on before. Work is counted, never timed: the same input gives the same sides
 * everywhere. `router` keeps the paths it found, for the canvas to draw from. Nothing when it wasn't asked.
 */
export function chooseSides(
  input: RouteInput,
  free: ReadonlySet<string>,
  router: Router,
): Map<string, Sides> | undefined {
  const out = new Map<string, Sides>();
  const boxes = new Map(input.nodes.map((n) => [n.id, n.rect]));
  const own = input.edges.filter((l) => l.source !== l.target && boxes.has(l.source) && boxes.has(l.target));
  if (own.length < 2 || own.length > MOST_LINES || !own.some((l) => free.has(l.id))) return undefined;
  const { direction = "LR", groups = [] } = input;
  const usual = own.map((l) => pickSides(boxes.get(l.source)!, boxes.get(l.target)!, { ...l, direction }));
  const sides = [...usual];
  const obstacles = [...boxes.values(), ...groups.map((g) => g.header)];
  const touching = new Map<string, number[]>([...boxes.keys()].map((id) => [id, []]));
  own.forEach((l, i) => (touching.get(l.source)!.push(i), touching.get(l.target)!.push(i)));

  const at = new Map<string, Point>();
  /** Where the lines of these boxes meet them. */
  const spread = (ids: Iterable<string>) => {
    const ends: PortEnd[] = [];
    for (const node of ids)
      for (const i of touching.get(node)!) {
        const { id, source, target } = own[i];
        if (source === node)
          ends.push({ key: `${i}s`, node, side: sides[i].sourceSide, toward: centerOf(boxes.get(target)!), order: id });
        else
          ends.push({ key: `${i}t`, node, side: sides[i].targetSide, toward: centerOf(boxes.get(source)!), order: id });
      }
    for (const [key, port] of spreadPorts(ends, boxes)) at.set(key, port.attachment);
  };
  spread(boxes.keys());

  const near: (Rect[] | undefined)[] = [];
  /** What could be in the way between the two ends of a line. */
  const between = (i: number) => {
    const [s, t] = [boxes.get(own[i].source)!, boxes.get(own[i].target)!];
    const all = inflate(union([s, t])!, ROUTE_PAD);
    return (near[i] ??= obstacles.filter((o) => intersects(o, all)));
  };

  let work = WORK;
  /** The plain line between two sides with one or two turns: the shortest that runs through the fewest cards. */
  const elbow = (i: number, { sourceSide, targetSide }: Sides, limit = Infinity): Way | undefined => {
    const { source, target } = own[i];
    const port = (key: string, box: Rect, side: Side, had: Side) => {
      if (side === had) return at.get(key)!;
      const n = sideNormal[side];
      return { x: box.x + (box.width * (1 + n.x)) / 2, y: box.y + (box.height * (1 + n.y)) / 2 };
    };
    const s = port(`${i}s`, boxes.get(source)!, sourceSide, sides[i].sourceSide);
    const t = port(`${i}t`, boxes.get(target)!, targetSide, sides[i].targetSide);
    const [n, m] = [sideNormal[sourceSide], sideNormal[targetSide]];
    const a = { x: s.x + n.x * ROUTE_PAD, y: s.y + n.y * ROUTE_PAD };
    const b = { x: t.x + m.x * ROUTE_PAD, y: t.y + m.y * ROUTE_PAD };
    const [x, y] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    let best: Way | undefined;
    for (const way of [
      [{ x: a.x, y: b.y }],
      [{ x: b.x, y: a.y }],
      [
        { x, y: a.y },
        { x, y: b.y },
      ],
      [
        { x: a.x, y },
        { x: b.x, y },
      ],
    ]) {
      const all = [s, a, ...way, b, t];
      const points = [s];
      let cost = 0;
      for (let k = 1; k < all.length; k++) {
        const [p, q, r] = [points.at(-1)!, all[k], all[k + 1]];
        if (r && ((p.x === q.x && q.x === r.x) || (p.y === q.y && q.y === r.y))) {
          // Straight on: no corner. Straight back: over its own card.
          if ((q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y) < 0) cost += 3 * THROUGH;
          continue;
        }
        cost += (Math.abs(p.x - q.x) + Math.abs(p.y - q.y)) * LENGTH;
        points.push(q);
      }
      cost += (points.length - 2) * BEND;
      const most = Math.min(limit, best ? best.cost - 1e-9 : Infinity);
      const cards = between(i);
      for (let k = 1; k < points.length && cost < most; k++) {
        work -= cards.length;
        for (const o of cards) if (segmentHitsRect(points[k - 1], points[k], o, 1)) cost += THROUGH;
      }
      if (cost >= most) continue;
      best = wayOf(points, cost);
    }
    return best;
  };
  const drawn = own.map((_, i) => elbow(i, sides[i])!);
  const crossed = (i: number, way: Way, limit = Infinity) => {
    let n = 0;
    work -= drawn.length;
    for (let j = 0; j < drawn.length && n < limit; j++) if (j !== i) n += crossings(way, drawn[j]);
    return n;
  };
  /** The other pairs of sides for line `i` that seem to save something, by what they'd cost. */
  const others = (i: number, now: number): (Sides & { cost: number })[] =>
    SIDES.flatMap((sourceSide) =>
      SIDES.flatMap((targetSide) => {
        if (sourceSide === sides[i].sourceSide && targetSide === sides[i].targetSide) return [];
        const way = elbow(i, { sourceSide, targetSide }, now);
        const cost = way ? way.cost + crossed(i, way, now - way.cost) : now;
        return cost < now - 1e-9 ? [{ sourceSide, targetSide, cost }] : [];
      }),
    ).sort((a, b) => a.cost - b.cost);
  const change = (i: number, { sourceSide, targetSide }: Sides) => {
    sides[i] = { sourceSide, targetSide };
    spread([own[i].source, own[i].target]);
  };

  // First by estimate alone, all lines together.
  const changed = new Set<number>();
  // A line on another side moves the others at both its ends, and each of those is searched again.
  let moves = searchesFor(own.length);
  for (let round = 0, better = true; round < ROUNDS && better; round++) {
    better = false;
    const most = own.map((l, i) => (free.has(l.id) ? crossed(i, drawn[i]) : 0));
    const order = own.flatMap((_, i) => (most[i] ? [i] : [])).sort((a, b) => most[b] - most[a]);
    for (const i of order) {
      const around = new Set([own[i].source, own[i].target].flatMap((id) => touching.get(id)!));
      if (work <= 0 || moves < around.size) continue;
      const now = crossed(i, drawn[i]);
      const [best] = now ? others(i, now + drawn[i].cost - WORTH) : [];
      if (!best) continue;
      change(i, best);
      changed.add(i);
      moves -= around.size;
      for (const k of around) drawn[k] = elbow(k, sides[k])!;
      better = true;
    }
  }
  // Then as the router really draws them: it searches again only for the lines that changed.
  let left = Infinity;
  const route = () => {
    const chosen = new Map(own.map((l, i) => [l.id, sides[i]]));
    // Labels don't change a line's way, and take time to place.
    const edges = input.edges.map((l) => ({ ...l, ...chosen.get(l.id), label: undefined, glyph: undefined }));
    const routes = router.route({ ...input, edges });
    left -= router.lastRouted + own.length * REDRAW;
    const lines = own.map((l) => ({ ...l, points: routes.get(l.id)?.points ?? [] }));
    const nodes = input.nodes.map((n) => ({ id: n.id, rect: n.rect }));
    return {
      lines,
      crossings: countCrossings(lines.map((l) => l.points)),
      wrong: auditLayout({ nodes, edges: lines }),
    };
  };
  const estimated = [...sides];
  usual.forEach((u, i) => (sides[i] = u));
  let least = route();
  if (!least.crossings) return out;
  const key = (v: Violation) => JSON.stringify([v.kind, v.a, v.b]);
  const wrong = new Set(least.wrong.map(key));
  const newlyWrong = (now: typeof least) => now.wrong.filter((v) => !wrong.has(key(v)));
  const accept = (now: typeof least) => {
    if (now.crossings >= least.crossings || newlyWrong(now).length) return false;
    least = now;
    return true;
  };
  // The first drawing is the one the canvas needs anyway.
  left = searchesFor(own.length);
  for (let use = estimated; left > 0 && changed.size;) {
    use.forEach((u, i) => (sides[i] = u));
    const now = route();
    if (accept(now)) break;
    usual.forEach((u, i) => (sides[i] = u));
    // Once more without the lines that ended up on top of something.
    const bad = new Set(newlyWrong(now).flatMap((v) => [v.a, v.b]));
    const next = use.map((u, i) => (bad.has(own[i].id) ? usual[i] : u));
    if (next.every((u, i) => u === use[i])) break;
    use = next;
  }
  // Last, one line at a time against what is really drawn, the most promising first.
  if (left > 0) {
    work = WORK;
    least.lines.forEach(({ points }, i) => (drawn[i] = wayOf(points, 0)));
    spread(boxes.keys());
    const ideas = own.flatMap((l, i) => {
      const now = free.has(l.id) && work > 0 ? crossed(i, drawn[i]) : 0;
      return now ? others(i, now).map((o) => ({ i, o, saves: now - o.cost })) : [];
    });
    ideas.sort((a, b) => b.saves - a.saves);
    for (const { i, o } of ideas) {
      if (left <= 0) break;
      const had = sides[i];
      change(i, o);
      if (!accept(route())) sides[i] = had;
    }
  }
  own.forEach((l, i) => {
    if (sides[i].sourceSide !== usual[i].sourceSide || sides[i].targetSide !== usual[i].targetSide)
      out.set(l.id, sides[i]);
  });
  return out;
}
