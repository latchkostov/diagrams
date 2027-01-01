import type { Expectation, Simulation } from "../../model/types";
import { formatMultiplier, TRAFFIC_STOPS } from "../capacityModel";

// Try it in the simulation (docs/research/how-much-can-it-take.md), the parts both sides need: what one run found, which
// traffic to play next, and what the runs say together. No engine import: the panel reads this on the main thread.

export const TRY_LIMITS = {
  /** Wall-clock time for the whole search. What wasn't played by then is said. */
  wallMs: 60_000,
  /** Steady traffic: how long it climbs and settles, and how long it then stays and is judged, simulated. */
  warmMs: 15_000,
  holdMs: 45_000,
  /** The same where something adds replicas by itself: metrics, decisions and startups take their time. */
  scalingWarmMs: 90_000,
  scalingHoldMs: 60_000,
} as const;

/** Every answer is played with this much luck: a claim needs both. */
export const TRY_RUNS = 2;

/** More than this share of what reaches a component lost or turned away there: it doesn't hold. */
export const LOST_SHARE = 0.01;

/**
 * Why a run is neither a yes nor a no. Only a run that was played to its end, with enough of every source in it, says
 * that a level holds or doesn't.
 */
export type Unsure =
  /** More messages than a run may make. */
  | { why: "tooBig" }
  /** Too few of what this one sends were played. */
  | { why: "few"; node: string }
  /** Its rate limit takes only a few messages at once, and a dot stands for about as many: how it's played decides. */
  | { why: "coarse"; node: string }
  /** So little traffic that not one message was sent. */
  | { why: "none" }
  /** An expectation the run never decided: what it's about isn't there. */
  | { why: "pending"; label: string }
  /** One about a time or a share, with nothing to take it from when it was due. */
  | { why: "unmeasured"; label: string }
  /** One so close to its limit that the size of the dots decides it. */
  | { why: "close"; label: string }
  /**
   * Some were lost there, but it isn't plain that it was too much traffic. `few`: because it's only so few. `of`: how many,
   * of how many messages, where that's known. `deliveries`: how many a topic gave up, to several groups of readers. With
   * neither, only attempts failed for certain.
   */
  | { why: "lost"; node: string; of?: { count: number; total: number }; deliveries?: number; few?: true }
  /** Some were, and some are when they are sent one at a time too. */
  | { why: "anyway"; node: string; of?: { count: number; total: number }; deliveries?: number }
  /** Nothing was lost, but some of what gets there is at any traffic, and too little was played to show it. */
  | { why: "lucky"; node: string }
  /** Nothing was lost, but some were answered with a fallback there. */
  | { why: "fallback"; node: string }
  /** More was under way at the end than in the middle, and it hadn't plainly piled up. */
  | { why: "rising" }
  /** Something went wrong in a simulation that takes things down or changes them itself, and has no expectations. */
  | { why: "outage" }
  /** Something gave way while replicas were still being added. */
  | { why: "scaling" };

/** What gave way at a component, or behind it. */
export interface Sign {
  node: string;
  /**
   * waiting: what waits there kept growing, and was still there after the traffic. refused: it turned requests away.
   * lost: it gave up on messages. dead: its messages ran out of deliveries.
   */
  what: "waiting" | "refused" | "lost" | "dead";
  /** When it was first seen, simulated ms. */
  atMs: number;
  /** Real messages: waiting at the end, or lost or turned away. */
  count: number;
  /**
   * Of what reached it meanwhile, unfinished work included, 0 to 1. Not for waiting, nor for what several groups of readers
   * lost of the same messages.
   */
  share?: number;
  /** For a queue, the readers that don't keep up; for a caller, the one it mostly waited for, or that failed it. */
  because?: string[];
  /** For what it gave up on: calls failed, and not because answers came too late. */
  failed?: true;
  /** When it was first seen after the run was over: so long after the traffic had ended. On the first sign only. */
  afterMs?: number;
  /** Others that gave way at the same moment, as far as the run can tell: on the first sign only. */
  beside?: string[];
  /** Its work is so short that the engine's 10 ms steps make it noticeably slower than it is. */
  brief?: true;
}

/** A saved expectation that wasn't met. */
export interface Missed {
  label: string;
  /** The component it's measured at; none for the whole system. */
  node?: string;
  /** When that was certain, simulated ms. */
  atMs: number;
  /** It asks for at least so much of something traffic makes: more traffic can meet it. */
  more?: true;
}

/** What one run found. */
export interface Reading {
  /** In the order they were first seen. */
  signs: Sign[];
  /** Saved expectations not met, in the order that was certain. */
  missed: Missed[];
  /** Set when this run can't tell. */
  unsure?: Unsure;
  /** Real messages per dot. */
  scale: number;
  /** 0: it wasn't played at all. */
  playedMs: number;
  /** The most real messages it sent in any one second, batches too. */
  busiest?: number;
}

/** What is played: the same for every level but its traffic. */
export interface TryPlan {
  /** The panel's simulation with its inputs, or the diagram's own rates as steady traffic. */
  base: Simulation;
  own: boolean;
  /** Traffic multipliers, lowest first, and the one the panel has now. */
  levels: readonly number[];
  start: number;
  /** What decides: these expectations, by their place, or without any, whether anything is lost or piles up. */
  judged: number[];
  /** Labels of expectations about exact amounts, which other traffic changes by itself. */
  exact: string[];
  /** From when a run is judged, simulated ms: steady traffic has settled by then. */
  fromMs: number;
}

/** Two runs of one level: undefined where that one hasn't been played. */
export type Level = readonly (Reading | undefined)[];
export type Played = ReadonlyMap<number, Level>;

/** Multipliers to try: the one in use, and the Traffic slider's own settings up to 10× that don't read the same. */
export function levelsFor(current: number): { levels: number[]; start: number } {
  const now = current > 0 ? current : 1;
  const others = TRAFFIC_STOPS.filter((stop) => formatMultiplier(stop) !== formatMultiplier(now));
  const levels = [...others, now].sort((a, b) => a - b);
  return { levels, start: levels.indexOf(now) };
}

/**
 * A multiplier in words, with as many digits as it takes to tell it from the other settings there are. (Two that read the
 * same with two digits are never both played.)
 */
export function multiplierText(m: number): string {
  for (let digits = 2; digits < 15; digits++) {
    const text = (x: number) => String(Number(x.toFixed(digits)));
    if (text(m) !== "0" && !TRAFFIC_STOPS.some((stop) => stop !== m && text(stop) === text(m))) return `${text(m)}×`;
  }
  return `${Number(m.toPrecision(12))}×`;
}

/** What grows with the traffic all by itself: work done and things counted from the start, not a state at the end. */
const COUNTED: readonly string[] = [
  ...["processed", "throughput", "goodput", "inFlight", "threadsBusy", "originFetches", "itemFetches", "blocked"],
  ...["failed", "timedOut", "retried", "shortCircuited", "degraded", "shed", "deadLettered", "dropped", "rejected"],
];
/** Shares and times, which don't depend on how much there is. */
const MEASURED: readonly string[] = ["p50", "p95", "hitRatio", "originOffload", "amplification"];

/**
 * Whether an expectation is about the amount its own traffic makes: an exact count, or at most so many done or failed.
 * With more traffic it fails though nothing gave way. "None" stays: that means the same at any traffic.
 */
export function isExact({ metric, op, value }: Expectation): boolean {
  const field = "system" in metric ? "inSystem" : metric.field;
  if (MEASURED.includes(field)) return false;
  if (op === "==") return value !== 0;
  return COUNTED.includes(field) && (op === "<" ? value > 1 : op === "<=" && value >= 1);
}

/** Whether an expectation asks for at least so much of what traffic makes: with more traffic, it can be met. */
export const needsTraffic = ({ metric, op }: Expectation) =>
  "field" in metric && COUNTED.includes(metric.field) && op.startsWith(">");

export type Verdict = "holds" | "fails" | "unclear";
/** What one run says. */
export const verdictOf = (plan: Pick<TryPlan, "judged">, r: Reading): Verdict =>
  r.unsure ? "unclear" : (plan.judged.length ? r.missed : r.signs).length ? "fails" : "holds";
/** Whether it met too little traffic for an expectation. */
const needsMore = (plan: TryPlan, r: Reading) =>
  !r.unsure && plan.judged.length > 0 && r.missed.length > 0 && r.missed.every((m) => m.more);
/** Whether less traffic would say no more: a source sent too little to be judged, or something fails at any traffic. */
const tooLittle = ({ unsure, scale }: Reading) =>
  unsure?.why === "none" ||
  unsure?.why === "anyway" ||
  unsure?.why === "lucky" ||
  (unsure?.why === "few" && scale === 1);
/** Whether nothing at all says that it was too much. */
const notTooMuch = (plan: TryPlan, r: Reading) => tooLittle(r) || needsMore(plan, r);

/** How many levels below, or above, are played for a pair of runs that agree, after the first two disagreed. */
const MORE = 3;

/** -1: no run of it held, 1: every run did, 0: they disagree or can't tell, undefined: not played. */
function verdictAt(plan: TryPlan, level: Level | undefined): -1 | 0 | 1 | undefined {
  const runs = (level ?? []).filter((r): r is Reading => !!r).map((r) => verdictOf(plan, r));
  if (!runs.length) return undefined;
  return runs.every((v) => v === "holds") ? 1 : runs.every((v) => v === "fails") ? -1 : 0;
}
const both = (level: Level | undefined) => !!level && level.filter(Boolean).length === TRY_RUNS;

interface Ends {
  low: number;
  high: number;
}
/**
 * The lowest level that is too much and the highest played below it, going by the first run of each. A level with too
 * little traffic for an expectation isn't too much, unless nothing above it met that (`upward` is false).
 */
function bracket(plan: TryPlan, played: Played, upward: boolean): Ends {
  let low = -1;
  let high = plan.levels.length;
  plan.levels.forEach((_, i) => {
    const first = played.get(i)?.[0];
    if (!first || i > high) return;
    if (verdictOf(plan, first) === "holds" || (notTooMuch(plan, first) && (upward || !needsMore(plan, first)))) low = i;
    else high = i;
  });
  return { low, high };
}

export interface Next {
  /** Index into the plan's levels. */
  level: number;
  /** Which luck. */
  run: number;
}

/** Just enough room for how computers round. */
const SAME = 1e-9;
const lastOf = <T>(values: readonly T[], is: (value: T, i: number) => boolean) =>
  values.reduce((last, value, i) => (is(value, i) ? i : last), -1);

/** The next level to find the ends with; none once they are neighbours, or the levels' own ends. */
function towards({ levels }: TryPlan, { low, high }: Ends): number | undefined {
  const last = levels.length - 1;
  if (high - low <= 1) return undefined;
  if (high > last) {
    const twice = levels.findIndex((level) => level >= 2 * levels[low] * (1 - SAME));
    return twice < 0 ? last : Math.max(low + 1, twice);
  }
  if (low >= 0) return Math.floor((low + high) / 2);
  // Half of it, or the setting just below that: never none.
  const half = lastOf(levels, (level) => level <= (levels[high] / 2) * (1 + SAME));
  return Math.min(high - 1, Math.max(0, half));
}

/**
 * What to play next, from what has been: first double the traffic (or halve it, when today's is too much) until the
 * answer changes, then the settings in between, each time the middle one, until the two are neighbours. Then both again
 * with other luck. Where that disagrees or can't tell, the next level out, until one below holds in both runs and one
 * above in none.
 */
export function nextRun(plan: TryPlan, played: Played): Next | undefined {
  const { levels, start } = plan;
  const today = played.get(start)?.[0];
  if (!today) return { level: start, run: 0 };
  // The same at any traffic.
  if (today.unsure?.why === "pending" || today.unsure?.why === "outage") return undefined;
  let ends = bracket(plan, played, true);
  let next = towards(plan, ends);
  const under = played.get(ends.low)?.[0];
  if (next === undefined && under && needsMore(plan, under)) {
    ends = bracket(plan, played, false);
    next = towards(plan, ends);
  }
  if (next !== undefined) return { level: next, run: 0 };
  const sure = (from: number, step: -1 | 1, want: -1 | 1): Next | undefined => {
    for (let i = from, more = 0; i >= 0 && i < levels.length && more <= MORE; i += step, more++) {
      const level = played.get(i);
      const run = [1, 0].find((run) => !level?.[run]);
      const now = verdictAt(plan, level);
      // One run against is enough to look further.
      if (now !== undefined && now !== want) {
        const doubtful = level!.find((r) => r?.unsure);
        // What is too big to play, or only with dots too big for a small source or limit, still is with more; and what
        // says nothing because of too little traffic still does with less.
        const why = doubtful?.unsure?.why;
        if (step > 0 ? why === "tooBig" || why === "few" || why === "coarse" : doubtful && tooLittle(doubtful))
          return undefined;
        continue;
      }
      if (run === undefined) return undefined;
      return { level: i, run: level ? run : 1 };
    }
    return undefined;
  };
  return sure(ends.low, -1, 1) ?? sure(ends.high, 1, -1);
}

/** What the runs say together. */
export interface Answer {
  /** The highest level every run of which held, both of them; and the lowest above it where none did. Indexes. */
  holds?: number;
  fails?: number;
  /** Levels where one run held and the other didn't. */
  mixed: number[];
  /**
   * A level above `holds`, and below `fails`, that a run couldn't judge: the lowest, or the highest where nothing went
   * wrong all the same.
   */
  unsure?: number;
  /** The search got to its end: what it claims was played twice. Until then one run is all there may be. */
  sure: boolean;
}

export function answerOf(plan: TryPlan, played: Played): Answer {
  const at = plan.levels.map((_, i) => verdictAt(plan, played.get(i)));
  const twice = (i: number) => both(played.get(i));
  const runs = (i: number) => (played.get(i) ?? []).filter((r): r is Reading => !!r);
  const sure = played.size > 0 && nextRun(plan, played) === undefined;
  const ceiling = at.findIndex((v, i) => (v === -1 || v === 0) && !runs(i).every((r) => notTooMuch(plan, r)));
  const holds = lastOf(at, (v, i) => v === 1 && (ceiling < 0 || i < ceiling) && (!sure || twice(i)));
  const fails = at.findIndex((v, i) => v === -1 && i > holds && (!sure || twice(i)));
  const open = at.flatMap((v, i) =>
    v === 0 && i > holds && (fails < 0 || i < fails) && runs(i).some((r) => r.unsure) ? [i] : [],
  );
  const unsure = open.find((i) => !runs(i).every((r) => notTooMuch(plan, r))) ?? open.at(-1);
  const found = (i: number) => (i < 0 ? undefined : i);
  return {
    holds: found(holds),
    fails: found(fails),
    mixed: at.flatMap((v, i) => (v === 0 && !runs(i).some((r) => r.unsure) ? [i] : [])),
    unsure,
    sure,
  };
}

/** Whether a level was played with all the luck there is. */
export const playedTwice = both;

/** Which of a level's runs to take numbers from, and to open: the second has the smaller dots. */
export const shownRun = (level: Level | undefined): number => (level?.[1]?.playedMs ? 1 : 0);
export const numbersOf = (level: Level | undefined): Reading | undefined => level?.[shownRun(level)];
