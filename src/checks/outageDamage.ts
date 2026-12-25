import type { Simulation } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import type { SimulationRun } from "../sim/types";
import type { Arrivals } from "./arrivals";
import { createLuck, type Sent } from "./commonLuck";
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

const FIELDS = ["deadLettered", "rejected", "dropped", "timedOut", "shortCircuited", "processed", "degraded"] as const;
type Field = (typeof FIELDS)[number];

interface Event {
  at: number;
  dots: number;
  node: string;
  /** The share of the job a fallback answered: what didn't get to the stores on its way was answered all the same. */
  degraded?: number;
}

type Lists = readonly (readonly Event[] | undefined)[];

/** By message number: whether it ever got to a component, and if it was first there, even in part, in the outage's 10 s. */
const [NEVER, EVER, MEETS] = [0, 1, 2];
type Visitors = Uint8Array;

/** What a run did with each message its sources sent. Plain data: it outlives the run, which can be let go. */
export interface Account {
  messages: readonly Pick<Sent, "kind" | "bornAt" | "choices">[];
  /** By message number, as `lost`, `done` and `still`. */
  arrived: Lists;
  lost: Lists;
  /** When none of its copies was on its way any more, to the next reading. Missing: some still were at the end. */
  done: readonly (number | undefined)[];
  /** Where those that still were are, or get to next. */
  still: readonly (ReadonlySet<string> | undefined)[];
  /** By component, in a run asked for them. */
  visitors: ReadonlyMap<string, Visitors>;
  /** Components whose callers wait for the answer. */
  answering: ReadonlySet<string>;
  /** Each component's own counters at the end, and how many of its calls its fallbacks answered. */
  totals: ReadonlyMap<string, Readonly<Record<Field | "lost" | "fallback", number>>>;
}

/** A run that keeps an account of its messages. Call `read` every SAMPLE_MS, and `account` at the end. */
export function watch(
  ctx: CheckContext,
  ends: Arrivals,
  simulation: Simulation,
  /** When a component would go down: keeps the messages that would meet it. */
  startMs?: number,
): { run: SimulationRun; read(at: number): void; account(): Account } {
  const arrivals = ends.counter();
  const arrived: Event[][] = [];
  const lost: Event[][] = [];
  const lostAt = new Map<string, number>();
  const done: number[] = [];
  const visitors = new Map<string, Visitors>();
  const answering = new Set<string>();
  /** By component: when each message there now got there. */
  const there = new Map<string, Map<number, number>>();
  const luck = createLuck(simulation.seed ?? 1, ({ family: { origin } }, node, at) => {
    if (origin === undefined || startMs === undefined) return;
    let here = there.get(node);
    if (!here) there.set(node, (here = new Map()));
    if (!here.has(origin)) here.set(origin, at);
  });
  const run = createSimulationRun(ctx.diagram, simulation, {
    luck,
    onHandled(h) {
      if (h.answers) answering.add(h.node);
      const times = arrivals(h);
      const { origin, node, at } = h;
      if (origin === undefined) return;
      const { degraded } = h;
      if (times || (degraded && !h.answers))
        (arrived[origin] ??= []).push({ at, dots: h.dots * times, node, ...(degraded && { degraded }) });
      const since = there.get(node)?.get(origin);
      if (since === undefined) return;
      there.get(node)!.delete(origin);
      let of = visitors.get(node);
      if (!of || of.length <= origin) {
        const grown = new Uint8Array(2 * origin + 1024);
        if (of) grown.set(of);
        visitors.set(node, (of = grown));
      }
      of[origin] ||= at >= startMs! && since < startMs! + OUTAGE_MS ? MEETS : EVER;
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
    account() {
      const still: Set<string>[] = [];
      run.engine.whereabouts!((origin, node) => {
        if (origin !== undefined) (still[origin] ??= new Set()).add(node);
      });
      const count = (node: string, field: Field) => run.engine.measure({ node, field }) ?? 0;
      return {
        messages: luck.messages.map(({ kind, bornAt, choices }) => ({ kind, bornAt, choices })),
        arrived,
        // Reported once it's known that no caller answered for it, which can be later than it was dropped.
        lost: lost.map((events) => events.sort((a, b) => a.at - b.at)),
        done,
        still,
        visitors,
        answering,
        totals: new Map(
          ctx.diagram.nodes.map(({ id }) => {
            const own = Object.fromEntries(FIELDS.map((field) => [field, count(id, field)])) as Record<Field, number>;
            return [id, { ...own, lost: lostAt.get(id) ?? 0, fallback: run.engine.fallbackCalls(id) }];
          }),
        ),
      };
    },
  };
}

const sum = (events: readonly Event[], until = Infinity) =>
  events.reduce((all, e) => (e.at <= until ? all + e.dots : all), 0);

/**
 * One message's arrivals, where a fallback counts for what it answered: a job that passes work on arrives in each store
 * that answered it on the way, as many as in the other run.
 */
function answered(events: readonly Event[] = [], other: readonly Event[] = []): readonly Event[] {
  if (!events.some((e) => e.degraded)) return events;
  const at = (node: string, of: readonly Event[]) => sum(of.filter((e) => e.node === node));
  const seen = new Set<string>();
  return events.map((e) => {
    if (!e.degraded || seen.has(e.node)) return e;
    seen.add(e.node);
    const short = Math.max(0, at(e.node, other) - at(e.node, events));
    return { ...e, dots: e.dots + short * e.degraded };
  });
}

/** The last `dots` of a message's losses, by the reading that first shows them. */
function* lastOf(events: readonly Event[], dots: number): Generator<[reading: number, dots: number]> {
  for (let i = events.length - 1, left = dots; i >= 0 && left > 0; i--) {
    const some = Math.min(left, events[i].dots);
    yield [Math.ceil(events[i].at / SAMPLE_MS), some];
    left -= some;
  }
}

/** One message in one run: where it arrived, when none of it was on its way any more, and if some still was, where. */
interface Trip {
  arrived: readonly Event[];
  /** Infinity: some still was. */
  done: number;
  still?: ReadonlySet<string>;
}

/** Whether what is at one component can still get to another. */
type Leads = (from: string, to: string) => boolean;

/**
 * From when to when `b` was behind `a`, the same message: something of it still on its way more than a second after
 * `a` had that done. A copy that never comes was lost, or turned away, unless one still on its way can get there:
 * `due` is how much can.
 */
function behind(a: Trip, b: Trip, leads: Leads): { from: number; to: number; due: number } {
  let from = Infinity;
  let to = 0;
  let still = 0;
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
    if (due > SOME && b.still && [...b.still].some((id) => leads(id, node))) {
      late(at, Infinity);
      still += due;
    }
  }
  return { from, to, due: still };
}

/**
 * Messages of one kind: the same source, type and route, and the same way wherever a share or a weight decides (their
 * luck fixes that, so it's the same in both runs). Where the normal run already turns some away, an outage changes
 * which of them get through, not only how many: one that does in the place of another is no harm. So what a kind gains
 * there is taken off what it's short of, and only there. One that is only sooner makes up for one that is only later.
 */
interface Kind {
  /** How many are sent while the component is down, and what arrives of them by the end. */
  sent: number;
  usual: number;
  /** Of those that would first get to the component then: what arrives, how many aren't done, and what doesn't now. */
  met: number;
  metOpen: number;
  metShort: number;
  /** What arrives of all that ever get there, and of those that never do. */
  ever: number;
  never: number;
  /** What one normally delivers: how many, and what arrived of them. Those done by the end, or all if none is. */
  done: number;
  delivered: number;
  all: number;
  arrived: number;
  /** Short of altogether. */
  short: number;
  /** Short of for good, and gained by those that normally never arrive. */
  gone: number;
  spared: number;
  /** Short of at the end but on its way, and the other way round. */
  later: number;
  sooner: number;
  /** By reading: how many more are held up than one reading before, and how many more were lost, or were spared. */
  heldAt: Map<number, number>;
  lostAt: Map<number, number>;
  sparedAt: Map<number, number>;
}

const add = (to: Map<number, number>, reading: number, count: number) =>
  to.set(reading, (to.get(reading) ?? 0) + count);

/**
 * What an outage of `node` did to each message, against the same message with nothing down.
 *
 * The share: of the messages that would have got to the component while it was down, how much of what they normally
 * deliver didn't arrive. Each kind has its own answer, so a slow way there changes nothing, and weighs what it delivers
 * of the traffic sent during the outage. What others lose (in a cascade, or because they come by a second time) is
 * added, up to all of the kind.
 */
export function damage(
  normal: Account,
  now: Account,
  plan: Pick<OutagePlan, "simulation" | "startMs">,
  node: string,
  leads: Leads,
) {
  const { startMs } = plan;
  const backMs = startMs + OUTAGE_MS;
  const endMs = plan.simulation.durationMs!;
  const last = endMs / SAMPLE_MS;
  const slack = ON_TIME_MS / SAMPLE_MS;
  const kinds = new Map<string, Kind>();
  const kindOf = normal.messages.map(({ kind, choices }, origin) => {
    // A run in which it got further knows more of its choices.
    const name = [kind, ...new Set([...choices, ...now.messages[origin].choices])].sort().join("\n");
    let known = kinds.get(name);
    if (!known) {
      known = {
        sent: 0,
        usual: 0,
        met: 0,
        metOpen: 0,
        metShort: 0,
        ever: 0,
        never: 0,
        done: 0,
        delivered: 0,
        all: 0,
        arrived: 0,
        short: 0,
        gone: 0,
        spared: 0,
        later: 0,
        sooner: 0,
        heldAt: new Map(),
        lostAt: new Map(),
        sparedAt: new Map(),
      };
      kinds.set(name, known);
    }
    return known;
  });
  const visitors = normal.visitors.get(node);

  for (const [origin, kind] of kindOf.entries()) {
    const { bornAt } = normal.messages[origin];
    const usually = answered(normal.arrived[origin], now.arrived[origin]);
    const arrivedNow = answered(now.arrived[origin], normal.arrived[origin]);
    const all = sum(usually);
    const due = sum(usually, endMs - ON_TIME_MS);
    const got = sum(arrivedNow);
    const isDone = normal.done[origin] !== undefined;
    if (bornAt >= startMs && bornAt < backMs) {
      kind.sent++;
      kind.usual += due;
    }
    const visitor = visitors?.[origin] ?? NEVER;
    if (visitor !== NEVER) kind.ever += all;
    else if (isDone) kind.never += all;
    // At the end some aren't done. Those short of something already count for all that one of their kind delivers.
    if (visitor === MEETS) {
      if (isDone) kind.met += due;
      else if (due > got + SOME) kind.metOpen++;
      kind.metShort += Math.max(0, due - got);
    }
    kind.all++;
    kind.arrived += all;
    if (isDone) {
      kind.done++;
      kind.delivered += all;
    }

    const trip = (of: Account, arrived: readonly Event[]): Trip => ({
      arrived,
      done: of.done[origin] ?? Infinity,
      still: of.still[origin],
    });
    const before = trip(normal, usually);
    const after = trip(now, arrivedNow);
    const hold = (span: ReturnType<typeof behind>, count: number) => {
      const first = Math.ceil(span.from / SAMPLE_MS);
      if (first > last || first * SAMPLE_MS >= span.to) return;
      add(kind.heldAt, first, count);
      if (span.to <= endMs) add(kind.heldAt, Math.ceil(span.to / SAMPLE_MS), -count);
    };
    const nowBehind = behind(before, after, leads);
    const usuallyBehind = behind(after, before, leads);
    hold(nowBehind, 1);
    if (got >= all - SOME) hold(usuallyBehind, -1);

    const lostBefore = normal.lost[origin] ?? [];
    const lostNow = now.lost[origin] ?? [];
    if (due > got + SOME) {
      const later = Math.min(due - got, nowBehind.due);
      kind.later += later;
      kind.gone += due - got - later;
      kind.short += due - got;
    } else if (got > all + SOME) {
      const sooner = Math.min(got - all, usuallyBehind.due);
      kind.sooner += sooner;
      // Only a message that normally doesn't get through (all the way) can take the place of one that now doesn't.
      if (!all || lostBefore.length) kind.spared += got - all - sooner;
    }

    const extra = sum(lostNow) - sum(lostBefore);
    if (Math.abs(extra) <= SOME) continue;
    for (const [reading, dots] of lastOf(extra > 0 ? lostNow : lostBefore, Math.abs(extra)))
      add(extra > 0 ? kind.lostAt : kind.sparedAt, Math.min(last, reading), dots);
  }

  let usual = 0;
  let missing = 0;
  let waiting = 0;
  /** The last reading at which something was still held up, or had just been lost. */
  let behindAt = 0;
  for (const kind of kinds.values()) {
    const { heldAt, lostAt, sparedAt } = kind;
    const each = kind.done ? kind.delivered / kind.done : kind.arrived / kind.all;
    // One in three of a kind gets to one of three equal targets.
    const part = kind.ever && kind.ever / (kind.ever + kind.never);
    const met = Math.max(kind.metShort, kind.met + each * kind.metOpen);
    const weight = kind.sent ? each * kind.sent : part && met / part;
    usual += weight;
    const gone = Math.max(0, kind.gone - kind.spared);
    const short = gone + Math.max(0, kind.later - kind.sooner - Math.max(0, kind.spared - kind.gone));
    if (short > SOME) {
      const own = met && (part * kind.metShort) / met;
      const others = (kind.short - kind.metShort) / (kind.usual || kind.short);
      missing += weight * Math.min(1, (own + others) * (short / kind.short));
    }
    let more = 0;
    for (let i = 0; i <= last; i++) {
      more += heldAt.get(i) ?? 0;
      // Each one spared makes up for one lost at about the same moment.
      let left = lostAt.get(i) ?? 0;
      for (let j = i - slack; j <= i + slack && left > 0; j++) {
        const part = Math.min(left, sparedAt.get(j) ?? 0);
        if (part) add(sparedAt, j, -part);
        left -= part;
      }
      if (more > 0 || left > SOME) behindAt = i > behindAt ? i : behindAt;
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
