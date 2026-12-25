import { countOf } from "../loadtest/load";
import { planLoadTest } from "../loadtest/plan";
import { COUNTERS, RESULTS_FORMAT, type Counter } from "../loadtest/format";
import { loadTestShop } from "./loadTestFixture";

interface Part {
  p50: number;
  p95: number;
  ends: Partial<Record<Counter, number>>;
}

/** A results file for the shop's first simulation, as the exported script writes it, with made-up numbers. */
export function loadTestResults(state: string): string {
  const plan = planLoadTest(loadTestShop, loadTestShop.simulations![0]);
  const [web, partner] = plan.scenarios.map((s) => countOf(s.load));
  const same = state === "same";
  const parts: Record<string, Part> = {
    "source:s1": { p50: 71, p95: 118, ends: { answered: web - 6, refused: same ? 0 : 6, lost: same ? 0 : 6 } },
    "source:s2": same
      ? { p50: 48, p95: 55, ends: { answered: partner } }
      : { p50: 116, p95: 136, ends: { answered: partner } },
    "request:r1": { p50: 74, p95: 110, ends: { answered: 262 } },
    "request:r2": { p50: 62, p95: 92, ends: { answered: 131 } },
    "request:r3": { p50: 88, p95: 160, ends: { answered: 38, refused: same ? 0 : 6, lost: same ? 0 : 6 } },
    "request:r4": { p50: 116, p95: 136, ends: { answered: partner } },
  };
  if (same) parts["source:s1"] = { p50: 73, p95: 90, ends: { answered: web } };
  parts["target:t1"] = parts["source:s1"];
  parts["target:t2"] = parts["source:s2"];
  parts[""] = {
    p50: 81,
    p95: 132,
    ends: {
      answered: parts["source:s1"].ends.answered! + partner,
      refused: parts["source:s1"].ends.refused ?? 0,
      lost: parts["source:s1"].ends.lost ?? 0,
    },
  };
  const metrics: Record<string, { values: Record<string, number> }> = {
    dropped_iterations: { values: { count: 0, rate: 0 } },
    http_reqs: { values: { count: web + partner, rate: 53 } },
  };
  for (const [part, { p50, p95, ends }] of Object.entries(parts)) {
    const tag = part && `{${part}}`;
    metrics[`http_req_duration${tag}`] = { values: { med: p50, "p(95)": p95 } };
    if (state !== "totals") for (const c of COUNTERS) metrics[`${c}${tag}`] = { values: { count: ends[c] ?? 0 } };
  }
  if (state === "totals") return JSON.stringify({ metrics, state: { testRunDurationMs: 12_100 } });
  return JSON.stringify(
    {
      format: RESULTS_FORMAT,
      simulation: plan.simulation,
      plan: plan.id,
      sources: Object.fromEntries(plan.sources.map((s) => [s.tag, s.node])),
      targets: Object.fromEntries(plan.targets.map((s) => [s.tag, s.node])),
      requests: Object.fromEntries(
        plan.requests.map((r) => [r.tag, { source: r.source, edge: r.edge, name: `${r.method} ${r.path}` }]),
      ),
      scenarios: Object.fromEntries(plan.scenarios.map((s) => [s.name, s.source])),
      durationMs: 12_100,
      metrics,
    },
    null,
    1,
  );
}
