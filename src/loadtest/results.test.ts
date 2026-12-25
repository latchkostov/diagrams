import { describe, expect, it } from "vitest";
import { MAX_RESULTS_BYTES, readResults, readResultsFile, ResultsError } from "./results";

const problem = (text: string) => {
  try {
    readResults(text);
  } catch (e) {
    expect(e).toBeInstanceOf(ResultsError);
    // Never what's in the file.
    expect((e as Error).message).not.toMatch(/secret/);
    return (e as ResultsError).problem;
  }
  return undefined;
};
const read = (value: unknown) => readResults(JSON.stringify(value));

describe("k6's three shapes", () => {
  it("reads handleSummary", () => {
    const r = read({
      metrics: {
        http_reqs: { type: "counter", contains: "default", values: { count: 200, rate: 20 } },
        http_req_duration: { type: "trend", contains: "time", values: { med: 12, "p(95)": 40 } },
        http_req_failed: { type: "rate", contains: "default", values: { rate: 0.05, passes: 10, fails: 190 } },
        dropped_iterations: { type: "counter", contains: "default", values: { count: 3, rate: 1 } },
      },
      state: { testRunDurationMs: 10_000 },
    });
    expect(r).toMatchObject({ total: { requests: 200, p50: 12, p95: 40, lost: 10 }, dropped: 3, durationMs: 10_000 });
    expect(r.own).toBeUndefined();
  });
  it("reads --summary-export", () => {
    const r = read({
      metrics: {
        http_reqs: { count: 200, rate: 20 },
        http_req_duration: { med: 12, "p(95)": 40, thresholds: { "p(95)<30": true } },
        http_req_failed: { value: 0.05, passes: 10, fails: 190 },
      },
      root_group: {},
    });
    expect(r).toMatchObject({ total: { requests: 200, p50: 12, p95: 40, lost: 10 }, dropped: 0 });
    expect(r.durationMs).toBeUndefined();
  });
  it("reads the machine-readable summary", () => {
    const r = read({
      version: "1.0.0",
      config: { duration: 10 },
      results: {
        metrics: [
          { name: "http_reqs", type: "counter", values: { count: 200, rate: 20 } },
          { name: "http_req_duration", type: "trend", values: { med: 12, "p(95)": 40 } },
          { name: "http_req_failed", type: "rate", values: { matches: 10, total: 200, rate: 0.05 } },
        ],
      },
    });
    expect(r).toMatchObject({ total: { requests: 200, p50: 12, p95: 40, lost: 10 }, durationMs: 10_000 });
  });
});

describe("a file that isn't one", () => {
  it("says what it is", () => {
    expect(problem("metric_name,timestamp,metric_value\nhttp_reqs,1,1")).toBe("stream");
    expect(problem('{"type":"Metric","data":{},"metric":"a"}\n{"type":"Point","data":{}}')).toBe("stream");
    expect(problem("secret stuff")).toBe("notJson");
    expect(problem('{"secret":1')).toBe("notJson");
    for (const text of [
      "null",
      "[]",
      "5",
      "{}",
      '{"nodes":[],"edges":[]}',
      '{"metrics":5}',
      '{"metrics":{"secret":{}}}',
    ])
      expect(problem(text), text).toBe("notK6");
    expect(problem('{"metrics":{"iterations":{"count":0}}}')).toBe("noRequests");
    expect(problem('{"metrics":{"http_reqs":{"count":0,"rate":0}}}')).toBe("noRequests");
  });
  it("is refused by its size before it is read, and a stream by its first line", async () => {
    const big = (head: string) => new File([head, new Uint8Array(MAX_RESULTS_BYTES).fill(32)], "x.json");
    await expect(readResultsFile(big("{"))).rejects.toMatchObject({ problem: "tooBig" });
    await expect(readResultsFile(big('{"type":"Metric"'))).rejects.toMatchObject({ problem: "stream" });
  });
});

describe("a hostile file", () => {
  it("has only numbers that can be true", () => {
    for (const bad of ["1e999", '"5"', "-1", "null", "{}", "[1]"]) {
      const r = readResults(
        `{"metrics":{"http_reqs":{"count":10},"http_req_duration":{"med":${bad},"p(95)":${bad}},"dropped_iterations":{"count":${bad}}}}`,
      );
      expect(r.total.p50, bad).toBeUndefined();
      expect(r.dropped, bad).toBe(0);
    }
  });
  it("can't use prototype keys, unknown tags or endless names", () => {
    const r = readResults(`{
      "format": "livediagrams-load-test/1",
      "__proto__": { "durationMs": 5 },
      "simulation": { "id": "s", "title": "a\\u202eb\\u0000${"x".repeat(5000)}" },
      "plan": 7,
      "sources": { "__proto__": "web", "constructor": "web", "s1": "web", "s2": 5, "<img>": "web" },
      "targets": [],
      "requests": { "r1": null, "r2": { "source": "s1", "edge": "e", "name": 4 }, "toString": { "source": "s1", "edge": "e" } },
      "scenarios": { "a}{b": "s1", "ok": "s1" },
      "metrics": {
        "__proto__": { "count": 9 },
        "answered": { "values": { "count": 10 } },
        "answered{source:s1}": { "values": { "count": 10 } },
        "dropped_iterations{scenario:ok}": { "values": { "count": 2 } }
      }
    }`);
    expect(r.durationMs).toBeUndefined();
    expect([...r.own!.sources]).toEqual([["s1", "web"]]);
    expect([...r.own!.requests.keys()]).toEqual(["r2"]);
    expect(r.own!.simulation.title).toMatch(/^abx+$/);
    expect(r.own!.simulation.title.length).toBeLessThanOrEqual(200);
    expect(r.own!.dropped.get("s1")).toBe(2);
    expect(({} as Record<string, unknown>).count).toBeUndefined();
  });
  it("isn't read through what every object inherits", () => {
    const inherited = {
      med: 5,
      simulation: { id: "x" },
      format: "livediagrams-load-test/1",
      durationMs: 5,
      values: { count: 9 },
    };
    for (const [key, value] of Object.entries(inherited))
      Object.defineProperty(Object.prototype, key, { value, configurable: true });
    let own: string[], total: string;
    try {
      const r = readResults('{"metrics":{"http_reqs":{"count":10},"http_req_duration":{"p(95)":8}}}');
      own = Object.keys(r).filter((key) => r[key as keyof typeof r] !== undefined);
      total = JSON.stringify({ ...r.total });
    } finally {
      for (const key of Object.keys(inherited)) Reflect.deleteProperty(Object.prototype, key);
    }
    expect(own).not.toContain("own");
    expect(own).not.toContain("durationMs");
    expect(JSON.parse(total)).toEqual({ requests: 10, p95: 8 });
  });
  it("has no times or counts that contradict each other", () => {
    const file = (duration: object, counts: object) =>
      read({ metrics: { http_reqs: { count: 100 }, http_req_duration: duration, ...counts } }).total;
    const odd = file({ med: 100, "p(95)": 50 }, {});
    expect([odd.requests, odd.p50, odd.p95]).toEqual([100, undefined, undefined]);
    const counts = (lost: number) => ({ answered: { count: 100 }, lost: { count: lost }, failed: { count: 5 } });
    expect(file({ med: 1, "p(95)": 2 }, counts(5)).ends).toMatchObject({ answered: 100, failed: 5 });
    expect(file({ med: 1, "p(95)": 2 }, counts(0)).ends).toBeUndefined();
  });
  it("without metrics in a file that calls itself ours is still refused", () => {
    expect(problem('{"format":"livediagrams-load-test/1"}')).toBe("notK6");
  });
});
