// Whether what waits somewhere keeps growing, for Try it in the simulation: from how much waited each time it was read.

/** One reading, in dots: what waited, and what had been handled there by then. */
export interface Waiting {
  at: number;
  waiting: number;
  handled: number;
}
/** grows: all through the time that is judged. rises: it did grow, and isn't being worked off: it may go on. */
export type Trend = { how: "grows"; atMs: number; waiting: number } | { how: "rises" } | undefined;

/** The time that is judged, in so many parts: it has to grow in each. */
const PARTS = 4;
/** In a part it has to grow by more than one, and this share of what was handled meanwhile; by more than a few in all. */
const GROWS = 0.02;
const FEW = 3;
/** How often to read it, so each part has readings enough. Simulated ms, in the engine's own steps of 10. */
export const steps = (fromMs: number, endMs: number) =>
  Math.max(10, Math.floor((endMs - fromMs) / PARTS / 16 / 10) * 10);

/**
 * Compares the least that waited in each part with the part before, so what only goes up and down doesn't count. `all`
 * goes on after `endMs`, when nothing more is sent, to the end of the run. Undefined: no more waits than when it began, or
 * it's being worked off.
 */
export function trendOf(all: readonly Waiting[], fromMs: number, endMs: number): Trend {
  const part = (endMs - fromMs) / PARTS;
  const within = (fromMs: number, toMs: number) => all.filter((r) => r.at > fromMs && r.at <= toMs);
  const most = (toMs: number) => Math.max(0, ...within(-1, toMs).map((r) => r.waiting));
  /** The least that waited in a part, counted back from the end, and what had been handled when it began. */
  const at = (back: number) => {
    const those = within(endMs - (back + 1) * part, endMs - back * part);
    return { least: Math.min(...those.map((r) => r.waiting)), handled: those[0]?.handled ?? 0 };
  };
  let grown = 0;
  for (let later = at(0); part > 0 && endMs - (grown + 1) * part > 0; grown++) {
    const earlier = at(grown + 1);
    if (!(later.least - earlier.least > 1 + GROWS * (later.handled - earlier.handled))) break;
    later = earlier;
  }
  const end = within(-1, endMs).at(-1)!;
  const { least } = at(grown);
  const began = all.reduce((at, r) => (r.at <= endMs && r.waiting <= least ? r.at : at), 0);
  // It has to go on to the very end: to more than there ever was.
  if (grown >= PARTS - 1 && end.waiting - least > FEW && most(endMs) > most(endMs - part / 4))
    return { how: "grows", atMs: began, waiting: end.waiting };
  const before = part > 0 ? most(endMs - part) : 0;
  // Less than that, but since before the last part, and not going down: it may be slow. Only the last part is a peak,
  // and what comes after shows whether that is worked off.
  const [last, previous, first] = [0, 1, PARTS - 1].map((back) => at(back).least);
  const rising = last - first > 1 && previous > first && last >= previous - 1;
  return !rising && all.at(-1)!.waiting <= before + FEW ? undefined : { how: "rises" };
}
