import type { LossProvenance } from "./types";
import type { Message, Node } from "./engine/model";

/**
 * Who can still answer for work dropped further down (docs/SIMULATION.md, "Fallbacks"). A caller's work has one
 * cover for the requests it sends under a fallback, and every message below them carries it. The cover outlives the
 * call, so work that drops after its caller moved on still finds out how that caller ended:
 * - the caller's own work completes: nobody lost what dropped below it;
 * - it fails: its losses go to the cover it was sent under itself, and without one they are lost.
 * Each request of a fetch several readers share has a cover of its own, which passes its losses to every reader: they
 * count as lost unless all of them were answered. Plain data, so checkpoints copy it with the messages that share it.
 */
export interface Cover {
  /** The covers its losses go to when it can't answer for them. Undefined entries answer for nothing. */
  up: (Cover | undefined)[];
  /** Whether the work completed; undefined while it runs. */
  done?: boolean;
  /** Dropped below, waiting for `done`. */
  losses: Loss[];
}

/** One dropped (or, with no dots, refused) message. */
export interface Loss {
  node: Node;
  message: Message;
  dots: number;
  /** Set once it is lost, whatever other readers of a shared fetch are answered later. */
  lost?: true;
  /** Covers that still have to answer for it. */
  claims: number;
  /** Counted in its node's `undecided` until its fate is known. */
  undecided?: true;
  outage?: boolean;
  timeoutOrigin?: string;
  report?: LossProvenance;
  /** Turned away, not dropped: how much, for a run that is told when a caller answered for it. */
  refused?: number;
}

type Decide = (loss: Loss, lost: boolean) => void;

/** Offers a loss to a cover, following those already decided. `decide` runs once per loss, now or when they settle. */
export function claim(loss: Loss, cover: Cover | undefined, decide: Decide): void {
  if (loss.lost) return;
  if (!cover || (cover.done === false && !cover.up.length)) {
    loss.lost = true;
    decide(loss, true);
  } else if (cover.done === undefined) cover.losses.push(loss);
  else if (cover.done) {
    if (--loss.claims === 0) decide(loss, false);
  } else {
    loss.claims += cover.up.length - 1;
    for (const next of cover.up) claim(loss, next, decide);
  }
}

/** Whether losses offered to `cover` could still come to `fetch`. A cover whose work completed passes nothing on. */
function leadsTo(cover: Cover, fetch: Cover, seen = new Set<Cover>()): boolean {
  if (cover === fetch) return true;
  if (cover.done || seen.has(cover)) return false;
  seen.add(cover);
  return cover.up.some((up) => up && leadsTo(up, fetch, seen));
}

/**
 * One more reader of a shared fetch. A reader working for that same fetch (its origin reads the item back) can't
 * answer for what drops below it, so it has no say: the readers outside decide, and with none the work is lost. This
 * also keeps covers free of cycles.
 */
export function joinCover(fetch: Cover, reader: Cover | undefined): void {
  if (!reader || !leadsTo(reader, fetch)) fetch.up.push(reader);
}

/** The covers of a shared fetch's requests, by connection. `own` is what its owner answers for on each. */
export function shareCovers(
  requests: readonly { id: string }[],
  own: (id: string) => Cover | undefined,
): Map<string, Cover> | undefined {
  let covers: Map<string, Cover> | undefined;
  for (const { id } of requests) {
    const up = own(id);
    if (up) (covers ??= new Map()).set(id, { up: [up], losses: [] });
  }
  return covers;
}

export function settleCover(cover: Cover | undefined, done: boolean, decide: Decide): void {
  if (!cover || cover.done !== undefined) return;
  cover.done = done;
  const losses = cover.losses;
  cover.losses = [];
  for (const loss of losses) claim(loss, cover, decide);
}
