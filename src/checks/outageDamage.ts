import type { Simulation } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import type { SimulationRun } from "../sim/types";
import type { Arrivals } from "./arrivals";
import { createLuck } from "./commonLuck";
import type { CheckContext } from "./context";
import { OUTAGE_MS, type OutagePlan } from "./outagePlan";

// What one outage did, message by message, for What breaks first. Both runs send the same messages with the same luck
// (commonLuck.ts), so each message is compared with itself: how often it arrived, whether it was lost, and when none of
// it was on its way any more. Nothing is left to chance, so no difference has to be explained away.

/** A run is read this often, simulated: the drill report's own interval. */
export const SAMPLE_MS = 500;
/**
 * The one threshold: a message less than a second later than normal is on time. A run ends with some still on their way,
 * and a queue that has caught up hands them out a few milliseconds sooner or later than it would have.
 */
const ON_TIME_MS = 1000;
/** Anything less is rounding: a message can arrive, or be lost, in parts that never add up to quite one. */
export const SOME = 1e-6;

type Field = "deadLettered" | "rejected" | "dropped" | "timedOut" | "shortCircuited" | "processed";

interface Event {
  at: number;
  dots: number;
  node: string;
}

type Lists = readonly (readonly Event[] | undefined)[];

/** What a run did with each message its sources sent. */
export interface Account {
  messages: readonly { kind: string }[];
  /** By message number, as `lost` and `done`. */
  arrived: Lists;
  lost: Lists;
  /** When none of its copies was on its way any more, to the next reading. Missing: some still were at the end. */
  done: readonly (number | undefined)[];
  /** Components whose callers wait for the answer. */
  answering: ReadonlySet<string>;
  /** A component's own counter at the end. */
  total(node: string, field: Field): number;
  lostAt(node: string): number;
}

/** A run that keeps an account of its messages. Call `read` every SAMPLE_MS. */
export function watch(
  ctx: CheckContext,
  ends: Arrivals,
  simulation: Simulation,
): { run: SimulationRun; read(at: number): void; account: Account } {
  const luck = createLuck(simulation.seed ?? 1);
  const arrivals = ends.counter();
  const arrived: Event[][] = [];
  const lost: Event[][] = [];
  const lostAt = new Map<string, number>();
  const done: number[] = [];
  const answering = new Set<string>();
  const run = createSimulationRun(ctx.diagram, simulation, {
    luck,
    onHandled(h) {
      if (h.answers) answering.add(h.node);
      const times = arrivals(h);
      if (times && h.origin !== undefined)
        (arrived[h.origin] ??= []).push({ at: h.at, dots: h.dots * times, node: h.node });
    },
    onLoss({ origin, at = 0, node, dots }) {
      if (origin !== undefined) (lost[origin] ??= []).push({ at, dots, node });
      lostAt.set(node, (lostAt.get(node) ?? 0) + dots);
    },
  });
  run.setTraceActions(false);
  let seen = 0;
  /** The messages some of which is still on its way. */
  let open: number[] = [];
  return {
    run,
    read(at) {
      for (; seen < luck.messages.length; seen++) open.push(seen);
      open = open.filter((origin) => {
        const { family } = luck.messages[origin];
        if (family.alive > family.parked) return true;
        done[origin] = at;
        return false;
      });
    },
    account: {
      messages: luck.messages,
      arrived,
      lost,
      done,
      answering,
      total: (node, field) => run.engine.measure({ node, field }) ?? 0,
      lostAt: (node) => lostAt.get(node) ?? 0,
    },
  };
}

const sum = (events: readonly Event[], until = Infinity) =>
  events.reduce((all, e) => (e.at <= until ? all + e.dots : all), 0);

/** The last `dots` of a message's losses, by the reading that first shows them. */
function* lastOf(events: readonly Event[], dots: number): Generator<[reading: number, dots: number]> {
  for (let i = events.length - 1, left = dots; i >= 0 && left > 0; i--) {
    const some = Math.min(left, events[i].dots);
    yield [Math.ceil(events[i].at / SAMPLE_MS), some];
    left -= some;
  }
}

/** One message in one run: where it arrived, and when none of it was on its way any more (Infinity: some still was). */
interface Trip {
  arrived: readonly Event[];
  done: number;
}

/**
 * From when to when `b` was behind `a`, the same message: something of it still on its way more than a second after
 * `a` had that done. A copy that never comes though the message is done was lost, or turned away: not behind.
 */
function behind(a: Trip, b: Trip): { from: number; to: number } | undefined {
  let from = Infinity;
  let to = 0;
  const late = (due: number, at: number) => {
    if (at <= due + ON_TIME_MS) return;
    from = Math.min(from, due + ON_TIME_MS);
    to = Math.max(to, at);
  };
  late(a.done, b.done);
  // Arrival by arrival at the same place, in order, part by part.
  const left = b.arrived.map((e) => ({ ...e }));
  for (const { at, node, dots } of a.arrived) {
    let due = dots;
    for (const e of left) {
      if (due <= SOME) break;
      if (e.node !== node || e.dots <= SOME) continue;
      late(at, e.at);
      const part = Math.min(due, e.dots);
      due -= part;
      e.dots -= part;
    }
    if (due > SOME && b.done === Infinity) late(at, Infinity);
  }
  return to ? { from, to } : undefined;
}

/**
 * Messages of one kind: the same source, type and route. Where the normal run already turns some away, an outage
 * changes which of them get through, not only how many: one that does in the place of another is no harm. So what
 * a kind gains there is taken off what it's short of, and only there.
 */
interface Kind {
  /** What normally arrives of it while the component is down, and from then to the end. */
  usual: number;
  since: number;
  short: number;
  gained: number;
  /** By reading: how many more are held up than one reading before, and how many more were lost, or were spared. */
  held: Float64Array;
  lost: Float64Array;
  spared: Float64Array;
}

/** What an outage did to each message, against the same message with nothing down. In dots, not yet to scale. */
export function damage(normal: Account, now: Account, plan: Pick<OutagePlan, "simulation" | "startMs">) {
  const { startMs } = plan;
  const backMs = startMs + OUTAGE_MS;
  const endMs = plan.simulation.durationMs!;
  const last = endMs / SAMPLE_MS;
  const slack = ON_TIME_MS / SAMPLE_MS;
  const kinds = new Map<string, Kind>();
  for (const [origin, { kind: name }] of normal.messages.entries()) {
    let kind = kinds.get(name);
    if (!kind) {
      const counts = () => new Float64Array(last + 1);
      kinds.set(
        name,
        (kind = { usual: 0, since: 0, short: 0, gained: 0, held: counts(), lost: counts(), spared: counts() }),
      );
    }
    const usually = normal.arrived[origin] ?? [];
    const arrivedNow = now.arrived[origin] ?? [];
    const all = sum(usually);
    const due = sum(usually, endMs - ON_TIME_MS);
    const got = sum(arrivedNow);
    kind.usual += sum(usually, backMs) - sum(usually, startMs);
    kind.since += all - sum(usually, startMs);
    const lostBefore = normal.lost[origin] ?? [];
    const lostNow = now.lost[origin] ?? [];
    // Only a message that normally doesn't get through (all the way) can take the place of one that now doesn't.
    if (due > got + SOME) kind.short += due - got;
    else if (got > all + SOME && (!all || lostBefore.length || normal.done[origin] === undefined))
      kind.gained += got - all;

    const before = { arrived: usually, done: normal.done[origin] ?? Infinity };
    const after = { arrived: arrivedNow, done: now.done[origin] ?? Infinity };
    const hold = (span: ReturnType<typeof behind>, count: number) => {
      const first = span && Math.ceil(span.from / SAMPLE_MS);
      if (!first || first > last || first * SAMPLE_MS >= span.to) return;
      kind.held[first] += count;
      if (span.to <= endMs) kind.held[Math.ceil(span.to / SAMPLE_MS)] -= count;
    };
    hold(behind(before, after), 1);
    if (got >= all - SOME) hold(behind(after, before), -1);

    const extra = sum(lostNow) - sum(lostBefore);
    if (Math.abs(extra) <= SOME) continue;
    for (const [reading, dots] of lastOf(extra > 0 ? lostNow : lostBefore, Math.abs(extra)))
      (extra > 0 ? kind.lost : kind.spared)[Math.min(last, reading)] += dots;
  }

  let usual = 0;
  let missing = 0;
  let waiting = 0;
  /** The last reading at which something was still held up, or had just been lost. */
  let behindAt = 0;
  for (const kind of kinds.values()) {
    const { held, lost, spared } = kind;
    // A normal outage-length: those 10 s, or the average since, when the path is a slow one.
    const length = Math.max(kind.usual, (kind.since * OUTAGE_MS) / (endMs - startMs));
    usual += length;
    missing += Math.min(length, Math.max(0, kind.short - kind.gained));
    let more = 0;
    for (let i = 0; i <= last; i++) {
      more += held[i];
      const saved = spared.subarray(Math.max(0, i - slack), i + slack + 1).reduce((a, b) => a + b, 0);
      if (more > 0 || lost[i] > saved + SOME) behindAt = i > behindAt ? i : behindAt;
    }
    waiting += Math.max(0, more);
  }
  const behindMs = behindAt * SAMPLE_MS;
  return {
    /** Null: nothing arrives anywhere. */
    missing: usual ? (100 * missing) / usual : null,
    waiting,
    recoveredMs: waiting > 0 || behindMs > endMs - ON_TIME_MS ? null : Math.max(0, behindMs - backMs),
  };
}
