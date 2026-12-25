import { cleanText } from "../report/clean";
import { COUNTERS, RESULTS_FORMAT, type Counter } from "./format";

// Reads what k6 wrote: the script's own file, a `handleSummary(data)` or `--summary-export` file, or the newer
// machine-readable summary. The file is untrusted: only own keys, only numbers that can be true, and an error names the
// kind of file, never its contents.

export const MAX_RESULTS_BYTES = 5_000_000;
const MAX_METRICS = 5000;
const MAX_TEXT = 200;

/** What was measured for a part of the test (a source, a target, one request), or for all of it. */
export interface Measured {
  /** Requests that got an answer or gave up. */
  requests: number;
  p50?: number;
  p95?: number;
  /** How they ended. Absent from a file that isn't the script's own. */
  ends?: Record<Counter, number>;
  /** Requests that got none of the expected answers. */
  lost?: number;
}
export interface Results {
  /** Set by the script the app made; other files have totals only. */
  own?: {
    simulation: { id: string; title: string };
    plan: string;
    /** By the script's tag ("s1"): which node it was. */
    sources: Map<string, string>;
    targets: Map<string, string>;
    requests: Map<string, { source: string; edge: string; name: string }>;
    /** Requests k6 couldn't start, by source. */
    dropped: Map<string, number>;
  };
  total: Measured;
  /** By "s1", "t1" or "r1". */
  parts: Map<string, Measured>;
  dropped: number;
  /** How long the test ran. */
  durationMs?: number;
}

export type ResultsProblem =
  | "tooBig"
  | "unreadable"
  | "notJson"
  /** k6's CSV or JSON stream: every sample on a line. */
  | "stream"
  /** JSON, but nothing k6 writes. */
  | "notK6"
  /** From k6, without a single request in it. */
  | "noRequests";
export class ResultsError extends Error {
  constructor(readonly problem: ResultsProblem) {
    super(problem);
    this.name = "ResultsError";
  }
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o: unknown, key: string): unknown => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);
/** A count or a time: finite, and nothing below zero. */
const amount = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e15 ? v : undefined;
const words = (v: unknown): string => (typeof v === "string" ? cleanText(v).slice(0, MAX_TEXT) : "");

/** Every metric's values, whichever of k6's three shapes they came in. */
function metricsOf(file: Json): Map<string, Json> | undefined {
  const raw = own(file, "metrics") ?? own(own(file, "results"), "metrics");
  const out = new Map<string, Json>();
  if (Array.isArray(raw)) {
    for (const metric of raw.slice(0, MAX_METRICS)) {
      const [name, values] = [own(metric, "name"), own(metric, "values")];
      if (typeof name === "string" && isObject(values)) out.set(name, values);
    }
    return out;
  }
  if (!isObject(raw)) return undefined;
  for (const name of Object.keys(raw).slice(0, MAX_METRICS)) {
    const metric = own(raw, name);
    const values = own(metric, "values") ?? metric;
    if (isObject(values)) out.set(name, values);
  }
  return out;
}

const TAG = /^[srt]\d{1,4}$/;

function tags(value: unknown): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (isObject(value)) for (const key of Object.keys(value).slice(0, MAX_METRICS)) out.set(key, own(value, key));
  return out;
}

export function readResults(text: string): Results {
  const trimmed = text.replace(/^\ufeff/, "").trim();
  if (
    /^metric_name,timestamp,/.test(trimmed) ||
    /^\{"(?:type|metric)":"[^"]*".*\}\s*\n\s*\{/.test(trimmed.slice(0, 5000))
  )
    throw new ResultsError("stream");
  let file: unknown;
  try {
    file = JSON.parse(trimmed);
  } catch {
    throw new ResultsError("notJson");
  }
  if (!isObject(file)) throw new ResultsError("notK6");
  const metrics = metricsOf(file);
  if (!metrics) throw new ResultsError("notK6");
  const value = (name: string, ...keys: string[]) => {
    const values = metrics.get(name);
    for (const key of keys) {
      const n = amount(own(values, key));
      if (n !== undefined) return n;
    }
    return undefined;
  };
  // A part's name inside a metric's: "http_req_duration{source:s1}"; "" for all of it.
  const measured = (part: string): Measured | undefined => {
    const ends = Object.fromEntries(COUNTERS.map((c) => [c, value(`${c}${part}`, "count")])) as Record<
      Counter,
      number | undefined
    >;
    const wrong = COUNTERS.filter((c) => c !== "answered" && c !== "lost").reduce((sum, c) => sum + (ends[c] ?? 0), 0);
    // The script counts each request once by how it ended, and those that weren't answered once more as lost. Counts
    // that don't add up were changed by somebody, and then none of them says anything.
    const counted = (ends.answered !== undefined || ends.lost !== undefined) && (ends.lost ?? 0) === wrong;
    const requests = counted
      ? (ends.answered ?? 0) + (ends.lost ?? 0)
      : (value(`http_reqs${part}`, "count") ?? value(`http_req_duration${part}`, "count"));
    if (requests === undefined) return undefined;
    const rate = value("http_req_failed", "rate", "value");
    const [p50, p95] = [
      value(`http_req_duration${part}`, "med", "p(50)", "p50"),
      value(`http_req_duration${part}`, "p(95)", "p95"),
    ];
    // Without a request, k6 writes zeros. And half of the answers can't take longer than 95% of them.
    const times = requests > 0 && !(p50 !== undefined && p95 !== undefined && p95 < p50);
    return {
      requests,
      ...(times ? { p50, p95 } : {}),
      ...(counted
        ? {
            ends: Object.fromEntries(COUNTERS.map((c) => [c, ends[c] ?? 0])) as Record<Counter, number>,
            lost: ends.lost ?? 0,
          }
        : !part && rate !== undefined && rate <= 1
          ? { lost: Math.round(rate * requests) }
          : {}),
    };
  };
  const total = measured("");
  if (!total) throw new ResultsError(metrics.has("iterations") || metrics.has("vus") ? "noRequests" : "notK6");
  if (!(total.requests > 0)) throw new ResultsError("noRequests");
  const parts = new Map<string, Measured>();
  const result: Results = {
    total,
    parts,
    dropped: value("dropped_iterations", "count") ?? 0,
    durationMs:
      amount(own(file, "durationMs")) ??
      amount(own(own(file, "state"), "testRunDurationMs")) ??
      (amount(own(own(file, "config"), "duration")) ?? NaN) * 1000,
  };
  if (!Number.isFinite(result.durationMs)) delete result.durationMs;
  if (own(file, "format") !== RESULTS_FORMAT) return result;

  const nodes = (key: string) =>
    new Map(
      [...tags(own(file, key))].flatMap(([tag, id]) => (TAG.test(tag) && typeof id === "string" ? [[tag, id]] : [])),
    );
  const simulation = own(file, "simulation");
  const id = own(simulation, "id");
  const dropped = new Map<string, number>();
  for (const [name, source] of tags(own(file, "scenarios")))
    if (typeof source === "string" && TAG.test(source) && /^[\w-]{1,80}$/.test(name))
      dropped.set(source, (dropped.get(source) ?? 0) + (value(`dropped_iterations{scenario:${name}}`, "count") ?? 0));
  result.own = {
    simulation: { id: typeof id === "string" ? id : "", title: words(own(simulation, "title")) },
    plan: words(own(file, "plan")),
    sources: nodes("sources"),
    targets: nodes("targets"),
    requests: new Map(
      [...tags(own(file, "requests"))].flatMap(([tag, r]) => {
        const [source, edge] = [own(r, "source"), own(r, "edge")];
        return TAG.test(tag) && typeof source === "string" && typeof edge === "string"
          ? [[tag, { source, edge, name: words(own(r, "name")) }]]
          : [];
      }),
    ),
    dropped,
  };
  for (const [kind, names] of [
    ["source", result.own.sources],
    ["target", result.own.targets],
    ["request", result.own.requests],
  ] as const)
    for (const tag of names.keys()) {
      const part = measured(`{${kind}:${tag}}`);
      if (part) parts.set(tag, part);
    }
  return result;
}

/** Reads a file someone chose or dropped. Rejects with a `ResultsError`. */
export async function readResultsFile(file: File): Promise<Results> {
  if (file.size > MAX_RESULTS_BYTES) {
    const head = await file
      .slice(0, 5000)
      .text()
      .catch(() => "");
    throw new ResultsError(/^metric_name,timestamp,|^\{"(?:type|metric)":"/.test(head) ? "stream" : "tooBig");
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new ResultsError("unreadable");
  }
  return readResults(text);
}
