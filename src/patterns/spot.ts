// Where a pattern goes among what is drawn: the canvas (./place.ts) and agents' edits (src/ai/place.ts) ask it.

import { growToHold, growthBlocked, type MemberBox, type Rect } from "../canvas/membership";
import { boundsOf, findClearTranslation, FLOW_GAP, overlaps, pastAll, type Box } from "../canvas/placement";

/** Room kept around a pattern (flow px): more than a copy's, since it reads as one thing. */
const MARGIN = 30;

/** The boundaries grown to hold `unit`, from `home` outwards; null when one would reach something that isn't its own. */
function hold(home: string, unit: Rect, groups: readonly MemberBox[], members: readonly MemberBox[]) {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const grown = new Map<string, Rect>();
  let inside = unit;
  for (let id: string | undefined = home; id; id = byId.get(id)?.group) {
    const g = byId.get(id);
    if (!g || grown.has(id)) break;
    const rect = growToHold(g, inside);
    if (!rect) break;
    if (growthBlocked(g, rect, groups, members, grown)) return null;
    grown.set(id, rect);
    inside = rect;
  }
  return grown;
}

/** Every boundary around `home`, itself included. */
function around(home: string, groups: readonly { id: string; group?: string }[]) {
  const ids = new Set<string>();
  for (let id: string | undefined = home; id && !ids.has(id); id = groups.find((g) => g.id === id)?.group) ids.add(id);
  return ids;
}

/** What is there: boundaries, cards with the boundary they're in, and everything that can't be covered. */
export interface Surroundings {
  groups: readonly MemberBox[];
  members: readonly MemberBox[];
  solid: readonly Box[];
}
/** How far it moves, the boundary it goes into and what has to grow for that. */
export interface Spot {
  by: { x: number; y: number };
  home?: string;
  grown?: Map<string, Rect>;
}
/**
 * How far the pattern's `boxes` move, together, from where they're wanted, and the boundary they end up in. In `home`
 * when it, or it grown, can hold the whole pattern; else clear of every boundary. Never on anything, never half in.
 */
export function locate(
  boxes: readonly Box[],
  home: string | undefined,
  { groups, members, solid }: Surroundings,
): Spot {
  const unit = boundsOf(boxes)!;
  if (home) {
    const own = around(home, groups);
    const holds: { grown?: Map<string, Rect> | null } = {};
    const by = findClearTranslation(boxes, [...solid, ...groups.filter((g) => !own.has(g.id))], {
      margin: MARGIN,
      accept: (d) => {
        const at = { ...unit, x: unit.x + d.x, y: unit.y + d.y };
        // Right beside or in it: a boundary doesn't stretch across empty canvas to reach a pattern.
        const box = groups.find((g) => g.id === home)!;
        const reach = {
          x: box.x - FLOW_GAP,
          y: box.y - FLOW_GAP,
          width: box.width + FLOW_GAP * 2,
          height: box.height + FLOW_GAP * 2,
        };
        return overlaps(at, reach) && !!(holds.grown = hold(home, at, groups, members));
      },
    });
    if (by && holds.grown) return { by, home, grown: holds.grown };
  }
  const others = [...solid, ...groups];
  const by = findClearTranslation(boxes, others, { margin: MARGIN, step: 40 });
  if (by) return { by };
  const past = pastAll(unit, others);
  return { by: { x: Math.ceil(past.x / 10) * 10, y: 0 } };
}
