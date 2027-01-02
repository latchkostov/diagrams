import type { Expectation } from "../../model/types";
import { SIDES, type Side } from "./plan";
import type { Answers, Met, Pair, Played } from "./play";

// What the runs of two versions say together (docs/research/compare-runs.md). The messages of one run depend on each other,
// so a run counts once: better and worse need every run of one version beyond every run of the other, and by more on average
// than the measurement can blur. Every limit there is, is here.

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

/** One number of one version, from each of its runs. Times in ms, the rest in real messages. */
export type Values = readonly number[];
export type Percentile = keyof typeof ENOUGH;
interface Measured extends Record<Side, Values> {
  /** None where there's nothing to claim. */
  verdict?: Verdict;
}
export type RunRow =
  | (Measured & { kind: "arrived" | "short" | "open" | "finished" | "deadLettered" | "standIns" })
  | (Measured & { kind: "backlog"; at: Readonly<Record<Side, string | undefined>>; held?: true })
  | (Measured & {
      kind: "time";
      node: string;
      percentile: Percentile;
      /** No verdict: not all that this source sent got through in every run, and a failed call has a time too. */
      held?: true;
    })
  /** Never a verdict: it can be met because messages were lost on the way. `held`: as for a time, which it's about. */
  | ({ kind: "expectation"; label: string; held?: true; verdict?: undefined } & Record<Side, boolean>);

/** Why something has no row. */
export type Missing =
  | { kind: "time"; why: "few" | "since"; node: string; percentile?: Percentile }
  /** No source waits for an answer, in this version or in both. */
  | { kind: "times"; in?: Side }
  | { kind: "finished" }
  /** It isn't certain what became of every message. */
  | { kind: "outcomes" }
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
  /** Where messages arrived in one version only. */
  endsOnly: Record<Side, string[]>;
}

/** What one version measured, in each run: between these. */
interface Between {
  low: Values;
  high: Values;
}
const exactly = (values: Values): Between => ({ low: values, high: values });
const mean = (values: Values) => values.reduce((a, b) => a + b, 0) / values.length;

/** `apart`: whether two averages differ by more than can be blurred. `near`: whether one pair is about the same. */
function compare(
  older: Between,
  newer: Between,
  good: "less" | "more",
  apart: (a: number, b: number) => boolean,
  near: (a: number, b: number) => boolean,
): Verdict {
  const less = (a: Between, b: Between) => Math.max(...a.high) < Math.min(...b.low) && apart(mean(a.high), mean(b.low));
  if (less(newer, older)) return good === "less" ? "better" : "worse";
  if (less(older, newer)) return good === "less" ? "worse" : "better";
  return older.low.every((low, i) => near(low, newer.low[i]) && near(older.high[i], newer.high[i]))
    ? "same"
    : "unclear";
}

/** Undefined: the two versions weren't played alike, so nothing can be said. */
export function judge(pairs: readonly Pair[], expectations: readonly Expectation[] = []): Judged | undefined {
  if (
    pairs.some(
      ({ older, newer }) =>
        !older.sent || older.scale !== newer.scale || older.sent !== newer.sent || older.stream !== newer.stream,
    )
  )
    return undefined;
  const rows: RunRow[] = [];
  const missing: Missing[] = [];
  const both = (of: (p: Played) => number): Record<Side, Values> => ({
    older: pairs.map(({ older }) => of(older)),
    newer: pairs.map(({ newer }) => of(newer)),
  });
  const real = (of: (p: Played) => number) => both((p) => of(p) * p.scale);
  const any = (of: (p: Played) => number) => pairs.some(({ older, newer }) => of(older) > 1e-6 || of(newer) > 1e-6);
  const scale = Math.max(...pairs.map(({ older }) => older.scale));
  const sentDots = Math.min(...pairs.map(({ older }) => older.sent));

  /** Messages as shares of all that were sent. */
  const shares = (low: (p: Played) => number, high = low) => {
    const [from, to] = [low, high].map((of) => both((p) => of(p) / p.sent));
    return compare(
      { low: from.older, high: to.older },
      { low: from.newer, high: to.newer },
      "less",
      (a, b) => Math.abs(a - b) * sentDots > FEW,
      (a, b) => Math.abs(a - b) <= SHARE,
    );
  };
  /** `few`: what three dots are, in what this counts. */
  const amounts = (all: Record<Side, Values>, good: "less" | "more", part: number, few: number) => {
    const blurred = (a: number, b: number) => Math.abs(a - b) <= Math.max(few, part * Math.max(a, b));
    return compare(exactly(all.older), exactly(all.newer), good, (a, b) => !blurred(a, b), blurred);
  };

  const every = pairs.flatMap(({ older, newer }) => [older, newer]);
  const certain = every.every((p) => p.certain);
  if (certain) {
    rows.push({ kind: "arrived", ...real((p) => p.arrived) });
    // What is still under way can be lost yet, all of it or none.
    const verdict = shares(
      (p) => p.short,
      (p) => p.short + p.open,
    );
    rows.push({ kind: "short", ...real((p) => p.short), verdict });
    // No verdict: what was lost isn't in it, so there can be more only because less was lost.
    if (any((p) => p.open)) rows.push({ kind: "open", ...real((p) => p.open) });
  } else missing.push({ kind: "outcomes" });
  for (const kind of ["deadLettered", "standIns"] as const)
    if (any((p) => p[kind])) rows.push({ kind, ...real((p) => p[kind]) });
  if (certain && every.every((p) => p.finished)) {
    const finished = real((p) => (p.finished!.dots * 1000) / p.finished!.windowMs);
    const few = (FEW * scale * 1000) / pairs[0].older.finished!.windowMs;
    rows.push({ kind: "finished", ...finished, verdict: amounts(finished, "more", PACE, few) });
  } else if (certain) missing.push({ kind: "finished" });
  const backlog = real((p) => p.backlog.dots);
  const queued = amounts(backlog, "less", QUEUE, FEW * scale);
  // What is lost or turned away no longer waits, so a queue can be short because of it. That goes for both versions.
  const held = (queued === "better" || queued === "worse") && every.some((p) => p.harmed);
  const placeIn = (side: Side) => {
    const places = new Set(pairs.map((pair) => pair[side].backlog.node));
    return places.size === 1 ? pairs[0][side].backlog.node : undefined;
  };
  rows.push({
    kind: "backlog",
    ...backlog,
    at: { older: placeIn("older"), newer: placeIn("newer") },
    ...(held ? { held } : { verdict: queued }),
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
        const longer = (a: number, b: number) => {
          const [low, high] = a < b ? [a, b] : [b, a];
          return high - low > TIME.ms && high > low * TIME.ratio;
        };
        const verdict = compare(exactly(older), exactly(newer), "less", longer, (a, b) => !longer(a, b));
        const held = !all.every((a) => a!.whole);
        rows.push({ kind: "time", node, percentile, older, newer, ...(held ? { held } : { verdict }) });
      }
    }
  }

  /** Whether all that the times at a component are about got through: for a source what it sent, else everything. */
  const isWhole = (p: Played, node: string) => p.answers.find((a) => a.node === node)?.whole ?? (!p.harmed && !p.left);
  expectations.forEach(({ label, metric }, i) => {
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
    const isTime = "node" in metric && (metric.field === "p50" || metric.field === "p95");
    const held = isTime && !every.every((p) => isWhole(p, metric.node));
    rows.push({ kind: "expectation", label, ...(met as Record<Side, boolean>), ...(held && { held }) });
  });

  const arrivesAt = (side: Side) => new Set(pairs.flatMap((pair) => pair[side].ends));
  const [then, now] = SIDES.map(arrivesAt);
  return {
    sent: Math.round(pairs[0].older.sent * pairs[0].older.scale),
    scales: pairs.map(({ older }) => older.scale),
    playedMs: Math.max(...every.map((p) => p.playedMs)),
    cut: every.some((p) => p.cut),
    rows,
    missing,
    endsOnly: {
      older: !certain ? [] : [...then].filter((id) => !now.has(id)),
      newer: !certain ? [] : [...now].filter((id) => !then.has(id)),
    },
  };
}
