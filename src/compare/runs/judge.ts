import type { Expectation } from "../../model/types";
import { SIDES, type Side } from "./plan";
import { WORK, type Met, type Pair, type Played, type Requests, type Work } from "./play";

// What the runs of two versions say together (docs/research/compare-runs.md). The messages of one run depend on each other,
// so a run counts once: better and worse need every run of one version beyond every run of the other, and by more on average
// than the measurement can blur. Every limit there is, is here.

export type Verdict = "better" | "worse" | "same" | "unclear";
/** Fewer dots than this may be anything. */
const FEW = 3;
/** Shares that differ by less are about the same. */
const SHARE = 0.01;
const QUEUE = 0.1;
/** Two of the recorder's steps of 12%, and two of the engine's steps of 10 ms. */
const TIME = { ratio: 1.25, ms: 20 };
/** With fewer, the slowest half, or the slowest 5 in 100, are too few to go by. */
const ENOUGH = { p50: 20, p95: 100 } as const;
/** As many sources, and components where messages end, have rows: those that differ most. */
const SHOWN = { requests: 3, work: 4 } as const;

/** One number of one version, from each of its runs. Times in ms, the rest in real messages. */
export type Values = readonly number[];
export type Percentile = keyof typeof ENOUGH;
interface Measured extends Record<Side, Values> {
  /** None where there's nothing to claim. */
  verdict?: Verdict;
}
export type RunRow =
  /** Those that succeeded. `held`: a dot was split, so the source's counters aren't exact. */
  | (Measured & {
      kind: "requests";
      node: string;
      /** Real requests, in each run. */
      sent: number;
      parts: Parts<"failed" | "waiting" | "fallback">;
      held?: true;
    })
  /** The same for each second in which the source sent. */
  | (Measured & { kind: "pace"; node: string; held?: true })
  | (Measured & {
      kind: "time";
      node: string;
      percentile: Percentile;
      /** No verdict: not all that this source asked for succeeded in every run, and a failed call has a time too. */
      held?: true;
    })
  /** Never a verdict: another delivery of the same message counts again. */
  | (Measured & { kind: "work"; node: string; parts: Parts<Exclude<keyof Work, "processed">>; verdict?: undefined })
  | (Measured & { kind: "backlog"; at: Readonly<Record<Side, string | undefined>>; held?: true })
  /** Never a verdict: it can be met because messages were lost on the way. `held`: as for a time, which it's about. */
  | ({ kind: "expectation"; label: string; held?: true; verdict?: undefined } & Record<Side, boolean>);

/** What else was counted beside a number, where there was any. */
export type Parts<K extends string> = Readonly<Record<Side, Partial<Record<K, Values>>>>;

/** Why something has no row. */
export type Missing =
  | { kind: "time"; why: "few" | "since"; node: string; percentile?: Percentile }
  /** No source waits for an answer. */
  | { kind: "requests" }
  /** These sources don't wait for an answer to everything they send. */
  | { kind: "waits"; nodes: string[]; in: Side | "both" }
  /** So many sources and components have no row. */
  | { kind: "more"; count: number }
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
  /** For how long messages were sent, if that was without a break. */
  sendingMs?: number;
  /** Where messages end in one version only. */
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

/** What belongs together: one source, or one component. */
interface Group {
  rows: RunRow[];
  missing: Missing[];
}
/** By how much the two versions differ in the number that differs most, of 1. */
function differs({ rows }: Group): number {
  const apart = (a: Values = [0], b: Values = [0]) => Math.abs(mean(a) - mean(b)) / Math.max(mean(a), mean(b), 1e-9);
  return Math.max(
    ...rows.flatMap((row) => {
      if (row.kind === "expectation") return [];
      const own = apart(row.older, row.newer);
      if (row.kind !== "requests" && row.kind !== "work") return [own];
      const parts: Parts<string> = row.parts;
      const kinds = new Set(SIDES.flatMap((side) => Object.keys(parts[side])));
      return [own, ...[...kinds].map((kind) => apart(parts.older[kind], parts.newer[kind]))];
    }),
  );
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
  const every = pairs.flatMap(({ older, newer }) => [older, newer]);
  const scale = Math.max(...pairs.map(({ older }) => older.scale));
  /** `few`: what three dots are, in what this counts. */
  const amounts = (all: Record<Side, Values>, good: "less" | "more", part: number, few: number) => {
    const blurred = (a: number, b: number) => Math.abs(a - b) <= Math.max(few, part * Math.max(a, b));
    return compare(exactly(all.older), exactly(all.newer), good, (a, b) => !blurred(a, b), blurred);
  };
  /** The numbers beside a number, those that are more than none in a run. */
  const partsOf = <K extends string>(kinds: readonly K[], of: (p: Played, kind: K) => number): Parts<K> => {
    const all = kinds.map((kind) => [kind, real((p) => of(p, kind))] as const);
    const some = (side: Side) =>
      Object.fromEntries(
        all.flatMap(([kind, n]) => (n[side].some((x) => x > 1e-6) ? [[kind, n[side]]] : [])),
      ) as Partial<Record<K, Values>>;
    return { older: some("older"), newer: some("newer") };
  };

  const asks = (p: Played, node: string) => p.requests.find((r) => r.node === node);
  const sources = new Set(every.flatMap((p) => [...p.requests.map((r) => r.node), ...p.partly]));
  const groups: Group[] = [];
  const unasked = new Map<Side | "both", string[]>();
  for (const node of sources) {
    const not = SIDES.filter((side) => pairs.some((pair) => !asks(pair[side], node)));
    if (!not.length) groups.push(requestRows(node));
    else {
      const where = not.length > 1 ? "both" : not[0];
      unasked.set(where, [...(unasked.get(where) ?? []), node]);
    }
  }
  for (const [where, nodes] of unasked) missing.push({ kind: "waits", nodes, in: where });
  if (!sources.size) missing.push({ kind: "requests" });

  function requestRows(node: string): Group {
    const of = (p: Played) => asks(p, node)!;
    const share = (count: (r: Requests) => number) => both((p) => count(of(p)) / of(p).sent);
    const sent = Math.min(...every.map((p) => of(p).sent));
    const got = share((r) => r.succeeded);
    // What still waits can succeed yet, all of it or none.
    const might = share((r) => r.succeeded + r.waiting);
    const verdict = compare(
      { low: got.older, high: might.older },
      { low: got.newer, high: might.newer },
      "more",
      (a, b) => Math.abs(a - b) * sent > FEW,
      (a, b) => Math.abs(a - b) <= SHARE,
    );
    const judged = every.some((p) => p.split) ? { held: true as const } : { verdict };
    const succeeded = real((p) => of(p).succeeded);
    const rows: RunRow[] = [
      {
        kind: "requests",
        node,
        sent: of(pairs[0].older).sent * pairs[0].older.scale,
        ...succeeded,
        parts: partsOf(["fallback", "failed", "waiting"], (p, kind) => of(p)[kind]),
        ...judged,
      },
    ];
    const { sendingMs } = of(pairs[0].older);
    if (sendingMs !== undefined)
      rows.push({ kind: "pace", node, ...real((p) => (of(p).succeeded * 1000) / sendingMs), ...judged });
    const all = every.map(of);
    if (all.some((r) => r.sinceMs !== all[0].sinceMs)) return { rows, missing: [{ kind: "time", why: "since", node }] };
    const gaps: Missing[] = [];
    for (const percentile of ["p50", "p95"] as const) {
      if (all.some((r) => r.samples < ENOUGH[percentile])) {
        gaps.push({ kind: "time", why: "few", node, percentile });
        continue;
      }
      const times = both((p) => of(p)[percentile]);
      const longer = (a: number, b: number) => {
        const [low, high] = a < b ? [a, b] : [b, a];
        return high - low > TIME.ms && high > low * TIME.ratio;
      };
      const quicker = compare(exactly(times.older), exactly(times.newer), "less", longer, (a, b) => !longer(a, b));
      const held = !every.every((p) => isWhole(p, node));
      rows.push({ kind: "time", node, percentile, ...times, ...(held ? { held } : { verdict: quicker }) });
    }
    return { rows, missing: gaps };
  }

  /** Whether all that the times at a component are about succeeded: for a source what it asked for, else everything. */
  function isWhole(p: Played, node: string): boolean {
    const own = asks(p, node);
    if (!own) return !p.harmed && !p.left;
    return !p.split && own.failed + own.waiting + own.fallback < 1e-6;
  }

  const endsIn = (side: Side) => Object.keys(pairs[0][side].work);
  const [then, now] = SIDES.map(endsIn);
  const work = then
    .filter((id) => now.includes(id))
    .map((node): Group => ({
      rows: [
        {
          kind: "work",
          node,
          ...real((p) => p.work[node].processed),
          parts: partsOf(
            WORK.filter((kind) => kind !== "processed"),
            (p, kind) => p.work[node][kind],
          ),
        },
      ],
      missing: [],
    }));
  let more = 0;
  for (const [all, most] of [
    [groups, SHOWN.requests],
    [work, SHOWN.work],
  ] as const) {
    const shown = new Set([...all].sort((a, b) => differs(b) - differs(a)).slice(0, most));
    more += all.length - shown.size;
    for (const group of all)
      if (shown.has(group)) {
        rows.push(...group.rows);
        missing.push(...group.missing);
      }
  }
  if (more) missing.push({ kind: "more", count: more });

  const backlog = real((p) => p.backlog.dots);
  const queued = amounts(backlog, "less", QUEUE, FEW * scale);
  // A queue is also short when less gets to it. So it says something only if nothing went wrong in any run, and if as much
  // got to the place with the longer one in both versions.
  const asMuch = pairs.every((pair) => {
    const longer = pair.older.backlog.dots > pair.newer.backlog.dots ? pair.older : pair.newer;
    const [a, b] = SIDES.map((side) => pair[side].given[longer.backlog.node ?? ""]);
    return a !== undefined && b !== undefined && Math.abs(a - b) <= FEW;
  });
  const held = (queued === "better" || queued === "worse") && (!asMuch || every.some((p) => p.harmed));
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

  const only = (mine: string[], others: string[], side: Side) =>
    mine.filter((id) => !others.includes(id) && pairs.some((pair) => pair[side].work[id].processed > 0));
  return {
    sent: Math.round(pairs[0].older.sent * pairs[0].older.scale),
    scales: pairs.map(({ older }) => older.scale),
    playedMs: Math.max(...every.map((p) => p.playedMs)),
    cut: every.some((p) => p.cut),
    rows,
    missing,
    ...(pairs[0].older.sendingMs !== undefined && { sendingMs: pairs[0].older.sendingMs }),
    endsOnly: { older: only(then, now, "older"), newer: only(now, then, "newer") },
  };
}
