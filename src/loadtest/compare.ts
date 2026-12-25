import type { Expectation } from "../model/types";
import { countOf, endOf, startOf } from "./load";
import type { LoadPlan, ScenarioPlan, Seen, Unseen } from "./plan";
import type { Played } from "./play";
import type { Measured, Results } from "./results";
import { METRIC_OF } from "./format";

// Planned beside measured: how far apart they are, and what usually explains it. Never which of them is right.

/** Below this many answers, a p95 is one or two of them. */
export const FEW_ANSWERS = 50;
/**
 * "About the same": times, the rate, and errors in points. The simulation counts in steps of 10 ms and gives an answer
 * 10 ms to come back, so two short times are the same within 20.
 */
const TIME_SHARE = 0.25;
const TIME_MS = 20;
const RATE_SHARE = 0.05;
const ERROR_POINTS = 0.01;

export type Difference = "same" | "higher" | "lower";
export interface Pair {
  planned?: number;
  measured?: number;
  /** Measured against planned, where there are both. */
  difference?: Difference;
}
export interface Row {
  tag: string;
  label: string;
  /** Requests a second while its traffic runs. */
  rate: Pair;
  p50: Pair;
  p95: Pair;
  /** The share without a proper answer. */
  errors: Pair;
  answers: number;
  /** The requests it sends, where there are several. */
  requests: Row[];
}

export type Finding =
  /** The test ended before its traffic did. */
  | { kind: "cutShort"; ranMs: number; plannedMs: number }
  /** k6 had no free virtual user. */
  | { kind: "notSent"; count: number }
  | { kind: "fewer"; source: string }
  | { kind: "slower"; source: string }
  /** The median fits and the slowest don't. */
  | { kind: "tail"; source: string }
  | { kind: "faster"; source: string }
  /** …and many were errors, which are often quick. */
  | { kind: "quickErrors"; source: string }
  | { kind: "moreErrors"; source: string }
  | { kind: "fewerErrors"; source: string }
  | { kind: "notAccepted"; count: number }
  | { kind: "refused"; count: number }
  | { kind: "failed"; count: number }
  | { kind: "timedOut"; count: number }
  | { kind: "fewAnswers"; source: string }
  /** It also calls what isn't in the script. */
  | { kind: "partly"; source: string }
  /** The diagram's model is older than the times a client waits. */
  | { kind: "noTimes" }
  | { kind: "same" };

export type Verdict = "pass" | "fail";
export interface CheckResult {
  expectation: Expectation;
  planned?: Verdict;
  measured?: Verdict;
  value?: number;
  seen?: Seen;
  /** Why there's nothing measured: a client can't see it, or this file doesn't say. */
  why?: Unseen | "file";
}
export interface Comparison {
  /**
   * How the file and the simulation belong together. `changed`: the same simulation, but its traffic, requests or
   * expectations changed since the script was made. `unknown`: the file doesn't say.
   */
  match: "same" | "changed" | "unknown";
  rows: Row[];
  /** For a file with totals only and several sources: which source a time belongs to isn't known. */
  totalsOnly: boolean;
  checks: CheckResult[];
  findings: Finding[];
}

const compareTo = (planned: number, measured: number, share: number, least: number): Difference =>
  Math.abs(measured - planned) <= Math.max(planned * share, least) + 1e-9
    ? "same"
    : measured > planned
      ? "higher"
      : "lower";

const pair = (planned: number | undefined, measured: number | undefined, share: number, least: number): Pair => ({
  planned,
  measured,
  ...(planned !== undefined && measured !== undefined
    ? { difference: compareTo(planned, measured, share, least) }
    : {}),
});

/** How long traffic runs, in seconds; not less than one, so a burst isn't a rate of thousands. */
const secondsOf = (scenarios: readonly ScenarioPlan[]) =>
  Math.max(
    1,
    (Math.max(...scenarios.map((s) => endOf(s.load))) - Math.min(...scenarios.map((s) => startOf(s.load)))) / 1000,
  );

const lostShare = (m: Measured | undefined) =>
  m && m.lost !== undefined && m.requests > 0 ? m.lost / m.requests : undefined;

const holds = ({ op, value }: Expectation, measured: number): boolean =>
  op === "<"
    ? measured < value
    : op === "<="
      ? measured <= value
      : op === "=="
        ? measured === value
        : op === ">="
          ? measured >= value
          : measured > value;

/** Whether the script's own file is about clients or components this plan doesn't have: another diagram's, most likely. */
export function isAboutOthers(plan: LoadPlan, { own }: Results): boolean {
  if (!own) return false;
  const has = (theirs: ReadonlyMap<string, string>, ours: readonly { node: string }[]) =>
    ours.some((x) => [...theirs.values()].includes(x.node));
  return !has(own.sources, plan.sources) || !has(own.targets, plan.targets);
}

export function compare(plan: LoadPlan, results: Results, played: Played): Comparison {
  // Nothing in it is about this simulation: its totals aren't either.
  if (isAboutOthers(plan, results)) return { match: "changed", rows: [], totalsOnly: false, checks: [], findings: [] };
  const file = results.own;
  const match = !file ? "unknown" : file.plan === plan.id ? "same" : "changed";
  /** What the file has for one of the plan's tags: by what the tag meant there, which a changed diagram may number anew. */
  const part = (kind: "sources" | "targets", node: string): Measured | undefined => {
    if (!file) return kind === "sources" && plan.sources.length === 1 ? results.total : undefined;
    for (const [tag, id] of file[kind]) if (id === node) return results.parts.get(tag);
    return undefined;
  };

  const findings: Finding[] = [];
  const rows = plan.sources.map((source): Row => {
    const scenarios = plan.scenarios.filter((s) => s.source === source.tag);
    const seconds = secondsOf(scenarios);
    const count = scenarios.reduce((sum, s) => sum + countOf(s.load), 0);
    const measured = part("sources", source.node);
    // The simulation's times are about every call; with some of them not in the script there's nothing to compare.
    const times =
      source.partly || !Object.hasOwn(played.sources, source.node) ? undefined : played.sources[source.node];
    const edges = new Set(plan.requests.filter((r) => r.source === source.tag).map((r) => r.edge));
    const calls = [...edges].flatMap((id) => (Object.hasOwn(played.calls, id) ? [played.calls[id]] : []));
    const sent = calls.reduce((sum, c) => sum + c.sent, 0);
    const lost = calls.reduce((sum, c) => sum + c.lost, 0);
    const row: Row = {
      tag: source.tag,
      label: source.label,
      rate: pair(count / seconds, measured && measured.requests / seconds, RATE_SHARE, 1 / seconds),
      p50: pair(times?.p50, measured?.p50, TIME_SHARE, TIME_MS),
      p95: pair(times?.p95, measured?.p95, TIME_SHARE, TIME_MS),
      errors: pair(
        sent > 0 && !source.partly ? Math.min(1, lost / sent) : undefined,
        lostShare(measured),
        0,
        ERROR_POINTS,
      ),
      answers: measured?.requests ?? 0,
      requests: [],
    };
    const requests = plan.requests.filter((r) => r.source === source.tag);
    if (requests.length > 1 && file)
      row.requests = requests.map((request) => {
        const name = `${request.method} ${request.path}`;
        const tag = [...file.requests].find(([, r]) => r.edge === request.edge && r.name === name)?.[0];
        const own = tag ? results.parts.get(tag) : undefined;
        const planned = scenarios.reduce(
          (sum, s) => sum + countOf(s.load) * (s.requests.find((r) => r.tag === request.tag)?.share ?? 0),
          0,
        );
        return {
          tag: request.tag,
          label: name,
          rate: pair(planned / seconds, own && own.requests / seconds, RATE_SHARE, 2 / seconds),
          p50: { measured: own?.p50 },
          p95: { measured: own?.p95 },
          errors: { measured: lostShare(own) },
          answers: own?.requests ?? 0,
          requests: [],
        };
      });
    return row;
  });

  const cut = results.durationMs !== undefined && results.durationMs < plan.endMs * 0.95 - 1000;
  if (cut) findings.push({ kind: "cutShort", ranMs: results.durationMs!, plannedMs: plan.endMs });
  if (results.dropped > 0) findings.push({ kind: "notSent", count: results.dropped });
  for (const [i, row] of rows.entries()) {
    const { label: source, p50, p95, errors } = row;
    if (!row.answers) continue;
    if (plan.sources[i].partly) findings.push({ kind: "partly", source });
    if (row.rate.difference === "lower" && !cut && !results.dropped) findings.push({ kind: "fewer", source });
    if (p50.difference === "higher") findings.push({ kind: "slower", source });
    else if (p95.difference === "higher")
      findings.push({ kind: p50.difference === "same" ? "tail" : "slower", source });
    else if (p50.difference === "lower" || p95.difference === "lower")
      findings.push({ kind: (errors.measured ?? 0) >= 0.1 ? "quickErrors" : "faster", source });
    if (errors.difference === "higher") findings.push({ kind: "moreErrors", source });
    if (errors.difference === "lower") findings.push({ kind: "fewerErrors", source });
    if (row.answers < FEW_ANSWERS) findings.push({ kind: "fewAnswers", source });
  }
  const ends = results.total.ends;
  if (ends) {
    // One in a hundred is worth a sentence; a single 404 isn't.
    const many = (n: number) => n > 0 && n / results.total.requests >= 0.01;
    if (many(ends.not_accepted)) findings.push({ kind: "notAccepted", count: ends.not_accepted });
    if (many(ends.refused)) findings.push({ kind: "refused", count: ends.refused });
    if (many(ends.failed)) findings.push({ kind: "failed", count: ends.failed });
    if (many(ends.timed_out)) findings.push({ kind: "timedOut", count: ends.timed_out });
  }
  const answered = rows.filter((r) => r.answers);
  if (!played.timed && answered.length) findings.push({ kind: "noTimes" });
  // Only of what could be compared: a time that's missing on one side isn't the same.
  if (!findings.length && answered.length && answered.every((r) => r.p50.difference)) findings.push({ kind: "same" });

  const checks = plan.checks.map((check): CheckResult => {
    const { expectation } = check;
    const state = Object.hasOwn(played.expectations, expectation.id)
      ? played.expectations[expectation.id].status
      : "pending";
    const planned = state === "pending" ? {} : { planned: state };
    if ("why" in check) return { expectation, ...planned, why: check.why };
    const source = plan.sources.find((s) => s.tag === check.tag);
    const target = plan.targets.find((x) => x.tag === check.tag);
    const measured = source ? part("sources", source.node) : part("targets", target!.node);
    const { seen } = check;
    const raw =
      seen === "p95" || seen === "p50"
        ? measured?.[seen]
        : (measured?.ends?.[METRIC_OF[seen]] ?? (seen === "lost" ? measured?.lost : undefined));
    if (raw === undefined) return { expectation, ...planned, why: "file" };
    const value = seen === "rate" ? raw / check.seconds! : raw;
    return { expectation, ...planned, seen, value, measured: holds(expectation, value) ? "pass" : "fail" };
  });
  return { match, rows, totalsOnly: !file && plan.sources.length > 1, checks, findings };
}
