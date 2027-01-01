import type { Simulation } from "../model/types";
import type { CompiledEdge } from "../sim/topology";
import { createSimulationRun } from "../sim/simulation";
import type { Hurt, SimulationRun } from "../sim/types";
import type { Arrivals } from "./arrivals";
import { createLuck, type Sent } from "./commonLuck";
import type { CheckContext } from "./context";
import { OUTAGE_MS, type OutagePlan } from "./outagePlan";

// What one outage did, message by message, for What breaks first. Both runs send the same messages with the same luck
// (commonLuck.ts), so each message is compared with itself: how often it arrived, whether it was lost, and when none of
// it was on its way any more. Nothing is left to chance, so no difference has to be explained away.

/** A run is read this often, simulated: the drill report's own interval. */
export const SAMPLE_MS = 500;
/** While a run goes on, a message less than a second later than normal is on time. */
const ON_TIME_MS = 1000;
/** Fewer of the messages than this still held up at the end, and none of them late, is back to normal. */
const FEW = 0.01;
/** Anything less is rounding: a message can arrive, or be lost, in parts that never add up to quite one. */
export const SOME = 1e-6;

const FIELDS = ["deadLettered", "rejected", "dropped", "timedOut", "shortCircuited", "processed", "degraded"] as const;
type Field = (typeof FIELDS)[number];

export interface Event {
  at: number;
  dots: number;
  node: string;
  /** The share of the job a fallback answered: what didn't get to the stores on its way was answered all the same. */
  degraded?: number;
  /** Of what was dropped: the connection it came along. */
  via?: string;
  /** Of what was dropped: because something was down, or cut, at that moment. */
  out?: boolean;
  /** What else went wrong with it than being dropped. */
  what?: Hurt;
}

type Lists = readonly (readonly Event[] | undefined)[];

/** By message number: when it was at a component, as the reading that first shows it (from 1; 0: it never was). */
interface Visits {
  first: Uint16Array;
  /** The last time it got there or was handled there. */
  last: Uint16Array;
  /** 1: it first got there while the component would be down. THERE: it was there already. 2: it had been handled before. */
  met: Uint8Array;
}
const THERE = 3;
/** The reading that first shows what happens at a time. */
const readingOf = (ms: number) => Math.max(1, Math.ceil(ms / SAMPLE_MS));

/** What a run did with each message its sources sent. Plain data: it outlives the run, which can be let go. */
export interface Account {
  messages: readonly Pick<Sent, "kind" | "bornAt" | "choices">[];
  /** By message number, as `lost`, `done` and `still`. */
  arrived: Lists;
  lost: Lists;
  /** What else went wrong with it, and with its calls. What a caller answered for after all isn't here. */
  hurt: Lists;
  /** When none of its copies was on its way any more, to the next reading. Missing: some still were at the end. */
  done: readonly (number | undefined)[];
  /** Where those that still were are, or get to next. */
  still: readonly (ReadonlySet<string> | undefined)[];
  /** By component, in a run asked for them. */
  visits: ReadonlyMap<string, Readonly<Visits>>;
  /** By connection, likewise: from when a message leaves along it until it's handled. */
  ways: ReadonlyMap<string, Readonly<Visits>>;
  /** Components whose callers wait for the answer. */
  answering: ReadonlySet<string>;
  /** Each component's own counters at the end, and how many of its calls its fallbacks answered. */
  totals: ReadonlyMap<string, Readonly<Record<Field | "lost" | "fallback", number>>>;
}

/** The seed a simulation is played with here: its own, or the engine's for one that has none. */
export const seedOf = ({ seed }: Pick<Simulation, "seed">) => seed ?? 1;

/** A run that keeps an account of its messages. Call `read` every SAMPLE_MS, and `account` at the end. */
export function watch(
  ctx: CheckContext,
  ends: Arrivals,
  simulation: Simulation,
  /** When a component would go down: keeps the messages that would meet it, */
  startMs?: number,
  /** or would meet a cut in one of these. */
  connections: readonly CompiledEdge[] = [],
): { run: SimulationRun; read(at: number): void; account(): Account } {
  const arrivals = ends.counter();
  const arrived: Event[][] = [];
  const lost: Event[][] = [];
  const hurt: Event[][] = [];
  const lostAt = new Map<string, number>();
  const done: number[] = [];
  const visits = new Map<string, Visits>();
  const ways = new Map<string, Visits>();
  const watched = new Set(connections.map((e) => e.id));
  const into = new Map<string, CompiledEdge[]>();
  for (const e of connections) into.set(e.to, [...(into.get(e.to) ?? []), e]);
  const answering = new Set<string>();
  const refusedThenAnswered = new Map<string, number>();
  const isDown = (at: number) => startMs !== undefined && at >= startMs && at < startMs + OUTAGE_MS;
  /** Notes that a message is at a component, or on a connection. */
  const seenAt = (seen: Map<string, Visits>, node: string, origin: number, at: number): Visits => {
    let of = seen.get(node);
    if (!of || of.met.length <= origin) {
      const size = 2 * origin + 1024;
      const grown = { first: new Uint16Array(size), last: new Uint16Array(size), met: new Uint8Array(size) };
      if (of) for (const key of ["first", "last", "met"] as const) grown[key].set(of[key]);
      seen.set(node, (of = grown));
    }
    of.last[origin] = readingOf(at);
    of.first[origin] ||= of.last[origin];
    return of;
  };
  const seed = seedOf(simulation);
  const luck = createLuck(seed, {
    arrived({ family: { origin } }, node, at, via) {
      if (origin === undefined || startMs === undefined) return;
      const { met } = seenAt(visits, node, origin, at);
      if (!isDown(at)) return;
      met[origin] ||= 1;
      if (via !== undefined && watched.has(via)) seenAt(ways, via, origin, at).met[origin] ||= 1;
    },
    left({ family: { origin } }, way, at) {
      if (origin === undefined || !watched.has(way)) return;
      const { met } = seenAt(ways, way, origin, at);
      if (isDown(at)) met[origin] ||= 1;
    },
    hurt({ family: { origin } }, node, what, dots) {
      const at = run.engine.metrics().time;
      if (origin !== undefined) (hurt[origin] ??= []).push({ at, dots, node, what });
    },
    answered({ family: { origin } }, node, dots) {
      refusedThenAnswered.set(node, (refusedThenAnswered.get(node) ?? 0) + dots);
      const events = (origin !== undefined && hurt[origin]) || [];
      for (let i = events.length - 1, left = dots; i >= 0 && left > SOME; i--) {
        const e = events[i];
        if (e.node !== node || e.what !== "refused") continue;
        const some = Math.min(left, e.dots);
        e.dots -= some;
        left -= some;
      }
    },
  });
  const run = createSimulationRun(ctx.diagram, simulation, {
    seed,
    luck,
    onHandled(h) {
      if (h.answers) answering.add(h.node);
      const times = arrivals(h);
      const { origin, node, at } = h;
      if (origin === undefined) return;
      const { degraded } = h;
      if (times || (degraded && !h.answers))
        (arrived[origin] ??= []).push({ at, dots: h.dots * times, node, ...(degraded && { degraded }) });
      if (startMs === undefined) return;
      seenAt(visits, node, origin, at).met[origin] ||= 2;
      for (const e of into.get(node) ?? []) {
        const way = ways.get(e.id);
        // A request can cross before the cut, then lose its answer while the connection is down.
        if (way?.first[origin]) way.met[origin] ||= e.sync && h.answers && isDown(at) ? THERE : 2;
      }
    },
    onLoss({ origin, at = 0, node, dots, connection, intentional }) {
      const out = intentional === "down";
      if (origin !== undefined) (lost[origin] ??= []).push({ at, dots, node, via: connection, ...(out && { out }) });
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
      // Those that are there when it would go down. One that failed there before, and comes back later, isn't.
      if (at === startMs)
        run.engine.whereabouts!((origin, node) => {
          const of = visits.get(node);
          if (origin !== undefined && of?.first[origin]) of.met[origin] ||= THERE;
        });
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
        hurt,
        done,
        still,
        visits,
        ways,
        answering,
        totals: new Map(
          ctx.diagram.nodes.map(({ id }) => {
            const own = Object.fromEntries(FIELDS.map((field) => [field, count(id, field)])) as Record<Field, number>;
            // A call that a limit turned away, and its caller then answered from a fallback, is no harm.
            own.rejected -= refusedThenAnswered.get(id) ?? 0;
            return [id, { ...own, lost: lostAt.get(id) ?? 0, fallback: run.engine.fallbackCalls(id) }];
          }),
        ),
      };
    },
  };
}

/** What keeps a message, or a copy of it, from arriving: dropped, turned away by a limit or set aside. */
const stopped = ({ lost, hurt }: Account, origin: number): readonly Event[] => {
  const others = hurt[origin]?.filter(({ what, dots }) => (what === "refused" || what === "setAside") && dots > SOME);
  const dropped = lost[origin] ?? [];
  return others?.length ? [...dropped, ...others].sort((a, b) => a.at - b.at) : dropped;
};

const sum = (events: readonly Event[]) => events.reduce((all, e) => all + e.dots, 0);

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

/** The last `dots` of what went wrong with a message, by the reading that first shows them. */
export function* lastOf(events: readonly Event[], dots: number): Generator<[reading: number, dots: number]> {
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

/** How one run was behind another with the same message. */
interface Behind {
  /** From when to when it was late. */
  from: number;
  to: number;
  /** How much hasn't arrived at the end but still can. */
  short: number;
  /** Where that would arrive. Undefined: at the end nothing was held up. */
  held?: string;
}

/**
 * How `b` was behind `a`, the same message: late is something of it still on its way more than a second after `a` had
 * that done, held up at the end is whatever still is. A copy that never comes was lost, or turned away, unless one
 * still on its way can get there.
 */
function behind(a: Trip, b: Trip, leads: Leads): Behind {
  const span: Behind = { from: Infinity, to: 0, short: 0 };
  const late = (due: number, at: number) => {
    if (at <= due + ON_TIME_MS) return;
    span.from = Math.min(span.from, due + ON_TIME_MS);
    span.to = Math.max(span.to, at);
  };
  late(a.done, b.done);
  if (a.done < b.done && b.still) span.held = "";
  // Arrival by arrival at the same place, in order, part by part.
  const left = b.arrived.map((e) => ({ ...e }));
  const where = new Set<string>();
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
      span.short += due;
      where.add(node);
    }
  }
  if (where.size) span.held = [...where].sort().join("\n");
  return span;
}

/**
 * Messages of one kind: the same source, type and route, and the same way wherever a share or a weight decides (their
 * luck fixes that, so it's the same in both runs). Where the normal run already turns some away, an outage changes
 * which of them get through, not only how many: one that does in the place of another is no harm. So what a kind gains
 * there is taken off what it's short of, and only there. One that is only sooner makes up for one that is only later,
 * on its way to the same place: so what's held up at the end is what waits now, less what waits there normally.
 */
interface Kind {
  /** How many are sent while the component is down, and what arrives of them by the end. */
  sent: number;
  usual: number;
  /** Of those that would first get to the component then: what arrives, how many aren't done, and what doesn't now. */
  met: number;
  metOpen: number;
  metShort: number;
  /** The same of those that were in one of several components when they went down together. */
  there: { met: number; metOpen: number; metShort: number };
  /** Those that get there, those that no longer can, and the rest: at the end they still might. */
  ever: Ones;
  never: Ones;
  unknown: Ones;
  /** What one normally delivers: how many, and what arrived of them. Those done by the end, or all if none is. */
  done: number;
  delivered: number;
  all: number;
  arrived: number;
  /** Short of altogether. */
  short: number;
  /** Of that, by messages sent while the component is down that wouldn't first get to it then. */
  sentShort: number;
  /** Short of for good, and gained by those that normally never arrive. */
  gone: number;
  spared: number;
  /** Held up at the end, less those that normally are, by where they would arrive: how much of it, and messages. */
  held: Map<string, { short: number; messages: number }>;
  /** By reading: how many more are late than one reading before, and how many more were stopped, or were spared. */
  lateAt: Map<number, number>;
  lostAt: Map<number, number>;
  sparedAt: Map<number, number>;
}

/** Some messages of a kind: how many, by how many readings after they were sent that was clear, and what they deliver. */
interface Ones {
  after: Map<number, number>;
  /** Those done by the end, and what arrived of them. */
  done: number;
  delivered: number;
}
const ones = (): Ones => ({ after: new Map(), done: 0, delivered: 0 });

/**
 * How much of what a kind delivers is by messages that get to the component. At the end some still might, and they are
 * the ones that take longest: leaving them out would make a slow way look small. So it goes by how long after they were
 * sent it was clear, each time out of the messages sent early enough to tell (the Aalen–Johansen estimate).
 */
function partOf({ ever, never, unknown }: Kind, each: number): number {
  const all = [ever, never, unknown];
  const at = ({ after }: Ones, reading: number) => after.get(reading) ?? 0;
  let left = all.reduce((sum, { after }) => [...after.values()].reduce((a, b) => a + b, sum), 0);
  let open = 1;
  let gets = 0;
  let misses = 0;
  for (let i = 0; left > 0; i++) {
    const now = open / left;
    gets += now * at(ever, i);
    misses += now * at(never, i);
    open = Math.max(0, 1 - gets - misses);
    for (const some of all) left -= at(some, i);
  }
  const worth = ({ done, delivered }: Ones) => (done ? delivered / done : each);
  gets *= worth(ever);
  return gets && gets / (gets + misses * worth(never));
}

const add = (to: Map<number, number>, reading: number, count: number) =>
  to.set(reading, (to.get(reading) ?? 0) + count);

/**
 * The visits to several components, as if they were one: a message meets their outage when that's when it first gets to
 * any of them. One that had been handled in one of them before, and gets to another now, comes by a second time.
 */
function together(all: readonly Readonly<Visits>[]): Readonly<Visits> | undefined {
  if (all.length < 2) return all[0];
  const size = Math.max(...all.map(({ met }) => met.length));
  const one: Visits = { first: new Uint16Array(size), last: new Uint16Array(size), met: new Uint8Array(size) };
  for (const { first, last, met } of all)
    for (let i = 0; i < met.length; i++) {
      if (!first[i]) continue;
      const sooner = !one.first[i] || first[i] < one.first[i];
      if (sooner || (first[i] === one.first[i] && met[i] === 1)) one.met[i] = met[i];
      if (sooner) one.first[i] = first[i];
      one.last[i] = Math.max(one.last[i], last[i]);
    }
  return one;
}

/**
 * What an outage (of a component, of several together, or of a connection) did to each message, against the same message
 * with nothing down.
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
  target: string | readonly string[] | Pick<CompiledEdge, "id" | "from">,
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
        there: { met: 0, metOpen: 0, metShort: 0 },
        ever: ones(),
        never: ones(),
        unknown: ones(),
        done: 0,
        delivered: 0,
        all: 0,
        arrived: 0,
        short: 0,
        sentShort: 0,
        gone: 0,
        spared: 0,
        held: new Map(),
        lateAt: new Map(),
        lostAt: new Map(),
        sparedAt: new Map(),
      };
      kinds.set(name, known);
    }
    return known;
  });
  const parts = typeof target === "string" ? [target] : "from" in target ? undefined : target;
  const visits = parts
    ? together(parts.flatMap((id) => normal.visits.get(id) ?? []))
    : normal.ways.get((target as CompiledEdge).id);
  const starts = parts ?? [(target as CompiledEdge).from];
  const leadsThere = (from: string) => starts.some((id) => leads(from, id));
  /** What each message was seen at on the way to it. */
  const before = [...normal.visits].flatMap(([id, { last }]) => (!parts?.includes(id) && leadsThere(id) ? [last] : []));

  const trip = (of: Account, other: Account, origin: number): Trip => ({
    arrived: answered(of.arrived[origin], other.arrived[origin]),
    done: of.done[origin] ?? Infinity,
    still: of.still[origin],
  });
  for (const [origin, kind] of kindOf.entries()) {
    const { bornAt } = normal.messages[origin];
    const usually = trip(normal, now, origin);
    const today = trip(now, normal, origin);
    const nowBehind = behind(usually, today, leads);
    const usuallyBehind = behind(today, usually, leads);
    const all = sum(usually.arrived);
    const got = sum(today.arrived);
    const isDone = normal.done[origin] !== undefined;
    const sentThen = bornAt >= startMs && bornAt < backMs;
    if (sentThen) {
      kind.sent++;
      kind.usual += all;
    }
    const first = visits?.first[origin];
    const might = !first && !isDone && [...(usually.still ?? [])].some(leadsThere);
    const known = first ? kind.ever : might ? kind.unknown : kind.never;
    // It was clear that it doesn't when it left the last place on the way there.
    const clear = first || (might ? last : before.reduce((at, seen) => Math.max(at, seen[origin] ?? 0), 0));
    add(known.after, Math.max(0, clear - readingOf(bornAt)), 1);
    if (isDone) {
      known.done++;
      known.delivered += all;
    }
    // At the end some aren't done. Those short of something already count for all that one of their kind delivers.
    const met = visits?.met[origin];
    if (met === 1 || met === THERE) {
      // Count requests already waiting for replies separately from new traffic over the cut, just as for
      // work already inside a boundary. Their lost answers add to the shortfall without diluting the new traffic.
      const those = met === THERE && parts?.length !== 1 ? kind.there : kind;
      if (isDone) those.met += all;
      else if (all > got + SOME) those.metOpen++;
      those.metShort += Math.max(0, all - got);
    } else if (sentThen && all > got + SOME) kind.sentShort += all - got;
    kind.all++;
    kind.arrived += all;
    if (isDone) {
      kind.done++;
      kind.delivered += all;
    }

    const isLate = ({ from, to }: Behind, count: number) => {
      const first = Math.ceil(from / SAMPLE_MS);
      if (first > last || first * SAMPLE_MS >= to) return;
      add(kind.lateAt, first, count);
      if (to <= endMs) add(kind.lateAt, Math.ceil(to / SAMPLE_MS), -count);
    };
    /** How much of what one run is short of here is only held up. */
    const hold = ({ held, short }: Behind, most: number, count: number) => {
      if (held === undefined) return 0;
      let there = kind.held.get(held);
      if (!there) kind.held.set(held, (there = { short: 0, messages: 0 }));
      there.messages += count;
      const some = Math.min(short, Math.max(0, most));
      there.short += count * some;
      return some;
    };
    isLate(nowBehind, 1);
    const later = hold(nowBehind, all - got, 1);
    let sooner = 0;
    if (got >= all - SOME) {
      isLate(usuallyBehind, -1);
      sooner = hold(usuallyBehind, got - all, -1);
    }

    const lostBefore = normal.lost[origin] ?? [];
    if (all > got + SOME) {
      kind.gone += all - got - later;
      kind.short += all - got;
      // Only a message that normally doesn't get through (all the way) can take the place of one that now doesn't.
    } else if (got > all + SOME && (!all || lostBefore.length)) kind.spared += got - all - sooner;

    const stoppedBefore = stopped(normal, origin);
    const stoppedNow = stopped(now, origin);
    const extra = sum(stoppedNow) - sum(stoppedBefore);
    if (Math.abs(extra) <= SOME) continue;
    for (const [reading, dots] of lastOf(extra > 0 ? stoppedNow : stoppedBefore, Math.abs(extra)))
      add(extra > 0 ? kind.lostAt : kind.sparedAt, Math.min(last, reading), dots);
  }

  let usual = 0;
  let missing = 0;
  let waiting = 0;
  let sent = 0;
  /** The last reading at which something was still late, or had just been lost or turned away. */
  let behindAt = 0;
  /** Whether something is late at the end, or was lost in the last second. */
  let stillBehind = false;
  for (const kind of kinds.values()) {
    const { held, lateAt, lostAt, sparedAt } = kind;
    const each = kind.done ? kind.delivered / kind.done : kind.arrived / kind.all;
    // One in three of a kind gets to one of three equal targets.
    const part = partOf(kind, each);
    // When nothing more gets there, what was there is all that meets the outage.
    if (!kind.met && !kind.metOpen) Object.assign(kind, kind.there);
    const met = Math.max(kind.metShort, kind.met + each * kind.metOpen);
    const weight = kind.sent ? each * kind.sent : part && met / part;
    usual += weight;
    const gone = Math.max(0, kind.gone - kind.spared);
    let heldUp = 0;
    for (const { short, messages } of held.values()) {
      heldUp += Math.max(0, short);
      waiting += Math.max(0, messages);
    }
    sent += kind.sent;
    const short = gone + Math.max(0, heldUp - Math.max(0, kind.spared - kind.gone));
    if (short > SOME && weight) {
      const own = met && (part * kind.metShort) / met;
      // Of those sent while it's down, only what normally arrives by the end can be seen missing. What those sent
      // before or after are short of (by a second pass, say) has no such limit: it's out of all that traffic delivers.
      const others =
        (kind.sentShort && kind.sentShort / kind.usual) +
        Math.max(0, kind.short - kind.metShort - kind.sentShort) / weight;
      missing += weight * Math.min(1, (own + others) * (short / kind.short));
    }
    let more = 0;
    for (let i = 0; i <= last; i++) {
      more += lateAt.get(i) ?? 0;
      // Each one spared makes up for one lost at about the same moment.
      let left = lostAt.get(i) ?? 0;
      for (let j = i - slack; j <= i + slack && left > 0; j++) {
        const part = Math.min(left, sparedAt.get(j) ?? 0);
        if (part) add(sparedAt, j, -part);
        left -= part;
      }
      if (more > 0 || left > SOME) behindAt = Math.max(behindAt, i);
      stillBehind ||= (more > 0 && i === last) || (left > SOME && i > last - slack);
    }
  }
  const behindMs = behindAt * SAMPLE_MS;
  return {
    /** Null: nothing arrives anywhere. */
    missing: usual ? (100 * missing) / usual : null,
    /** Messages still held up at the end, less those that normally are. */
    waiting,
    recoveredMs: (waiting && waiting >= FEW * sent) || stillBehind ? null : Math.max(0, behindMs - backMs),
  };
}
