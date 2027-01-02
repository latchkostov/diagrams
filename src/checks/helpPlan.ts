import type { ApiEndpoint } from "../model/admission";
import type { DiagramFile } from "../model/types";
import { SWEEP_LIMITS, type OutageMeasure } from "./outagePlan";

// What would help?, the parts both sides need: the changes there are to try, and how two outages compare. No engine
// import: the Checks card reads this on the main thread. docs/research/what-would-help.md has the reasons.

/** What the component goes through: an outage, ten seconds of being slow, or a cut of one connection to it. */
export type HelpTrouble = "down" | "slow" | "cut";

/** The settings it tries, in the order a request meets them. Also the order of the results: never best first. */
export const HELP_KINDS = ["timeout", "retry", "breaker", "fallback", "replicas", "queue"] as const;
export type HelpKind = (typeof HELP_KINDS)[number];

/** One setting changed: on every call into the component that lacks it, or on the component itself. */
export interface HelpChange {
  kind: HelpKind;
  /** The connections, or the component, and the props each gets. What Try it edits is exactly what was played. */
  edits: { id: string; props: Record<string, unknown> }[];
  /** The timeout or the longest wait in a queue (ms), or how many replicas run with it. */
  value?: number;
  /** The diagram's number of replicas, where the simulation runs another (its Capacity ×). */
  setTo?: number;
  /** Retries that were there already, and only get a limit. */
  limitOnly?: boolean;
  /** The calls into the component that stay as they are, by why. */
  left?: { why: HelpLeft; edges: string[] }[];
  /** Retries that take for granted that requests are safe to repeat: the diagram doesn't say. */
  repeats?: boolean;
}

/** The diagram with a change made: what is played, and what Try it makes of it. */
export function withChange(diagram: DiagramFile, { edits }: Pick<HelpChange, "edits">): DiagramFile {
  const props = new Map(edits.map((e) => [e.id, e.props]));
  const changed = <T extends { id: string; props?: Record<string, unknown> }>(item: T): T =>
    props.has(item.id) ? { ...item, props: { ...item.props, ...props.get(item.id) } } : item;
  return { ...diagram, nodes: diagram.nodes.map(changed), edges: diagram.edges.map(changed) };
}

/**
 * Why not: it's on already, the simulation sets its own, the model is too old, unsafe to repeat, it scales itself, or
 * no number of replicas the file can hold runs one more.
 */
export type HelpSkip = "set" | "simulation" | "model" | "unsafe" | "scales" | "most";
/** Why a call keeps its own. `bare`: it has no retries, and only a limit on retries is tried. */
export type HelpLeft = Extract<HelpSkip, "set" | "simulation" | "unsafe"> | "bare";

export interface HelpChoice {
  changes: HelpChange[];
  skipped: { kind: HelpKind; why: HelpSkip }[];
}

/** What a call into the component is known by. */
export interface HelpCaller {
  name: string;
  /** Which of the calls by that name it is, when there are more. */
  call?: string;
}

/**
 * The calls into a component, by connection. Where the caller's name isn't enough, the connection's own label says which
 * one it is, or else what it asks for, or its id: the first of them that no other call by that name has too.
 */
export function helpCallers(diagram: DiagramFile, node: string): ReadonlyMap<string, HelpCaller> {
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  const routes = new Map(diagram.planning?.requestRoutes?.map((r) => [r.id, r.address]));
  const endpoints = new Map(
    ((nodes.get(node)?.props?.endpoints as ApiEndpoint[] | undefined) ?? []).map((e) => [e.id, e]),
  );
  const named = new Map<string, { id: string; says: (string | undefined)[] }[]>();
  for (const { id, from, to, label, props } of diagram.edges) {
    if (to !== node) continue;
    const name = nodes.get(from)?.label.trim() || from;
    const asks = endpoints.get(String(props?.endpointId)) ?? routes.get(String(props?.requestRouteId));
    const address = asks && [asks.method, asks.path].filter(Boolean).join(" ");
    named.set(name, [...(named.get(name) ?? []), { id, says: [label?.trim(), address] }]);
  }
  return new Map(
    [...named].flatMap(([name, calls]) =>
      calls.map(({ id, says }): [string, HelpCaller] => {
        if (calls.length === 1) return [id, { name }];
        const call = says.find((text, i) => text && calls.every((c) => c.id === id || c.says[i] !== text));
        return [id, { name, call: call ?? id }];
      }),
    ),
  );
}

/** With nothing changed: also how many simulated messages were there while it lasted, which the share is about. */
export interface HelpBefore extends OutageMeasure {
  there: number;
}

/** What's measured so far for one outage, by run. */
export interface HelpTried {
  /** Missing: an outage. */
  trouble?: HelpTrouble;
  /** As they were called in the diagram that was played: the results outlast an edit of it. */
  callers: ReadonlyMap<string, HelpCaller>;
  choice: HelpChoice;
  /** How long each run goes on after the component is back. */
  watchedMs: number;
  before: readonly (HelpBefore | undefined)[];
  /** null: that run got too big to play. */
  after: Partial<Record<HelpKind, readonly (OutageMeasure | null | undefined)[]>>;
}
/**
 * A change whose every run has played, or enough of them to rule out any clear difference: compared, or null when it was
 * too big. Undefined: not tried yet.
 */
export function pairsOf({ before, after }: HelpTried, kind: HelpKind): HelpPair[] | null | undefined {
  const all = Array.from({ length: HELP_RUNS }, (_, run) => ({
    before: before[run],
    after: after[kind]?.[run],
  }));
  if (all.some((r) => r.after === null)) return null;
  const played = all.filter((r): r is HelpPair => !!r.before && !!r.after);
  return played.length === all.length || (all[0] === played[0] && ruledOut(played)) ? played : undefined;
}

/**
 * Each trouble is played with this much luck, at most: a difference counts only when every run with the change lies beyond
 * every run without it. With eight of each, the same design twice would do that once in 6,435 times.
 */
export const HELP_RUNS = 8;
export const HELP_LIMITS = { wallMs: SWEEP_LIMITS.wallMs } as const;

/** The same outage before and after one change, with the same luck. */
export interface HelpPair {
  /** With how many messages were there while it lasted (HelpBefore). */
  before: HelpBefore;
  after: OutageMeasure;
}

/** Percentage points, at least, that every run must show: of the exact shares, which are rounded only to be shown. */
export const CLEAR_POINTS = 2;
/** How much sooner or later, at least, it's back to normal in every run. */
export const CLEAR_MS = 1000;

/** Fewer simulated messages than this there, and nothing is claimed; nor for a difference of fewer than FEW of them. */
export const ENOUGH = 20;
const FEW = 3;

export interface HelpDifference {
  /**
   * Too many messages were shared by several components to tell what is a copy: nothing is said of the change, also not that
   * it makes no difference.
   */
  unsure: boolean;
  /** Traffic that didn't arrive: -1 is less of it, 1 more, 0 no clear difference. Null: a run has no percentage. */
  share: -1 | 0 | 1 | null;
  /**
   * What the places say, each by itself, also where the share can't show it, as all that the trouble's own time brings is
   * missing already: less arrives in one of them and nowhere more, or the other way round.
   */
  arrives: "less" | "more" | undefined;
  /** Clearly more gets through in one place, and less in another: then `share` is no better and no worse. */
  mixed: boolean;
  /** Whether some place is clearly up or down. */
  moves: boolean;
  /**
   * Nothing is to be said of the percentages: every run's moved and the places don't bear it out, or copies from retries
   * and redeliveries are in them.
   */
  doubtful: boolean;
  /** Back to normal: -1 is sooner, 1 later, 0 no clear difference. Null: a run can't tell. */
  recovery: -1 | 0 | 1 | null;
  /** Saved expectations that only hold with the change, and only without it. */
  met: Expectation[];
  broken: Expectation[];
  /** In the first run, answers from a fallback by the callers that gave more of them than before, and how many those gave then. */
  standIns: number;
  standInsBefore: number;
}
type Expectation = Pick<OutageMeasure["expectations"][number], "id" | "label">;

/** Undefined: the simulation can't tell. */
const recovery = ({ recoveredMs: ms }: OutageMeasure) => (ms === "unknown" ? undefined : (ms ?? Infinity));
/** What adding and taking away leaves of two equal numbers. */
const SAME = 1e-9;

/** -1 or 1 when every run after lies beyond every run before, by at least `least`. */
function apart(pairs: readonly [before: number, after: number][], least: number): -1 | 0 | 1 {
  const [before, after] = [0, 1].map((side) => pairs.map((pair) => pair[side]));
  /** Never against never is no difference. */
  const beyond = (high: readonly number[], low: readonly number[]) => {
    const [from, to] = [Math.max(...low), Math.min(...high)];
    return from < to && to - from >= least - SAME;
  };
  return !pairs.length ? 0 : beyond(before, after) ? -1 : beyond(after, before) ? 1 : 0;
}

/**
 * Whether these runs leave no room for any clear difference, whatever the next ones show: once they do, they do with more
 * runs too. So two workers that stop at different runs agree.
 */
export function ruledOut(pairs: readonly HelpPair[]): boolean {
  const { unsure, moves, recovery, met, broken } = helpDifference(pairs);
  return unsure || (!moves && !recovery && !met.length && !broken.length);
}

/** Every run's two shares. Null when one of them is missing: no number stands for that, least of all 0. */
function sharesOf(pairs: readonly HelpPair[]): [before: number, after: number][] | null {
  const shares = pairs.map(({ before, after }) => [before.share, after.share]);
  return shares.every((pair): pair is [number, number] => !pair.includes(null)) ? shares : null;
}

const UNSURE: HelpDifference = {
  unsure: true,
  share: 0,
  arrives: undefined,
  mixed: false,
  moves: false,
  doubtful: true,
  recovery: 0,
  met: [],
  broken: [],
  standIns: 0,
  standInsBefore: 0,
};

/** What one change did. Nothing is claimed that one of the runs doesn't show. */
export function helpDifference(pairs: readonly HelpPair[]): HelpDifference {
  const many = (there: number) => Math.max(FEW, (CLEAR_POINTS / 100) * there);
  if (pairs.some(({ before, after }) => Math.max(before.twice ?? 0, after.twice ?? 0) >= many(before.there)))
    return UNSURE;
  const shares = sharesOf(pairs);
  const recoveries = pairs.flatMap(({ before, after }): [number, number][] => {
    const [was, is] = [recovery(before), recovery(after)];
    return was === undefined || is === undefined ? [] : [[was, is]];
  });
  /** The expectations that end as `met` with the change and the other way without it, in every run. By id: two can have the same words. */
  const turned = (met: boolean): Expectation[] => {
    const inRun = ({ before, after }: HelpPair) => {
      const was = new Map(before.expectations.map((e) => [e.id, e.met]));
      return after.expectations.filter((e) => e.met === met && was.get(e.id) === !met);
    };
    const [first = [], ...rest] = pairs.map(inRun);
    return first
      .filter(({ id }) => rest.every((run) => run.some((e) => e.id === id)))
      .map(({ id, label }) => ({ id, label }));
  };
  const few = (100 * FEW) / Math.min(...pairs.map(({ before }) => before.there));
  const least = Math.max(CLEAR_POINTS, few);
  // A percentage adds up places, and one can hide another. So less is missing only where some place gets clearly more,
  // and none gets less; and the other way round.
  const places = [...new Set(pairs.flatMap(({ before, after }) => Object.keys({ ...before.places, ...after.places })))];
  const moves = places.map((id) => {
    const steps = pairs.map(({ before, after }): [number, number] => {
      const points = (of: OutageMeasure) => (100 * (of.places[id] ?? 0)) / before.there;
      return [points(before), points(after)];
    });
    const mean = steps.reduce((sum, [was, is]) => sum + is - was, 0) / steps.length;
    return { clear: apart(steps, least), mean: Math.abs(mean) >= least - SAME ? Math.sign(mean) : 0 };
  });
  const clear = (way: number) => moves.some((m) => m.clear === way);
  const mean = (way: number) => moves.some((m) => m.mean === way);
  const moved = shares && apart(shares, CLEAR_POINTS);
  const copies = pairs.some(({ before, after }) =>
    [before, after].some((of) => (100 * (of.copies ?? 0)) / before.there >= least),
  );
  const share = moved && (clear(-moved) && !mean(moved) && !copies ? moved : 0);
  const [up, down] = [clear(1), clear(-1)];
  const mixed = (up && mean(-1)) || (down && mean(1));
  const [first] = pairs;
  const more = Object.entries(first?.after.standIns ?? {}).filter(([id, n]) => n > (first.before.standIns[id] ?? 0));
  return {
    unsure: false,
    share,
    arrives: mixed || up === down ? undefined : up ? "more" : "less",
    mixed,
    moves: up || down,
    doubtful: moved !== share,
    recovery: recoveries.length < pairs.length ? null : apart(recoveries, CLEAR_MS),
    met: turned(true),
    broken: turned(false),
    standIns: more.reduce((sum, [, n]) => sum + n, 0),
    standInsBefore: more.reduce((sum, [id]) => sum + (first.before.standIns[id] ?? 0), 0),
  };
}
