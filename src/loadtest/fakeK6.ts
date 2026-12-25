// Tests only: a small stand-in for k6, enough to run the exported script. It starts iterations when k6's arrival-rate
// executors do (docs: constant-arrival-rate, ramping-arrival-rate; checked against k6's source, v1.3.0 and v2.4.0), and
// counts what the script reports. It doesn't measure time: the caller's `answer` says how each request ended.

interface Stage {
  target: number;
  duration: string;
}
export interface FakeScenario {
  executor: string;
  startTime?: string;
  startRate?: number;
  rate?: number;
  timeUnit: string;
  duration?: string;
  stages?: Stage[];
  preAllocatedVUs: number;
  maxVUs: number;
  tags: Record<string, string>;
}
export interface FakeOptions {
  scenarios: Record<string, FakeScenario>;
  thresholds: Record<string, string[]>;
  [key: string]: unknown;
}
export interface FakeRequest {
  scenario: string;
  atMs: number;
  method: string;
  url: string;
  body: string | null;
  headers: Record<string, string>;
  tags: Record<string, string>;
  timeout: string;
}
export interface FakeAnswer {
  status: number;
  error_code?: number;
  ms?: number;
}

export const msOf = (text: string) => {
  const m = /^(\d+)(ms|s)$/.exec(text);
  if (!m) throw new Error(`Not a k6 duration: ${text}`);
  return Number(m[1]) * (m[2] === "s" ? 1000 : 1);
};

/** When a scenario's iterations start, in ms from the start of the test. */
export function arrivals(s: FakeScenario): number[] {
  const whole = (n: number | undefined, least: number) => {
    if (!Number.isInteger(n) || n! < least) throw new Error(`k6 takes a whole number here, not ${n}`);
    return n!;
  };
  const from = s.startTime ? msOf(s.startTime) : 0;
  const unit = msOf(s.timeUnit);
  whole(s.maxVUs, whole(s.preAllocatedVUs, 1));
  const out: number[] = [];
  if (s.executor === "constant-arrival-rate") {
    const every = unit / whole(s.rate, 1);
    const length = msOf(s.duration!);
    if (length < 1000) throw new Error("k6 wants a duration of at least 1s");
    for (let i = 0; i * every < length - 1e-6; i++) out.push(from + i * every);
    return out;
  }
  if (s.executor !== "ramping-arrival-rate") throw new Error(`Unknown executor ${s.executor}`);
  let rate = whole(s.startRate, 0) / unit;
  let [at, area, next] = [0, 0, 1];
  for (const stage of s.stages!) {
    const target = whole(stage.target, 0) / unit;
    const length = msOf(stage.duration);
    if (length > 0) {
      const slope = (target - rate) / length;
      const total = ((rate + target) * length) / 2;
      while (next <= area + total + 1e-9) {
        // The time at which the area under this stage reaches what's missing.
        const need = next - area;
        const x =
          Math.abs(slope) < 1e-15
            ? need / rate
            : (-rate + Math.sqrt(Math.max(0, rate * rate + 2 * slope * need))) / slope;
        out.push(from + at + x);
        next++;
      }
      area += total;
      at += length;
    }
    rate = target;
  }
  return out;
}

export interface FakeRun {
  options: FakeOptions;
  requests: FakeRequest[];
  /** What `handleSummary` returned: the files and "stdout". */
  files: Record<string, string>;
}

/** The parts of the script a run needs. Throws what the script throws while it loads. */
export function loadScript(script: string, env: Record<string, string>, request: (...args: unknown[]) => unknown) {
  const counts: { name: string; value: number; tags: Record<string, string> }[] = [];
  class Counter {
    constructor(readonly name: string) {}
    add(value: number, tags: Record<string, string>) {
      counts.push({ name: this.name, value, tags });
    }
  }
  const exec = { scenario: { name: "", iterationInTest: 0 } };
  const body = script
    .replace(/^import .*;$/gm, "")
    .replace(/^export default function /m, "const iteration = function ")
    .replace(/^export (const|function) /gm, "$1 ");
  const made = new Function(
    "http",
    "exec",
    "Counter",
    "__ENV",
    `"use strict";${body}\nreturn { options, iteration, handleSummary };`,
  )({ request }, exec, Counter, env) as {
    options: FakeOptions;
    iteration: () => void;
    handleSummary: (data: unknown) => Record<string, string>;
  };
  return { ...made, exec, counts };
}

const percentile = (sorted: number[], p: number) => {
  if (!sorted.length) return 0;
  const at = (sorted.length - 1) * p;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(sorted.length - 1, low + 1)] - sorted[low]) * (at - low);
};

/** Runs the whole script and gives its `handleSummary` what k6 would. */
export function runFakeK6(
  script: string,
  env: Record<string, string>,
  answer: (r: FakeRequest) => FakeAnswer = () => ({ status: 200 }),
): FakeRun {
  const requests: FakeRequest[] = [];
  const samples: { name: string; value: number; tags: Record<string, string> }[] = [];
  let [scenario, atMs] = ["", 0];
  const loaded = loadScript(script, env, (...args) => {
    const [method, url, body, params] = args as [
      string,
      string,
      string | null,
      { headers: Record<string, string>; tags: Record<string, string>; timeout: string },
    ];
    const request: FakeRequest = { scenario, atMs, method, url, body, ...params };
    requests.push(request);
    const a = answer(request);
    const tags = { ...loaded.options.scenarios[scenario].tags, ...params.tags };
    samples.push({ name: "http_req_duration", value: a.ms ?? 20, tags });
    samples.push({ name: "http_reqs", value: 1, tags });
    return { error_code: 0, ...a };
  });
  const starts = Object.entries(loaded.options.scenarios)
    .flatMap(([name, s]) => {
      if (!/^[0-9A-Za-z_-]+$/.test(name)) throw new Error(`k6 refuses the scenario name ${name}`);
      return arrivals(s).map((at, i) => ({ name, at, i }));
    })
    .sort((a, b) => a.at - b.at);
  for (const { name, at, i } of starts) {
    [scenario, atMs] = [name, at];
    loaded.exec.scenario = { name, iterationInTest: i };
    loaded.iteration();
    // k6 adds the scenario's tags to the script's own metrics too.
    for (const c of loaded.counts.splice(0))
      samples.push({ ...c, tags: { ...loaded.options.scenarios[name].tags, ...c.tags } });
  }
  const metrics: Record<string, unknown> = {};
  const add = (key: string, limits: string[]) => {
    const [, name, tag] = /^([a-z_]+)(?:\{(.+)\})?$/.exec(key)!;
    const [k, v] = tag ? tag.split(":") : [];
    const values = samples.filter((s) => s.name === name && (!k || s.tags[k] === v)).map((s) => s.value);
    const trend = name === "http_req_duration";
    const sorted = [...values].sort((a, b) => a - b);
    metrics[key] = {
      type: trend ? "trend" : "counter",
      contains: trend ? "time" : "default",
      values: trend
        ? {
            med: percentile(sorted, 0.5),
            "p(95)": percentile(sorted, 0.95),
            "p(99)": percentile(sorted, 0.99),
            max: sorted.at(-1) ?? 0,
            count: sorted.length,
          }
        : { count: values.reduce((sum, x) => sum + x, 0), rate: 0 },
      ...(limits.length ? { thresholds: Object.fromEntries(limits.map((l) => [l, { ok: true }])) } : {}),
    };
  };
  for (const name of new Set(samples.map((s) => s.name))) add(name, []);
  for (const [key, limits] of Object.entries(loaded.options.thresholds)) add(key, limits);
  const files = loaded.handleSummary({
    metrics,
    state: { testRunDurationMs: Math.max(0, ...requests.map((r) => r.atMs)) + 50 },
  });
  return { options: loaded.options, requests, files };
}
