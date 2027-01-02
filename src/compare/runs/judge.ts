import { shareRange } from "../../live/tryTraffic/shareRange";
import type { Expectation } from "../../model/types";
import { SIDES, type Side } from "./plan";
import type { Answers, Met, Pair, Played } from "./play";

// What the runs of two versions say together (docs/research/compare-runs.md). Better and worse need both pairs of runs, in
// the same direction, by more than the measurement can blur. Every limit there is, is here.

export type Verdict = "better" | "worse" | "same" | "unclear";
/** Fewer dots than this may be anything. */
const FEW = 3;
/** Shares that differ by less are about the same. */
const SHARE = 0.01;
const PACE = 0.05;
const QUEUE = 0.1;
/** Two of the recorder's steps of 12%, and two of the engine's steps of 10 ms. */
const TIME = { ratio: 1.25, ms: 20 };
/** With fewer, the slowest half, or the slowest 5 in 100, are too few to go by. */
const ENOUGH = { p50: 20, p95: 100 } as const;

/** One number of one version, from each of its two runs. Times in ms, the rest in real messages. */
export type Values = readonly number[];
export type Percentile = keyof typeof ENOUGH;
interface Measured extends Record<Side, Values> {
  /** None where there's nothing to claim. */
  verdict?: Verdict;
}
export type RunRow =
  | (Measured & { kind: "short" | "open" | "finished" | "deadLettered" | "standIns" })
  | (Measured & { kind: "backlog"; at: Readonly<Record<Side, string | undefined>> })
  | (Measured & {
      kind: "time";
      node: string;
      percentile: Percentile;
      /** The verdict is held back: more didn't get through where it was quicker, or that can't be told. */
      held?: true;
    })
  | ({ kind: "expectation"; label: string; verdict: Verdict } & Record<Side, boolean>);

/** Why something has no row. */
export type Missing =
  | { kind: "time"; why: "few" | "since"; node: string; percentile?: Percentile }
  /** No source waits for an answer, in this version or in both. */
  | { kind: "times"; in?: Side }
  | { kind: "finished" }
  | { kind: "expectation"; label: string; why: "unmeasured" | "disagree" | "pending"; in: Side };

export interface Judged {
  /** Real messages sent, the same in all runs but for how dots round. */
  sent: number;
  /** Messages per dot, of each pair. */
  scales: number[];
  /** The longest run, simulated. */
  playedMs: number;
  cut: boolean;
  rows: RunRow[];
  missing: Missing[];
}

type Difference = "less" | "more" | "none" | "unsure";

/** What both pairs say: only what they agree about. */
function together(pairs: readonly Pair[], differ: (pair: Pair) => Difference, good: "less" | "more"): Verdict {
  const all = new Set(pairs.map(differ));
  const [one] = all;
  if (all.size > 1 || one === "unsure") return "unclear";
  return one === "none" ? "same" : one === good ? "better" : "worse";
}
const towards = (older: number, newer: number): Difference => (newer < older ? "less" : "more");

/** Counts of messages, as shares of all that was sent. */
const shares =
  (of: (p: Played) => number) =>
  ({ older, newer }: Pair): Difference => {
    const [a, b] = [of(older), of(newer)];
    if (Math.abs(a - b) > FEW) {
      const [x, y] = [shareRange(a, older.sent), shareRange(b, newer.sent)];
      if (x.high < y.low || y.high < x.low) return towards(a, b);
    }
    return Math.abs(a / older.sent - b / newer.sent) <= SHARE ? "none" : "unsure";
  };
const amounts =
  (of: (p: Played) => number, part: number) =>
  ({ older, newer }: Pair): Difference => {
    const [a, b] = [of(older), of(newer)];
    return Math.abs(a - b) > Math.max(FEW, part * Math.max(a, b)) ? towards(a, b) : "none";
  };
function times(a: number, b: number): Difference {
  const [low, high] = a < b ? [a, b] : [b, a];
  return high - low > TIME.ms && high > low * TIME.ratio ? towards(a, b) : "none";
}

/** Undefined: the two versions weren't played alike, so nothing can be said. */
export function judge(pairs: readonly Pair[], expectations: readonly Expectation[] = []): Judged | undefined {
  if (pairs.some(({ older, newer }) => older.scale !== newer.scale || older.sent !== newer.sent || !older.sent))
    return undefined;
  const rows: RunRow[] = [];
  const missing: Missing[] = [];
  const both = (of: (p: Played) => number): Record<Side, Values> => ({
    older: pairs.map(({ older }) => of(older)),
    newer: pairs.map(({ newer }) => of(newer)),
  });
  const real = (of: (p: Played) => number) => both((p) => of(p) * p.scale);
  const any = (of: (p: Played) => number) => pairs.some(({ older, newer }) => of(older) > 1e-6 || of(newer) > 1e-6);

  const short = together(
    pairs,
    shares((p) => p.short),
    "less",
  );
  rows.push({ kind: "short", ...real((p) => p.short), verdict: short });
  let open: Verdict = "same";
  if (any((p) => p.open)) {
    open = together(
      pairs,
      shares((p) => p.open),
      "less",
    );
    rows.push({ kind: "open", ...real((p) => p.open), verdict: open });
  }
  for (const kind of ["deadLettered", "standIns"] as const)
    if (any((p) => p[kind])) rows.push({ kind, ...real((p) => p[kind]) });
  if (pairs.every(({ older, newer }) => older.finished && newer.finished))
    rows.push({
      kind: "finished",
      ...real((p) => (p.finished!.dots * 1000) / p.finished!.windowMs),
      verdict: together(
        pairs,
        amounts((p) => p.finished!.dots, PACE),
        "more",
      ),
    });
  else missing.push({ kind: "finished" });
  rows.push({
    kind: "backlog",
    ...real((p) => p.backlog.dots),
    at: { older: pairs.at(-1)!.older.backlog.node, newer: pairs.at(-1)!.newer.backlog.node },
    verdict: together(
      pairs,
      amounts((p) => p.backlog.dots, QUEUE),
      "less",
    ),
  });

  const answering = (side: Side) => pairs.some((pair) => pair[side].answers.length > 0);
  const waits = SIDES.filter(answering);
  if (waits.length < 2)
    missing.push({ kind: "times", ...(waits.length && { in: waits[0] === "older" ? "newer" : "older" }) });
  else {
    const sources = new Set(pairs.flatMap((pair) => SIDES.flatMap((side) => pair[side].answers.map((a) => a.node))));
    for (const node of sources) {
      const found = pairs.map(({ older, newer }) => [older, newer].map((p) => p.answers.find((a) => a.node === node)));
      const all = found.flat();
      if (all.some((a) => a && a.sinceMs !== all.find(Boolean)!.sinceMs)) {
        missing.push({ kind: "time", why: "since", node });
        continue;
      }
      for (const percentile of ["p50", "p95"] as const) {
        if (all.some((a) => !a || a.samples < ENOUGH[percentile])) {
          missing.push({ kind: "time", why: "few", node, percentile });
          continue;
        }
        const of = (i: number) => (found as Answers[][]).map((pair) => pair[i][percentile]);
        const [older, newer] = [of(0), of(1)];
        const verdict = together(
          pairs,
          (pair) => times(older[pairs.indexOf(pair)], newer[pairs.indexOf(pair)]),
          "less",
        );
        // A call that fails at once is a quick one, and one that is still waiting isn't counted at all.
        const claims = verdict === "better" || verdict === "worse";
        const held = claims && [short, open].some((v) => v !== "same" && v !== verdict);
        rows.push({ kind: "time", node, percentile, older, newer, ...(held ? { held } : { verdict }) });
      }
    }
  }

  expectations.forEach(({ label }, i) => {
    const met: Partial<Record<Side, boolean>> = {};
    for (const side of SIDES) {
      const results = new Set<Met>(pairs.map((pair) => pair[side].expectations[i]));
      const [one] = results;
      if (results.size === 1 && (one === "pass" || one === "fail")) met[side] = one === "pass";
      else {
        const why = results.has("unmeasured") ? "unmeasured" : results.has("pending") ? "pending" : "disagree";
        missing.push({ kind: "expectation", label, why, in: side });
        return;
      }
    }
    const { older, newer } = met as Record<Side, boolean>;
    rows.push({
      kind: "expectation",
      label,
      older,
      newer,
      verdict: older === newer ? "same" : newer ? "better" : "worse",
    });
  });

  const every = pairs.flatMap(({ older, newer }) => [older, newer]);
  return {
    sent: Math.round(pairs[0].older.sent * pairs[0].older.scale),
    scales: pairs.map(({ older }) => older.scale),
    playedMs: Math.max(...every.map((p) => p.playedMs)),
    cut: every.some((p) => p.cut),
    rows,
    missing,
  };
}
