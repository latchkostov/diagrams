import { SWEEP_LIMITS, shownShare, type OutageOutcome } from "./outagePlan";

// What would help?, the parts both sides need: the changes there are to try, and how two outages compare. No engine
// import: the Checks card reads this on the main thread. docs/research/what-would-help.md has the reasons.

/** The settings it tries, in the order a request meets them. Also the order of the results: never best first. */
export const HELP_KINDS = ["timeout", "retry", "breaker", "fallback", "replicas", "queue"] as const;
export type HelpKind = (typeof HELP_KINDS)[number];

/** One setting changed: on every call into the component that lacks it, or on the component itself. */
export interface HelpChange {
  kind: HelpKind;
  /** The connections, or the component, and the props each gets. What Try it edits is exactly what was played. */
  edits: { id: string; props: Record<string, unknown> }[];
  /** The timeout or the longest wait in a queue (ms), or how many replicas there would be. */
  value?: number;
  /** Retries that were there already, and only get a limit. */
  limitOnly?: boolean;
  /** Only some of the calls into the component: the others have the setting, or can't get it. */
  some?: boolean;
  /** Retries that take for granted that requests are safe to repeat: the diagram doesn't say. */
  repeats?: boolean;
}

/** Why not: it's on already, the simulation sets its own, the model is too old, unsafe to repeat, or it scales itself. */
export type HelpSkip = "set" | "simulation" | "model" | "unsafe" | "scales";

export interface HelpChoice {
  changes: HelpChange[];
  skipped: { kind: HelpKind; why: HelpSkip }[];
}

/** What's measured so far for one outage, by run. */
export interface HelpTried {
  choice: HelpChoice;
  before: readonly (OutageOutcome | undefined)[];
  /** null: that run got too big to play. */
  after: Partial<Record<HelpKind, readonly (OutageOutcome | null | undefined)[]>>;
}
/** A change whose every run has played: compared, or null when it was too big. Undefined: not tried yet. */
export function pairsOf({ before, after }: HelpTried, kind: HelpKind): HelpPair[] | null | undefined {
  const runs = Array.from({ length: HELP_RUNS }, (_, run) => ({ before: before[run], after: after[kind]?.[run] }));
  if (runs.some((r) => r.after === null)) return null;
  return runs.every((r): r is HelpPair => !!r.before && !!r.after) ? runs : undefined;
}

/** Each outage is played with this much luck: a difference counts only when both runs show it. */
export const HELP_RUNS = 2;
export const HELP_LIMITS = { wallMs: SWEEP_LIMITS.wallMs } as const;

/** The same outage before and after one change, with the same luck. */
export interface HelpPair {
  before: OutageOutcome;
  after: OutageOutcome;
}

/** Percentage points, at least, that both runs must show. */
export const CLEAR_POINTS = 2;
/** How much sooner or later, at least, it's back to normal in both runs. */
export const CLEAR_MS = 1000;

export interface HelpDifference {
  /** Traffic that didn't arrive: -1 is less of it, 1 more, 0 no clear difference. */
  share: -1 | 0 | 1;
  /** Back to normal: -1 is sooner, 1 later. */
  recovery: -1 | 0 | 1;
  /** Saved expectations that only hold with the change, and only without it. */
  met: string[];
  broken: string[];
  /** Answers that were stand-ins from a fallback, in the first run. */
  standIns: number;
}

const recovery = (o: OutageOutcome) => o.recoveredMs ?? Infinity;
const standIns = (o: OutageOutcome) => o.fallback.reduce((sum, f) => sum + f.requests, 0);

/** -1 or 1 when every run moves that way by at least `least`. Infinity against itself is no difference. */
function agreed(pairs: readonly HelpPair[], of: (o: OutageOutcome) => number, least: number): -1 | 0 | 1 {
  const steps = pairs.map(({ before, after }) => (of(before) === of(after) ? 0 : of(after) - of(before)));
  if (!steps.length) return 0;
  return steps.every((step) => step <= -least) ? -1 : steps.every((step) => step >= least) ? 1 : 0;
}

/** What one change did. Nothing is claimed that one of the runs doesn't show. */
export function helpDifference(pairs: readonly HelpPair[]): HelpDifference {
  const always = (pick: (pair: HelpPair) => string[]) =>
    pairs.map(pick).reduce((all, some) => all.filter((label) => some.includes(label)), pairs[0] ? pick(pairs[0]) : []);
  const only = (a: OutageOutcome, b: OutageOutcome) => [...new Set(a.failed)].filter((l) => !b.failed.includes(l));
  return {
    share: agreed(pairs, shownShare, CLEAR_POINTS),
    recovery: agreed(pairs, recovery, CLEAR_MS),
    met: always(({ before, after }) => only(before, after)),
    broken: always(({ before, after }) => only(after, before)),
    standIns: pairs[0] ? standIns(pairs[0].after) : 0,
  };
}

/** Whether the second run's percentages differ enough from the first's to be named beside them. */
export const runsDiffer = (pairs: readonly HelpPair[]) =>
  pairs.some(({ before, after }) =>
    [
      [before, pairs[0].before],
      [after, pairs[0].after],
    ].some(([a, b]) => Math.abs(shownShare(a) - shownShare(b)) >= CLEAR_POINTS),
  );
