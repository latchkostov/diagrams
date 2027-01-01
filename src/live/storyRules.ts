import { queueGrowthThreshold } from "./healthWindow";

// What each line of a run's story means: the only place that says so. docs/SIMULATIONS.md, "The story of a run", has
// it in short, and src/test/storyJudge.ts says it again in another way, to check this one.
//
// A moment is a whole step of the engine, read when everything that happened in it is done: the step itself, what the
// timeline did and what was done by hand. All counts are real messages. Each rule gets every moment of the run once, in
// order, and looks for the first one from which it holds.

export const MOMENT_MS = 10;
const EPS = 1e-6;

/**
 * Full threads. At the first moment M for which all of this is true:
 * - every thread waits for a call it made;
 * - from M to two seconds later, whenever a thread is free, a request waits for it already: at the component or, if all
 *   its work comes from queues, in one of those;
 * - over those two seconds, at least 80% of the threads' time is waiting, and not working;
 * - meanwhile work is held up: a request waits at the component itself, or one of those queues is growing (below).
 */
export const THREADS_HOLD_MS = 2_000;
export const THREADS_WAITING = 0.8;

export interface ThreadReading {
  slots: number;
  working: number;
  waiting: number;
  /** Requests that wait for a thread at the component itself, and in the queues it reads. */
  here: boolean;
  before: boolean;
}

export class FullThreads {
  /** Moments at which every thread waited and nothing has spoken against yet, with the totals before them. */
  #open: { at: number; waited: number; had: number }[] = [];
  #waited = 0;
  #had = 0;
  #heldUp = -Infinity;
  /** Moments for which only the growing queue is still to be shown, as spans. */
  readonly #unproven: Span[] = [];
  #first?: number;

  /** Nothing more to read: it is known. */
  get known(): boolean {
    return this.#first !== undefined;
  }
  /** Whether a reading can matter while no thread waits for a call. */
  get idle(): boolean {
    return !this.#open.length;
  }
  read(now: number, r: ThreadReading | undefined): void {
    if (this.known) return;
    if (!r || (r.working + r.waiting < r.slots - EPS && !r.here && !r.before)) {
      this.#open = [];
      return;
    }
    if (r.slots > 0 && r.waiting >= r.slots - EPS) this.#open.push({ at: now, waited: this.#waited, had: this.#had });
    this.#waited += r.waiting;
    this.#had += r.slots;
    if (r.here) this.#heldUp = now;
    while (this.#open.length && now - this.#open[0].at >= THREADS_HOLD_MS) {
      const { at, waited, had } = this.#open.shift()!;
      if (this.#waited - waited < THREADS_WAITING * (this.#had - had) - EPS) continue;
      if (this.#heldUp >= at) {
        this.#first = at;
        return;
      }
      const last = this.#unproven.at(-1);
      if (last && at - last.end <= MOMENT_MS) last.end = at;
      else this.#unproven.push({ start: at, end: at });
    }
  }
  /** `growing`: when the queues it reads grew. */
  first(growing: readonly Span[]): number | undefined {
    const shown = this.#unproven.flatMap(({ start, end }) =>
      growing.flatMap((g) => {
        const at = Math.max(start, g.start - THREADS_HOLD_MS);
        return at <= Math.min(end, g.end) ? [at] : [];
      }),
    );
    if (this.#first !== undefined) shown.push(this.#first);
    return shown.length ? Math.min(...shown) : undefined;
  }
}

/**
 * A growing queue. Time is cut into slices of two seconds from the start of the run. The queue grows when the lowest
 * level of a slice is clearly above the lowest of the slice before, five slices in a row: by a fifth of what Live calls
 * growth in ten seconds (./healthWindow.ts), so at least two messages. It began at the last moment at which it was still
 * near the lowest level of the slice it rose from. A queue that first settles at a few messages began with the first
 * rise that is at least a tenth of the largest of the five.
 * Nothing comes before the run's first slice. It counts as the first of the five when it ends clearly above its own
 * lowest level, so a queue that grows from the start is known after ten seconds, like any other.
 */
export const QUEUE_SLICE_MS = 2_000;
export const QUEUE_RISES = 5;

/** The first and the last moment of something, both part of it. */
export interface Span {
  start: number;
  end: number;
}

export class GrowingQueue {
  readonly growths: Span[] = [];
  #slice = 1;
  #levels: number[] = [];
  /** The slice it rose from and those that rose: their lowest level, and when it was last near that. */
  #rising: { low: number; at: number }[] = [];
  readonly #scale: number;
  constructor(scale: number) {
    this.#scale = scale;
  }
  read(now: number, level: number): void {
    // A slice ends with the moment on its boundary. The start of the run belongs to the first.
    const slice = Math.max(1, Math.ceil(now / QUEUE_SLICE_MS));
    if (slice !== this.#slice) this.#close();
    this.#slice = slice;
    this.#levels.push(level);
  }
  /** The run ended: its last slice counts if it is whole. */
  end(): void {
    if (this.#levels.length * MOMENT_MS >= QUEUE_SLICE_MS) this.#close();
  }
  #step(level: number): number {
    return queueGrowthThreshold(level, this.#scale) / QUEUE_RISES;
  }
  #close(): void {
    if (!this.#levels.length) return;
    const end = this.#slice * QUEUE_SLICE_MS;
    const low = this.#levels.reduce((a, b) => Math.min(a, b));
    const near = low + this.#step(low) + EPS;
    let after = 0;
    while (this.#levels[this.#levels.length - 1 - after] > near) after++;
    const last = this.#rising.at(-1);
    if (last && low < last.low + this.#step(last.low) - EPS) this.#rising = [];
    const from = { low, at: end - after * MOMENT_MS };
    if (this.#slice === 1 && after) this.#rising.push(from);
    this.#rising.push(from);
    this.#levels = [];
    if (this.#rising.length > QUEUE_RISES + 1) this.growths.at(-1)!.end = end;
    else if (this.#rising.length === QUEUE_RISES + 1) {
      const rises = this.#rising.slice(1).map((slice, i) => slice.low - this.#rising[i].low);
      const first = rises.findIndex((rise) => rise >= Math.max(...rises) / 10);
      this.growths.push({ start: this.#rising[first].at, end });
    }
  }
}

/**
 * Retries that double the calls from one component to another. A retry is a call that leaves again, after an earlier try
 * of the same call left. One whose earlier tries only waited, for a connection say, is a first call. Told at the first
 * moment at which, of the calls that left in the ten seconds up to it, the retries are
 * - at least as many as the first calls of any ten seconds so far, these included: a few late retries after the traffic
 *   has stopped or dropped aren't "double";
 * - at least ten, and at least three animated messages.
 */
export const RETRY_WINDOW_MS = 10_000;
export const MIN_RETRIES = 10;

export class DoubledCalls {
  readonly #first = new Rolling();
  readonly #again = new Rolling();
  #busiest = 0;
  readonly #least: number;
  constructor(scale: number) {
    this.#least = Math.max(MIN_RETRIES, 3 * scale);
  }
  /** What left in this moment; true when it has doubled. */
  read(moment: number, first: number, again: number): boolean {
    this.#busiest = Math.max(this.#busiest, this.#first.add(moment, first));
    return this.#again.add(moment, again) >= Math.max(this.#least, this.#busiest) - EPS;
  }
}

/** The sum of the last ten seconds, this moment included. */
class Rolling {
  readonly #moments: number[] = new Array<number>(RETRY_WINDOW_MS / MOMENT_MS).fill(0);
  #sum = 0;
  add(moment: number, count: number): number {
    const i = moment % this.#moments.length;
    this.#sum += count - this.#moments[i];
    this.#moments[i] = count;
    return this.#sum;
  }
}

/**
 * Faults: how things are at the end of a moment against the end of the one before. So what several changes in one moment
 * cancel out isn't told, nor a change that something else hides.
 * - An end is told only when its start was: up again, the end of an outage, a slowdown or failures. So nothing is said
 *   when something starts that was paused from the beginning, as a dead-letter queue's reader is meant to be.
 * - A component goes down, is paused or is up again when its status is another than before. Under a boundary whose
 *   outage begins or ends in that moment, the boundary is told instead, if any component in it changed.
 * - A slowdown is told for a component that is up and whose work takes time, when it gets slower than it was just before,
 *   also where that was hidden. That it gets faster again, but not yet normal, is told only after such a line.
 * - Failures start when a component that is up failed nothing before and fails now, and end when it fails nothing again.
 *   A change of the share in between isn't told. Nor is anything of one that fails by itself: a fault replaces its own
 *   failure rate, so it could even fail less than before.
 * - Neither is told of a component whose own settings changed in that moment, or while another version of it is out: it
 *   can then be slower or fail more for that reason, or less.
 * - A connection is cut or back. A cache is purged. A new version starts to go out.
 */
export interface FaultReading {
  status: ReadonlyMap<string, string>;
  /** Boundaries with an outage, and cut connections. */
  outages: ReadonlySet<string>;
  cuts: ReadonlySet<string>;
  /** How many times longer than normal, and the share the fault makes it fail. Absent: as always. */
  slow: ReadonlyMap<string, number>;
  fail: ReadonlyMap<string, number>;
}
