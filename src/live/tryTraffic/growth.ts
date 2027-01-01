// Whether work piles up, for Try it in the simulation: from how much there was each time it was read.

/** One reading, in dots: how much there was, and all that had been sent by then. */
export interface Amount {
  at: number;
  left: number;
  sent: number;
}

/** The time that is judged, in so many parts: what piles up grows in each. */
const PARTS = 4;
/** With fewer dots than this, it may be anything. */
export const FEW = 3;
/** How often to read it, so each part has readings enough. Simulated ms, in the engine's own steps of 10. */
export const steps = (fromMs: number, endMs: number) =>
  Math.max(10, Math.floor((endMs - fromMs) / PARTS / 16 / 10) * 10);

const most = (all: readonly Amount[], from: number, to: number) =>
  all.reduce((max, r) => (r.at >= from && r.at <= to ? Math.max(max, r.left) : max), 0);

/** Whether there was no more at the end than in the middle, for as much as was sent. `slack`: how much it varies anyway. */
export function isSteady(
  all: readonly Amount[],
  fromMs: number,
  endMs: number,
  slack: (usual: number) => number = () => 0,
): boolean {
  const [a, b] = [0.25, 0.75].map((share) => fromMs + (endMs - fromMs) * share);
  const sentBy = (ms: number) => all.reduce((sent, r) => (r.at <= ms ? r.sent : sent), 0);
  const [middle, last] = [sentBy(b) - sentBy(a), sentBy(endMs) - sentBy(b)];
  const usual = most(all, a, b) * (middle ? Math.max(1, (2 * last) / middle) : 1);
  return most(all, b, endMs) <= usual + FEW + slack(usual);
}

/** It grew from so much, before the time that is judged too, and whether there was about as much of it as ever when the traffic ended. */
interface Growth {
  first: number;
  on: boolean;
}

/** Undefined: the least of it wasn't higher in each part than in the part before. */
export function growth(all: readonly Amount[], fromMs: number, endMs: number): Growth | undefined {
  const part = (endMs - fromMs) / PARTS;
  if (!(part > 0)) return undefined;
  const least = Array.from({ length: PARTS }, () => Infinity);
  let end = 0;
  for (const { at, left } of all) {
    if (at > endMs) break;
    end = left;
    if (at <= fromMs) continue;
    const i = Math.min(PARTS - 1, Math.ceil((at - fromMs) / part) - 1);
    least[i] = Math.min(least[i], left);
  }
  if (least.some((low, i) => i && low <= least[i - 1]) || end <= least[0] + FEW) return undefined;
  // It may have begun long before: as far back as each part had less than the next.
  let first = least[0];
  for (let to = fromMs; to > 0; to -= part) {
    const before = all.reduce((low, r) => (r.at > to - part && r.at <= to ? Math.min(low, r.left) : low), Infinity);
    if (!(before < first)) break;
    first = before;
  }
  return { first, on: end >= most(all, 0, endMs) - FEW };
}

/** What waited somewhere, each time that changed. */
export type Changes = { at: number; left: number }[];
/** How much it was at a moment. */
export const leftAt = (changes: Changes, ms: number) => changes.reduce((left, c) => (c.at <= ms ? c.left : left), 0);
/** Since when it was more than that, up to a moment. */
export function aboveSince(changes: Changes, level: number, endMs: number): number {
  let since = 0;
  let above = false;
  for (const { at, left } of changes) {
    if (at > endMs) break;
    if (left > level && !above) since = at;
    above = left > level;
  }
  return since;
}
