import type { Expectation } from "../../model/types";
import { COUNTED, OUTCOMES, SIDES, type Counted, type Outcome, type Side } from "./plan";
import type { Met, Pair, Played } from "./play";

// What the runs of two versions counted, side by side (docs/research/compare-runs.md). Nothing is judged: no number here
// says by itself which version is better.

/** As many sources, and components where messages end, have rows: those that differ most. */
const SHOWN = { sources: 3, ends: 4 } as const;
/** Anything less is how counters round. */
const SOME = 1e-6;

/** One number of one version, from each of its runs. Times in ms, the rest in real messages. */
export type Values = readonly number[];
export type Row =
  /** All that a source sent, by what became of it: together they are all of it. */
  | ({ kind: "requests"; node: string } & Record<Side, { sent: Values } & Record<Outcome, Values>>)
  /** `samples`: how many requests it comes from, those that failed included. */
  | ({ kind: "time"; node: string; percentile: "p50" | "p95" } & Record<Side, { ms: Values; samples: Values }>)
  /** None: that version doesn't have it. */
  | ({ kind: "component"; node: string } & Record<Side, Record<Counted, Values> | undefined>)
  /** `at`: where, when that's the same place in all runs. */
  | ({ kind: "backlog" } & Record<Side, { most: Values; at?: string }>)
  /** In how many runs it was met. */
  | ({ kind: "expectation"; label: string } & Record<Side, number>);

/** Why something has no row. */
export type Missing =
  /** Not all that these sources send becomes a request that waits for an answer. */
  | { kind: "waits"; nodes: string[] }
  /** So many sources and components. */
  | { kind: "more"; count: number }
  | { kind: "expectation"; label: string; in: Side };

export interface Table {
  /** Real messages sent, the same in all runs but for how dots round. */
  sent: number;
  runs: number;
  /** Messages per dot. */
  scale: number;
  /** The longest run, simulated. */
  playedMs: number;
  cut: boolean;
  rows: Row[];
  missing: Missing[];
  /** Something failed, was turned away, blocked or lost somewhere, or a fallback answered. */
  trouble: boolean;
}

const mean = (values: Values) => values.reduce((a, b) => a + b, 0) / values.length;
/** By how much two versions differ in the number that differs most, of 1. */
const differs = (older: Record<string, Values> | undefined, newer: Record<string, Values> | undefined): number =>
  older && newer
    ? Math.max(
        ...Object.keys(older).map((key) => {
          const [a, b] = [mean(older[key]), mean(newer[key])];
          return Math.abs(a - b) / Math.max(a, b, SOME);
        }),
      )
    : 1;
const some = (values: Values) => values.some((n) => n > SOME);

/** Undefined: the two versions weren't played alike, so there is nothing to show. */
export function tableOf(pairs: readonly Pair[], expectations: readonly Expectation[] = []): Table | undefined {
  const alike = ({ older, newer }: Pair) =>
    older.sent && older.scale === newer.scale && older.sent === newer.sent && older.stream === newer.stream;
  if (!pairs.every(alike)) return undefined;
  const { scale, sent } = pairs[0].older;
  const every = pairs.flatMap(({ older, newer }) => [older, newer]);
  const runs = (side: Side) => pairs.map((pair) => pair[side]);
  /** Of each side. */
  const both = <T>(of: (played: Played[]) => T): Record<Side, T> => ({
    older: of(runs("older")),
    newer: of(runs("newer")),
  });
  const each = <K extends string>(keys: readonly K[], of: (key: K) => Values) =>
    Object.fromEntries(keys.map((key) => [key, of(key)])) as Record<K, Values>;
  const missing: Missing[] = [];
  let more = 0;
  /** The first so many by how much they differ, in the order they came in. */
  const most = <T extends Row & { kind: "requests" | "component" }>(rows: T[], count: number): T[] => {
    const shown = new Set(
      [...rows].sort((a, b) => differs(b.older, b.newer) - differs(a.older, a.newer)).slice(0, count),
    );
    more += rows.length - shown.size;
    return rows.filter((row) => shown.has(row));
  };

  const asks = (p: Played, node: string) => p.requests.find((r) => r.node === node);
  const sources = [...new Set(every.flatMap((p) => [...p.requests.map((r) => r.node), ...p.partly]))];
  const counted = sources.filter((node) => every.every((p) => asks(p, node)));
  // A source counts a dot of several messages as one, though a part of it can have failed.
  const single = scale === 1;
  const uncounted = sources.filter((node) => !counted.includes(node));
  if (single && uncounted.length) missing.push({ kind: "waits", nodes: uncounted });
  const requests = most(
    (single ? counted : []).map((node) => ({
      kind: "requests" as const,
      node,
      ...both((played) => {
        const own = played.map((p) => asks(p, node)!);
        return { sent: own.map((r) => r.sent), ...each(OUTCOMES, (key) => own.map((r) => r[key])) };
      }),
    })),
    SHOWN.sources,
  );
  const times = requests.flatMap(({ node }) =>
    (["p50", "p95"] as const).map((percentile): Row => ({
      kind: "time",
      node,
      percentile,
      ...both((played) => {
        const own = played.map((p) => asks(p, node)!);
        return {
          ms: own.flatMap((r) => (r.samples > SOME ? [r[percentile]] : [])),
          samples: own.map((r) => r.samples),
        };
      }),
    })),
  );

  const components = [...new Set(every.flatMap((p) => Object.keys(p.components)))].map((node) => ({
    kind: "component" as const,
    node,
    ...both(
      (played) =>
        played[0].components[node] && each(COUNTED, (key) => played.map((p) => p.components[node][key] * p.scale)),
    ),
  }));
  const went = (row: (typeof components)[number], kinds: readonly Counted[]) =>
    SIDES.some((side) => row[side] && kinds.some((kind) => some(row[side]![kind])));
  // What was stopped or lost is always shown: it can be why the numbers of a source look good.
  const stopped = components.filter(
    (row) => went(row, ["rejected", "blocked", "lost"]) && !requests.some(({ node }) => node === row.node),
  );
  const ends = most(
    components.filter(
      (row) => !stopped.includes(row) && every.some((p) => p.ends.includes(row.node)) && went(row, COUNTED),
    ),
    SHOWN.ends,
  );
  if (more) missing.push({ kind: "more", count: more });

  const backlog = both((played) => {
    const places = new Set(played.map((p) => p.backlog.node));
    const [at] = places.size === 1 ? places : [];
    return { most: played.map((p) => p.backlog.dots * p.scale), ...(at !== undefined && { at }) };
  });
  const met = expectations.flatMap(({ label }, i): Row[] => {
    const results = both((played) => played.map((p): Met => p.expectations[i]));
    const not = SIDES.filter((side) => results[side].some((one) => one !== "pass" && one !== "fail"));
    missing.push(...not.map((side) => ({ kind: "expectation" as const, label, in: side })));
    const passed = (side: Side) => results[side].filter((one) => one === "pass").length;
    return not.length ? [] : [{ kind: "expectation", label, older: passed("older"), newer: passed("newer") }];
  });
  return {
    sent: Math.round(sent * scale),
    runs: pairs.length,
    scale,
    playedMs: Math.max(...every.map((p) => p.playedMs)),
    cut: every.some((p) => p.cut),
    rows: [
      ...requests,
      ...times,
      ...components.filter((row) => stopped.includes(row) || ends.includes(row)),
      { kind: "backlog", ...backlog },
      ...met,
    ],
    missing,
    trouble:
      components.some((row) => went(row, ["failed", "rejected", "blocked", "lost"])) ||
      requests.some((row) => SIDES.some((side) => some(row[side].fallback))),
  };
}
