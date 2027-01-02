import type { DiagramEdge, Simulation } from "../model/types";
import type { CompiledEdge } from "../sim/topology";
import { createSimulationRun } from "../sim/simulation";
import { STEP } from "../sim/timing";
import type { EdgeSimProps, SimulationRun } from "../sim/types";
import type { Arrivals } from "./arrivals";
import { createLuck, type Sent } from "./commonLuck";
import { isBroker, type CheckContext } from "./context";
import { seedOf } from "./runSeed";
import { OUTAGE_MS, type OutagePlan } from "./outagePlan";

// What one outage did, message by message, for What breaks first. Both runs send the same messages with the same luck
// (commonLuck.ts), so each message is compared with itself: how often it arrived, whether it was lost, and when none of
// it was on its way any more. Nothing is left to chance, so no difference has to be explained away.

/** A run is read this often, simulated: the drill report's own interval. */
export const SAMPLE_MS = 500;
/** Anything less is rounding: a message can arrive, or be lost, in parts that never add up to quite one. */
export const SOME = 1e-6;

/** What a component counts when something goes wrong there, but for what it loses: whoever sent that may have to know. */
const WRONG = ["rejected", "deadLettered", "timedOut", "shortCircuited"] as const;
const FIELDS = ["deadLettered", "rejected", "dropped", "timedOut", "shortCircuited", "processed", "degraded"] as const;
type Field = (typeof FIELDS)[number];

interface Event {
  at: number;
  dots: number;
  node: string;
  /** The share of the job a fallback answered: what didn't get to the stores on its way was answered all the same. */
  degraded?: number;
}

/** With how much of a message it was, and the way it came (HandledMessage.lane). */
interface Arrived extends Event {
  size: number;
  way: number;
}

export interface Moment {
  at: number;
  dots: number;
}

/** Something lost: the connection it came along, and whether that was because something was down, or cut, just then. */
interface Loss {
  origin?: number;
  /** When it failed, and when nobody had answered for it: only then it's lost. */
  at: number;
  told: number;
  node: string;
  dots: number;
  via?: string;
  out: boolean;
}

type Lists<T = Event> = readonly (readonly T[] | undefined)[];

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
  arrived: Lists<Arrived>;
  lost: Lists;
  /** By way: the one it goes on from, the component that sent it on, and whether that waits for the answer. */
  lanes: ReadonlyMap<number, { way: number; by: string; waits: boolean }>;
  /** By component: how often something went wrong there and when, but for what was lost. */
  harm: ReadonlyMap<string, readonly Readonly<Moment>[]>;
  losses: readonly Loss[];
  /** By component: how many wait there, after each step of the simulation. The first is the start. */
  waiting: ReadonlyMap<string, Readonly<Float64Array>>;
  /** When none of its copies was on its way any more. Missing: some still were at the end. */
  done: readonly (number | undefined)[];
  /** Where those that still were are, or get to next. */
  still: readonly (ReadonlySet<string> | undefined)[];
  /** By component: when it first handled a message, by message number. */
  handled: ReadonlyMap<string, readonly (number | undefined)[]>;
  /** By component, in a run asked for them. */
  visits: ReadonlyMap<string, Readonly<Visits>>;
  /** By connection, likewise: from when a message leaves along it until it's handled. */
  ways: ReadonlyMap<string, Readonly<Visits>>;
  /** Components whose callers wait for the answer. */
  answering: ReadonlySet<string>;
  /** Each component's own counters at the end, and how many of its calls its fallbacks answered. */
  totals: ReadonlyMap<string, Readonly<Record<Field | "lost" | "fallback", number>>>;
}

/** A run that keeps an account of its messages. Call `read` after every STEP, so no peak is missed, and `account` at the end. */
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
  const arrived: Arrived[][] = [];
  const lost: Event[][] = [];
  const lostAt = new Map<string, number>();
  const losses: Loss[] = [];
  /** Counted before there is a run: one that starts with more than a limit takes turns some away as it's made. */
  let steps = 0;
  const harm = new Map(ctx.diagram.nodes.map(({ id }): [string, Moment[]] => [id, []]));
  const waiting = new Map(
    ctx.diagram.nodes.map(({ id }) => [id, new Float64Array(Math.ceil(simulation.durationMs! / STEP) + 1)]),
  );
  const handled = new Map(ctx.diagram.nodes.map(({ id }): [string, (number | undefined)[]] => [id, []]));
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
  const lanes = new Map<number, { way: number; by: string; waits: boolean }>();
  const senders = new Map(ctx.topology.edges.map((e) => [e.id, e]));
  const own = createLuck(seed, {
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
    answered: (node, dots) => refusedThenAnswered.set(node, (refusedThenAnswered.get(node) ?? 0) + dots),
  });
  const luck: typeof own = {
    ...own,
    lane(from = 0, name) {
      const lane = own.lane(from, name);
      // By a connection's id, or a list that starts with the component: a broker, or a cache.
      if (!lanes.has(lane)) {
        const sent = senders.get(name);
        const by: string = sent?.from ?? JSON.parse(name)[0];
        lanes.set(lane, { way: from, by, waits: sent?.sync ?? !isBroker(ctx, by) });
      }
      return lane;
    },
  };
  const run = createSimulationRun(ctx.diagram, simulation, {
    seed,
    luck,
    onHandled(h) {
      if (h.answers) answering.add(h.node);
      const times = arrivals(h);
      const { origin, node, at } = h;
      if (origin === undefined) return;
      handled.get(node)![origin] ??= at;
      const { degraded } = h;
      if (times || (degraded && !h.answers))
        (arrived[origin] ??= []).push({
          at,
          dots: h.dots * times,
          size: h.dots,
          way: h.lane ?? 0,
          node,
          ...(degraded && { degraded }),
        });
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
      losses.push({ origin, at, told: (steps + 1) * STEP, node, dots, via: connection, out });
      if (origin !== undefined) (lost[origin] ??= []).push({ at, dots, node });
      lostAt.set(node, (lostAt.get(node) ?? 0) + dots);
    },
  });
  run.setTraceActions(false);
  const count = (node: string, field: Field | "backlog") => run.engine.measure({ node, field }) ?? 0;
  // This is asked at every step, so only of components where it can happen.
  const has = (policy: "breaker" | "fallback") => (e: DiagramEdge) =>
    [e.props?.caller, simulation.setup?.edges?.[e.id]?.caller].some((c) => (c as EdgeSimProps["caller"])?.[policy]);
  const asked = ctx.diagram.nodes.map(({ id }) => {
    const calls = ctx.diagram.edges.filter((e) => e.from === id && (e.kind ?? "sync") === "sync");
    const can = {
      rejected: true,
      deadLettered: isBroker(ctx, id),
      timedOut: calls.length > 0,
      shortCircuited: calls.some(has("breaker")),
    };
    return {
      id,
      wrong: WRONG.filter((field) => can[field]).map((field) => ({ node: id, field })),
      standsIn: calls.some(has("fallback")),
      backlog: { node: id, field: "backlog" as const },
      before: 0,
      harm: harm.get(id)!,
      waits: waiting.get(id)!,
    };
  });
  let seen = 0;
  /** The messages some of which is still on its way. */
  const open: { origin: number; family: Sent["family"] }[] = [];
  return {
    run,
    read(at) {
      steps++;
      // Those that are there when it would go down. One that failed there before, and comes back later, isn't.
      if (at === startMs)
        run.engine.whereabouts!((origin, node) => {
          const of = visits.get(node);
          if (origin !== undefined && of?.first[origin]) of.met[origin] ||= THERE;
        });
      for (; seen < luck.messages.length; seen++) open.push({ origin: seen, family: luck.messages[seen].family });
      let left = 0;
      for (const one of open) {
        if (one.family.alive > one.family.parked) open[left++] = one;
        else done[one.origin] = at;
      }
      open.length = left;
      const { engine } = run;
      for (const of of asked) {
        let all = of.standsIn ? engine.fallbackCalls(of.id) : 0;
        for (const field of of.wrong) all += engine.measure(field)!;
        if (all > of.before + SOME) of.harm.push({ at, dots: all - of.before });
        of.before = all;
        of.waits[steps] = engine.measure(of.backlog)!;
      }
    },
    account() {
      const still: Set<string>[] = [];
      run.engine.whereabouts!((origin, node) => {
        if (origin !== undefined) (still[origin] ??= new Set()).add(node);
      });
      return {
        messages: luck.messages.map(({ kind, bornAt, choices }) => ({ kind, bornAt, choices })),
        arrived,
        lanes,
        // Reported once it's known that no caller answered for it, which can be later than it was dropped.
        lost: lost.map((events) => events.sort((a, b) => a.at - b.at)),
        harm,
        losses,
        waiting,
        done,
        still,
        handled,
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

/** One message's arrivals that came the same way, and where that way goes on, by the component that handled it. */
type Way = Map<string, { at: number; own: Arrived[]; next: Set<number> }>;
type Arrival = Pick<Event, "node" | "dots">;

/**
 * One message's arrivals without the copies. Each way it takes counts once: an order and its shipment come to the same
 * queue two ways, and what is asked or delivered again comes the same way as before. Where one of several components
 * handles it (consumers of a queue, targets of a gateway) a second one that gets it done only gets what the first ones
 * left: a copy, or the other part of a dot. First comes the one that had it in `usually`, then whichever was first.
 */
function withoutCopies(
  { arrived, lanes }: Account,
  other: Account,
  origin: number,
  leads: Leads,
  usually?: Account,
): Arrival[] {
  const events = arrived[origin];
  if (!events) return [];
  if (events.length === 1 && !events[0].degraded) return [...events];
  const tree = new Map<number, Way>();
  const step = (way: number, node: string, at: number) => {
    let by = tree.get(way);
    if (!by) tree.set(way, (by = new Map()));
    let here = by.get(node);
    if (!here) by.set(node, (here = { at, own: [], next: new Set() }));
    here.at = Math.min(here.at, at);
    return here;
  };
  for (const e of events) {
    step(e.way, e.node, e.at).own.push(e);
    for (let way = e.way, from = lanes.get(way); from; way = from.way, from = lanes.get(way))
      step(from.way, from.by, e.at).next.add(way);
  }
  const before = new Set<string>();
  for (const { way, node } of usually?.arrived[origin] ?? []) {
    before.add(`${way} ${node}`);
    for (let from = usually!.lanes.get(way); from; from = usually!.lanes.get(from.way))
      before.add(`${from.way} ${from.by}`);
  }
  /** How much of the message came this way: a dot can be split. */
  const size = (way: number): number =>
    Math.min(
      1,
      [...tree.get(way)!.values()].reduce((sum, { own, next }) => sum + Math.max(once(own), ...[...next].map(size)), 0),
    );
  const count = (way: number): Arrival[] => {
    const all: Arrival[] = [];
    const by = [...tree.get(way)!]
      .map(([node, { at, own, next }]) => {
        const [calls, on] = [true, false].map((waits) => [...next].filter((to) => lanes.get(to)!.waits === waits));
        return { node, at, own, calls, on, done: Math.max(once(own), ...on.map(size)) };
      })
      .sort(
        (a, b) =>
          Number(b.done > SOME) - Number(a.done > SOME) ||
          Number(before.has(`${way} ${b.node}`)) - Number(before.has(`${way} ${a.node}`)) ||
          a.at - b.at,
      );
    // Done once: where it ends, and what goes on from there.
    let left = 1;
    for (const { node, own, on, done } of by) {
      const gets = Math.min(left, done);
      left -= gets;
      if (gets <= SOME) continue;
      let dots = best(own);
      // A fallback counts for what it answered, as in the percentage.
      const degraded = Math.max(0, ...own.map((e) => e.degraded ?? 0));
      if (degraded) {
        const same = other.arrived[origin]?.filter((e) => e.way === way && e.node === node) ?? [];
        dots += Math.max(0, best(same) - dots) * degraded;
      }
      for (const e of [...(dots ? [{ node, dots }] : []), ...on.flatMap(count)])
        all.push({ node: e.node, dots: (e.dots * gets) / done });
    }
    // What the calls on the way did stays done, also where the one that made them never got to the end. Another one's calls
    // to the same place do it again.
    const did = new Map<string, { dots: number; most: number }>();
    const earlier: string[] = [];
    left = 1;
    for (const { node, calls } of by) {
      const made = Math.max(0, ...calls.map(size));
      if (made <= SOME) continue;
      const gets = Math.min(left, made);
      left -= gets;
      const places = new Map<string, number>();
      for (const e of calls.flatMap(count)) places.set(e.node, (places.get(e.node) ?? 0) + e.dots);
      for (const [place, dots] of places) {
        const of = did.get(place) ?? { dots: 0, most: 0 };
        of.most = Math.max(of.most, dots / made);
        of.dots = earlier.some((id) => leads(id, place))
          ? Math.min(of.most, of.dots + dots)
          : of.dots + (dots * gets) / made;
        did.set(place, of);
      }
      earlier.push(node);
    }
    for (const [node, { dots }] of did) all.push({ node, dots });
    return all;
  };
  return count(0);
}
const once = (events: readonly Arrived[]) =>
  Math.min(
    1,
    events.reduce((all, e) => all + e.size, 0),
  );
/** What one whole message of these delivers: a job can arrive in several stores. */
function best(events: readonly Arrived[]): number {
  let left = 1;
  let all = 0;
  for (const { size, dots } of [...events].sort((a, b) => b.dots / b.size - a.dots / a.size)) {
    const part = Math.min(left, size);
    left -= part;
    all += (dots * part) / size;
  }
  return all;
}

/**
 * How many messages arrived at each place, normally and now, without copies. `as` says which place a component counts
 * for. And how many copies one run has more than the other, in all places that `counts`: the percentage takes those for
 * messages.
 */
export function placesOf(
  normal: Account,
  now: Account,
  as: (node: string) => string,
  leads: Leads,
  counts: (node: string) => boolean = () => true,
): { normally: Map<string, number>; now: Map<string, number>; copies: number } {
  const places = [new Map<string, number>(), new Map<string, number>()] as const;
  let copies = 0;
  for (let origin = 0; origin < Math.max(normal.arrived.length, now.arrived.length); origin++) {
    const [extra, extraNow] = [[normal, now, undefined] as const, [now, normal, normal] as const].map(
      ([of, other, usually], run) => {
        let more = sum(answered(of.arrived[origin], other.arrived[origin]).filter((e) => counts(e.node)));
        for (const { node, dots } of withoutCopies(of, other, origin, leads, usually)) {
          places[run].set(as(node), (places[run].get(as(node)) ?? 0) + dots);
          if (counts(node)) more -= dots;
        }
        return more;
      },
    );
    copies += Math.abs(extraNow - extra);
  }
  return { normally: places[0], now: places[1], copies };
}

/** One message in one run: where it arrived, when none of it was on its way any more, and if some still was, where. */
interface Trip {
  arrived: readonly Event[];
  /** Infinity: some still was. */
  done: number;
  still?: ReadonlySet<string>;
}

/** Whether what is at one component can still get to another. */
export type Leads = (from: string, to: string) => boolean;

/** What is held up at the end of one run, and isn't in another with the same message. */
interface Behind {
  /** How much hasn't arrived at the end but still can. */
  short: number;
  /** Where that would arrive. Undefined: at the end nothing was held up. */
  held?: string;
}

/**
 * How `b` is behind `a` at the end, the same message: held up is whatever is still on its way. A copy that never comes was
 * lost, or turned away, unless one still on its way can get there.
 */
function behind(a: Trip, b: Trip, leads: Leads): Behind {
  const span: Behind = { short: 0 };
  if (a.done < b.done && b.still) span.held = "";
  // Arrival by arrival at the same place, in order, part by part.
  const left = b.arrived.map((e) => ({ ...e }));
  const where = new Set<string>();
  for (const { node, dots } of a.arrived) {
    let due = dots;
    for (const e of left) {
      if (due <= SOME) break;
      if (e.node !== node || e.dots <= SOME) continue;
      const part = Math.min(due, e.dots);
      due -= part;
      e.dots -= part;
    }
    if (due > SOME && b.still && [...b.still].some((id) => leads(id, node))) {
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
  /** The sources that wait for an answer. Their answers and what arrives further on are counted each by themselves. */
  waits: (node: string) => boolean = () => false,
): {
  /** Null: nothing arrives anywhere. */
  missing: number | null;
  /** Messages still held up at the end, less those that normally are. */
  waiting: number;
} {
  const all = measured(normal, now, plan, target, leads);
  const isMet = (answers: boolean) =>
    normal.arrived.some((events) => events?.some(({ node }) => waits(node) === answers));
  /** Only the answers, or only the rest. */
  const only = (of: Account, answers: boolean): Account => {
    const arrived = of.arrived.map((events) => events?.filter(({ node }) => waits(node) === answers));
    if (!answers) return { ...of, arrived };
    // Once it's answered nothing more is to come, though a copy of it may still wait in a queue.
    const done = [...of.done];
    for (const [origin, events] of arrived.entries())
      if (events && sum(events) > 1 - SOME)
        done[origin] = Math.min(done[origin] ?? Infinity, readingOf(events.at(-1)!.at) * SAMPLE_MS);
    return { ...of, arrived, done };
  };
  // Nothing that happens further on makes up for an answer that never came, nor the other way round.
  const parts = isMet(true)
    ? [true, false].flatMap((answers) =>
        isMet(answers) ? [measured(only(normal, answers), only(now, answers), plan, target, leads)] : [],
      )
    : [all];
  let usual = 0;
  let missing = 0;
  // Each part has the same kinds in the same order. What one is short of beyond the outage's own traffic counts up to all
  // that the kind delivers, in both parts together: a place that stays stuck loses more than its own share of it.
  for (const i of all.kinds.keys()) {
    const normally = parts.reduce((sum, { kinds }) => sum + kinds[i].usual, 0);
    usual += normally;
    missing += Math.min(
      normally,
      parts.reduce((sum, { kinds }) => sum + kinds[i].missing, 0),
    );
  }
  return { missing: usual ? (100 * missing) / usual : null, waiting: all.waiting };
}

/** What each kind normally delivers of the outage's traffic, and what it is short of, which can be more. */
function measured(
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
    const later = hold(nowBehind, all - got, 1);
    let sooner = 0;
    if (got >= all - SOME) sooner = hold(usuallyBehind, got - all, -1);

    const lostBefore = normal.lost[origin] ?? [];
    if (all > got + SOME) {
      kind.gone += all - got - later;
      kind.short += all - got;
      // Only a message that normally doesn't get through (all the way) can take the place of one that now doesn't.
    } else if (got > all + SOME && (!all || lostBefore.length)) kind.spared += got - all - sooner;
  }

  let waiting = 0;
  const shares = [...kinds.values()].map((kind) => {
    const each = kind.done ? kind.delivered / kind.done : kind.arrived / kind.all;
    // One in three of a kind gets to one of three equal targets.
    const part = partOf(kind, each);
    // When nothing more gets there, what was there is all that meets the outage.
    if (!kind.met && !kind.metOpen) Object.assign(kind, kind.there);
    const met = Math.max(kind.metShort, kind.met + each * kind.metOpen);
    const weight = kind.sent ? each * kind.sent : part && met / part;
    const gone = Math.max(0, kind.gone - kind.spared);
    let heldUp = 0;
    for (const { short, messages } of kind.held.values()) {
      heldUp += Math.max(0, short);
      waiting += Math.max(0, messages);
    }
    const short = gone + Math.max(0, heldUp - Math.max(0, kind.spared - kind.gone));
    if (short > SOME && weight) {
      const own = met && (part * kind.metShort) / met;
      // Of those sent while it's down, only what normally arrives by the end can be seen missing. What those sent
      // before or after are short of (by a second pass, say) has no such limit: it's out of all that traffic delivers.
      const others =
        (kind.sentShort && kind.sentShort / kind.usual) +
        Math.max(0, kind.short - kind.metShort - kind.sentShort) / weight;
      return { usual: weight, missing: weight * (own + others) * (short / kind.short) };
    }
    return { usual: weight, missing: 0 };
  });
  return { kinds: shares, waiting };
}

/**
 * How many messages one run lost for good, where `Account.lost` has every attempt that failed: each message once per
 * component that lost it and didn't handle it after that (so also once per caller left without an answer), with nothing of
 * it on its way any more. Where arrivals count (`counts`; undefined: leave that component out), only if fewer of them
 * than in the `other` run. So a delivery that worked the second time isn't a lost message.
 */
export function lostForGood(
  account: Account,
  other?: Account,
  counts: (node: string) => boolean | undefined = () => true,
): number {
  let all = 0;
  for (const [origin, events] of account.lost.entries()) {
    if (!events || account.done[origin] === undefined) continue;
    const [now, then] = [account.arrived[origin], other?.arrived[origin]];
    const short = !other || sum(answered(then, now)) > sum(answered(now, then)) + SOME;
    const gone = new Map<string, number>();
    for (const { at, node, dots } of events) {
      const counted = counts(node);
      if (counted === undefined || (counted && !short)) continue;
      // A broker has handled what it took in, and can give up on it later.
      if ((account.handled.get(node)?.[origin] ?? -1) >= at) continue;
      gone.set(node, Math.min(1, (gone.get(node) ?? 0) + dots));
    }
    all += [...gone.values()].reduce((some, dots) => some + dots, 0);
  }
  return all;
}
