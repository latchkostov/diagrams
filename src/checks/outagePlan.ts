import type { Simulation, TimelineAction } from "../model/types";

// What breaks first, the parts both sides need: what the worker reports, and the one simulation it plays per component
// (so Live can play the very same one). No engine import: the Checks card reads this on the main thread.

/** How long each component is down, and how long the run goes on after it comes back, simulated. */
export const OUTAGE_MS = 10_000;
export const AFTER_MS = 15_000;
/** Shares are whole percentages: below this one, a missing share says "under 1%". */
export const SMALL_SHARE = 1;

export const SWEEP_LIMITS = {
  /** Wall-clock time for the whole sweep. Components not finished within it are named as not tried. */
  wallMs: 60_000,
  /** Simulated time a saved simulation plays, at most. */
  simulatedMs: 60_000,
} as const;

/** Boundaries, and connections, a sweep tries at most: the busiest of them. */
export const MOST = 12;

/** What is taken down: a component, a boundary with what is in it, or the connection between two components. */
export type OutageKind = "component" | "boundary" | "connection";
export interface OutageTarget {
  kind: OutageKind;
  id: string;
}
export const targetKey = ({ kind, id }: OutageTarget) => `${kind}:${id}`;

/** A boundary's components, those in boundaries inside it included. */
export interface BoundaryMembers {
  /** Those that go down with it. */
  down: string[];
  /** Those that keep going: what sends the traffic, and somebody else's services. */
  keeps: string[];
}

/** What one source sent in the time played. */
export interface SourceTraffic {
  node: string;
  /** Real messages, as many as the engine started there. */
  count: number;
  /**
   * Real messages a second, the least and the most in that time. Missing: it only sent some at set moments. `more`: it
   * sent some at set moments besides.
   */
  rate?: { low: number; high: number; more?: true };
}

/** What the sweep played, and against what. */
export interface OutagePlan {
  /** The traffic, with nothing down: a saved simulation without its own outages, or the diagram's own rates. */
  simulation: Simulation;
  /** What was sent in the run with nothing down, most first. An outage's run is sent the same. */
  sent: SourceTraffic[];
  /** When each component goes down. */
  startMs: number;
  /** The simulation is longer than the sweep plays: its end-of-run expectations aren't judged. */
  cut: boolean;
  /** Every component to take down, busiest first, so a sweep that ends early has tried the ones that matter most. */
  candidates: string[];
  /** Components no message can reach: taking them down would show nothing. */
  idle: string[];
  /** Components so few messages reach that the run with nothing down had none to show. */
  rare: string[];
  /** Whole boundaries to take down after the components, busiest first. */
  boundaries: string[];
  /** Connections to cut after those, busiest first. */
  connections: string[];
  /** How many more of each there are than a sweep tries. */
  beyond: { boundaries: number; connections: number };
  /** The run with nothing down already loses messages; every count here is on top of those. */
  baselineLoses: boolean;
  /** The run with nothing down ends with messages piling up faster than they're handled: the shares are rough. */
  baselinePilesUp: boolean;
}

/** Everything a sweep tries, in its order. */
export const targetsOf = (plan: Pick<OutagePlan, "candidates" | "boundaries" | "connections">): OutageTarget[] => {
  const all = (kind: OutageKind, ids: readonly string[]) => ids.map((id) => ({ kind, id }));
  return [
    ...all("component", plan.candidates),
    ...all("boundary", plan.boundaries),
    ...all("connection", plan.connections),
  ];
};

/**
 * From coming back until everything was back to normal (src/checks/outageTrouble.ts). Null: it wasn't at the end of the
 * simulation. "unknown": the simulation ends too soon to tell.
 */
export type Recovery = number | null | "unknown";
/** A time as it's shown, to a tenth of a second: what there is at that moment has happened by then. */
export const toTenth = (ms: number) => Math.ceil(ms / 100) * 100;

/** What one outage did, on top of what the same run does with nothing down. Real messages. */
export interface OutageOutcome {
  /** The component that was down; or the boundary or the connection, which then says more below. */
  node: string;
  boundary?: BoundaryMembers;
  connection?: { from: string; to: string };
  /**
   * Percent (whole, or what there is between 0 and 1) of what the traffic this met normally delivers that hadn't
   * arrived when the run ended: that the last component on its way hadn't handled (src/checks/arrivals.ts). Null: in this diagram, what goes by this
   * component isn't on the way to such an end, so there's no share to give.
   */
  missing: number | null;
  /** How many more messages are lost for good than with nothing down, each counted once (lostForGood). */
  lost: number;
  /** Where none are: how many more attempts failed all the same. They were made again, or a dead-letter queue has them. */
  attempts?: number;
  deadLettered: number;
  /** Turned away by a rate limit or a quota: not lost by the engine's count, and not arrived either. */
  refused: number;
  /** Still held up when the run ended, less those that normally are. Back to normal allows for a few. */
  waiting: number;
  callers: string[];
  /** Callers that answered from a fallback, and how many requests more that completed. They count as arrived. */
  fallback: { node: string; requests: number }[];
  recoveredMs: Recovery;
  /** Saved expectations that hold with nothing down and fail with this down. */
  failed: string[];
}

/** What one outage did before anything is rounded, or left out, for the ranking: what What would help? compares. */
export interface OutageMeasure {
  /** Percent of the traffic that didn't arrive, exactly. Null as in OutageOutcome.missing. */
  share: number | null;
  recoveredMs: Recovery;
  /** Answers that each caller gave from a fallback, in the whole run. Real ones. */
  standIns: Record<string, number>;
  /** Every saved expectation that was decided, whatever the run with nothing down makes of it. */
  expectations: { id: string; label: string; met: boolean }[];
  /**
   * How many simulated messages more, or fewer, than with nothing wrong: answered at each source that waits, by the engine's
   * own count; and arrived at each other place where traffic ends, without copies.
   */
  places: Record<string, number>;
  /** Copies of messages that `share` takes for messages, more or fewer than with nothing wrong. Missing: none. */
  copies?: number;
  /** Messages that several components handled, in this run or with nothing wrong: `places` can count those twice. Missing: none. */
  twice?: number;
}

/** When things happen in one outage, for the drill sheet: times from its start, unless they say otherwise. Real messages. */
export interface OutageMoments {
  /**
   * Each component that had trouble (src/checks/outageTrouble.ts), and when that began, soonest first. One that was down
   * can have it too, once it is back.
   */
  noticed: { node: string; fromMs: number }[];
  /** When any of them last had trouble. Undefined: nobody had. */
  lastMs?: number;
  /** What the run with nothing down loses, sets aside and turns away all the same. */
  usual: { lost: number; attempts?: number; deadLettered: number; refused: number };
  /**
   * Where much more waited at its fullest than with nothing down, most first: the most that waits normally and in the outage,
   * when that was, and whether more than normally still waits when the run ends.
   */
  queues: { node: string; usual: number; most: number; mostMs: number; left: boolean }[];
  /** Messages some of which is still on its way when the run ends: how many more than with nothing down, and then. */
  open: { more: number; usual: number };
  /**
   * How long 95 of 100 answers to one source took at most, in ms: the slowest in the outage. Missing: none had enough
   * answers both before and during it to tell.
   */
  answers?: { node: string; before: number; during: number };
  /** How many real messages a simulated one stands for. */
  scale: number;
}

/** How long a run goes on after the component is back: a saved simulation's can be longer than AFTER_MS. */
export const watchedMs = ({ simulation, startMs }: Pick<OutagePlan, "simulation" | "startMs">) =>
  (simulation.durationMs ?? 0) - startMs - OUTAGE_MS;

/** Nearly all of it: what rounds to 100% and isn't. */
export const NEARLY_ALL = 99.5;
/** Less than this much of a percent is rounding. */
const EXACT = 1e-6;
/** A whole percentage, or what there is below 1. All and nothing are only ever exactly that: see outageShareShort. */
export const wholeShare = (percent: number) =>
  percent > 100 - EXACT
    ? 100
    : percent >= NEARLY_ALL
      ? NEARLY_ALL
      : percent >= 1
        ? Math.round(percent)
        : percent > EXACT
          ? percent
          : 0;

export const targetOf = (o: Pick<OutageOutcome, "node" | "boundary" | "connection">): OutageTarget => ({
  kind: o.boundary ? "boundary" : o.connection ? "connection" : "component",
  id: o.node,
});

/** How much of a plan has been tried: the components, then the boundaries and connections. */
export function outagesTried(plan: OutagePlan, outcomes: readonly OutageOutcome[]) {
  // One that was asked for by name needn't be among those a sweep tries.
  const planned = new Set(targetsOf(plan).map(targetKey));
  const tried = outcomes.map(targetOf).filter((target) => planned.has(targetKey(target)));
  const done = tried.filter((target) => target.kind === "component").length;
  const total = plan.candidates.length;
  return { done, total, more: { done: tried.length - done, total: planned.size - total } };
}

/**
 * Lasting harm: messages lost, attempts that failed, messages set aside, refused or still held up at the end, or an
 * expectation that fails. Or nobody can tell: the rest are said to have caught up by the end.
 */
export const harmful = (o: OutageOutcome) =>
  typeof o.recoveredMs !== "number" ||
  o.lost > 0 ||
  !!o.attempts ||
  o.deadLettered > 0 ||
  o.refused > 0 ||
  o.failed.length > 0 ||
  shownShare(o) > 0;

/** What the ranking compares: the share as the card shows it. No share ranks as the smallest. */
export const shownShare = (o: OutageOutcome) => (o.missing && o.missing >= SMALL_SHARE ? o.missing : 0);

/**
 * Worst first: the larger missing share, then more messages lost, then the slower recovery, then the diagram's reading
 * order (`rank`), then by id, whichever finished first. Shares compare as they're shown, so a row never sits above another for a difference nobody can see.
 */
export function outageOrder(rank: (node: string) => number) {
  // Not known is later than any that is: there was trouble up to shortly before the end.
  const recovery = ({ recoveredMs: ms }: OutageOutcome) => (ms === "unknown" ? Number.MAX_VALUE : (ms ?? Infinity));
  return (a: OutageOutcome, b: OutageOutcome): number =>
    shownShare(b) - shownShare(a) ||
    b.lost - a.lost ||
    (recovery(a) === recovery(b) ? 0 : recovery(b) - recovery(a)) ||
    rank(a.node) - rank(b.node) ||
    byId(a, b);
}
const byId = (a: OutageOutcome, b: OutageOutcome) => (a.node < b.node ? -1 : 1);

/** How a target goes down, or comes back: these faults at the same moment. */
function faultsOf({
  node,
  boundary,
  connection,
  slow,
}: Down): ((on: boolean) => Extract<TimelineAction, { do: "fault" }>)[] {
  if (slow) return [(on) => ({ do: "fault", fault: { kind: "slow", node, factor: on ? SLOW_TIMES : 1 } })];
  if (connection) return [(cut) => ({ do: "fault", fault: { kind: "link", edge: node, cut } })];
  if (!boundary) return [(down) => ({ do: "fault", fault: { kind: "node", node, down }, drill: "dependency-outage" })];
  // The boundary's own fault takes everything in it down: only right when nothing in it keeps going.
  if (!boundary.keeps.length)
    return [(down) => ({ do: "fault", fault: { kind: "boundary", boundary: node, down }, drill: "zone-outage" })];
  return boundary.down.map((node) => (down) => ({ do: "fault", fault: { kind: "node", node, down } }));
}

/** What goes down; or, for What would help? alone, the component that is only slow. */
export type Down = Pick<OutageOutcome, "node" | "boundary" | "connection"> & { slow?: true };
/** How many times as long a slow component takes for everything. */
export const SLOW_TIMES = 5;

/** Points apart, at most, that two shares say about the same. */
const ABOUT = 5;

/**
 * The outages of one kind, worst first, and those that do no lasting harm in the diagram's reading order. The one that
 * was `asked` for by itself is in the ranking whatever else it equals.
 */
export function rankOutages(
  outcomes: readonly OutageOutcome[],
  kind: OutageKind,
  rank: (id: string) => number,
  asked?: string | null,
): { worst: OutageOutcome[]; safe: OutageOutcome[]; same: OutageOutcome[] } {
  const own = outcomes.filter((o) => targetOf(o).kind === kind);
  const components = new Map(outcomes.flatMap((o) => (o.boundary || o.connection ? [] : [[o.node, o]])));
  /** A cut that costs about what its target's own outage does says nothing the components don't. */
  const isSame = (o: OutageOutcome) => {
    const target = o.connection && components.get(o.connection.to);
    return (
      !!target &&
      o.node !== asked &&
      harmful(target) &&
      (o.missing === null) === (target.missing === null) &&
      Math.abs(shownShare(o) - shownShare(target)) <= ABOUT &&
      typeof o.recoveredMs === typeof target.recoveredMs &&
      o.failed.join("\n") === target.failed.join("\n")
    );
  };
  const worst = own.filter(harmful).sort(outageOrder(rank));
  return {
    worst: worst.filter((o) => !isSame(o)),
    safe: own.filter((o) => !harmful(o)).sort((a, b) => rank(a.node) - rank(b.node) || byId(a, b)),
    same: worst.filter(isSame),
  };
}

/** The simulation with one outage (a component's, by its id alone): what the sweep plays, and what Play opens in Live. */
export function outageSimulation(
  plan: Pick<OutagePlan, "simulation" | "startMs">,
  outage: string | Down,
  { id = "outage", title = "" } = {},
): Simulation {
  const faults = faultsOf(typeof outage === "string" ? { node: outage } : outage);
  const steps = (atMs: number, on: boolean) => faults.map((fault) => ({ atMs, action: fault(on) }));
  return {
    ...plan.simulation,
    id,
    title,
    timeline: [
      ...(plan.simulation.timeline ?? []),
      ...steps(plan.startMs, true),
      ...steps(plan.startMs + OUTAGE_MS, false),
    ],
  };
}
