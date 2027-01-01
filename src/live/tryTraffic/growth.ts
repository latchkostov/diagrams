// Whether what waits somewhere keeps growing, for Try it in the simulation: from how much waited each time it was read.

/** One reading, in dots: what waited, and what had been handled there by then. */
export interface Waiting {
  at: number;
  waiting: number;
  handled: number;
}
export interface Growth {
  /** It grew all through the time that is judged. If not, it only began to, and never came down again. */
  whole: boolean;
  /** When it began to grow, simulated ms. */
  atMs: number;
  /** What waited at the end. */
  waiting: number;
}

/** The time that is judged, in so many parts: it has to grow in each. */
const PARTS = 4;
/** In a part it has to grow by more than this share of what was handled meanwhile, and by more than a few in all. */
const GROWS = 0.02;
const FEW = 3;
/** How often to read it, so each part has readings enough. Simulated ms, in the engine's own steps of 10. */
export const steps = (fromMs: number, endMs: number) =>
  Math.max(10, Math.floor((endMs - fromMs) / PARTS / 8 / 10) * 10);

/**
 * Goes back from the end, part by part. What counts is the least that waited from a part's start to the end: a peak that
 * is worked off, and a level that only goes up and down, leave that as it was. `all` can go on after `endMs`, when
 * nothing more is sent. Undefined: it isn't growing at the end.
 */
export function growthOf(all: readonly Waiting[], fromMs: number, endMs: number): Growth | undefined {
  const readings = all.filter((r) => r.at <= endMs);
  const part = (endMs - fromMs) / PARTS;
  const end = readings.at(-1);
  if (!(part > 0) || !end) return undefined;
  /** The least that waited after a moment, and what had been handled by then. */
  const after = (ms: number) => ({
    least: readings.reduce((least, r) => (r.at > ms || r === end ? Math.min(least, r.waiting) : least), Infinity),
    handled: readings.reduce((handled, r) => (r.at <= ms ? r.handled : handled), 0),
  });
  // Half a part for the last step: it still has to grow at the very end.
  let later = after(endMs - part / 2);
  const now = later.least;
  let steps = 0;
  for (let back = 1; ; back++) {
    const earlier = after(endMs - back * part);
    if (!(later.least - earlier.least > GROWS * (later.handled - earlier.handled))) break;
    steps++;
    later = earlier;
    if (endMs - back * part <= 0) break;
  }
  if (!steps || now - later.least <= FEW) return undefined;
  const began = readings.reduce((at, r, i) => (r.waiting <= later.least ? i : at), 0);
  const whole = steps >= PARTS;
  // It was as high before and came down again, or did so in what was played after: that is a peak, worked off.
  const peak =
    readings.slice(0, began).some((r) => r.waiting >= end.waiting) ||
    all.some((r) => r.at > endMs && r.waiting <= later.least + FEW);
  if (!whole && peak) return undefined;
  return { whole, atMs: readings[began].at, waiting: end.waiting };
}
