import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import {
  harmful,
  outageOrder,
  outageSimulation,
  shownShare,
  SWEEP_LIMITS,
  type OutageOutcome,
  type OutagePlan,
} from "./outagePlan";
import { outageStart, sweepOutages, type SweepOptions } from "./outageSweep";

// What breaks first: each component down in turn, measured against the same run with nothing down. No millisecond
// budgets: the clock is injected.

const node = (id: string, stencil: string, props?: Record<string, unknown>): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  ...(props ? { props } : {}),
});
const edge = (from: string, to: string, kind: "sync" | "async" = "sync"): DiagramEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  kind,
});

/** Fast enough that nothing queues until something is down. */
const fast = { latencyMs: 10, concurrency: 20 };

/** A shop calls an API, which writes to a database and queues work for a worker with room to catch up. */
const shop = (over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "Shop",
  nodes: [
    node("web", "client.browser", { ratePerSec: 20 }),
    node("api", "service.node", fast),
    node("db", "postgres"),
    node("jobs", "azure.service-bus.queue"),
    node("worker", "service.dotnet", { latencyMs: 100, concurrency: 10 }),
  ],
  edges: [edge("web", "api"), edge("api", "db"), edge("api", "jobs", "async"), edge("jobs", "worker", "async")],
  ...over,
});

function sweep(d: DiagramFile, opts: SweepOptions = {}) {
  const it = sweepOutages(d, { wallMs: Infinity, ...opts });
  let plan: OutagePlan | undefined;
  const outcomes: OutageOutcome[] = [];
  for (;;) {
    const next = it.next();
    if (next.done)
      return { plan: plan!, outcomes, end: next.value, by: (id: string) => outcomes.find((o) => o.node === id)! };
    if (next.value.kind === "plan") plan = next.value.plan;
    if (next.value.kind === "outcome") outcomes.push(next.value.outcome);
  }
}
const ranked = (d: DiagramFile, outcomes: OutageOutcome[]) =>
  outcomes
    .filter(harmful)
    .sort(outageOrder((id) => d.nodes.findIndex((n) => n.id === id)))
    .map((o) => o.node);

const outcome = (id: string, o: Partial<OutageOutcome> = {}): OutageOutcome => ({
  node: id,
  missing: 0,
  lost: 0,
  deadLettered: 0,
  waiting: 0,
  callers: [],
  recoveredMs: 0,
  failed: [],
  ...o,
});

describe("the order", () => {
  const order = (...list: OutageOutcome[]) => [...list].sort(outageOrder((id) => id.charCodeAt(0))).map((o) => o.node);

  it("puts the larger missing share first, whatever was lost or however slow the recovery", () => {
    expect(
      order(outcome("a", { missing: 20, lost: 9000, recoveredMs: null }), outcome("b", { missing: 90, lost: 1 })),
    ).toEqual(["b", "a"]);
  });
  it("breaks ties by messages lost, then the slower recovery, then reading order", () => {
    const same = { missing: 50, lost: 10 };
    expect(order(outcome("a", same), outcome("b", { ...same, lost: 11 }))).toEqual(["b", "a"]);
    expect(
      order(
        outcome("a", { ...same, recoveredMs: 0 }),
        outcome("b", { ...same, recoveredMs: 3000 }),
        outcome("c", { ...same, recoveredMs: null }),
      ),
    ).toEqual(["c", "b", "a"]);
    expect(order(outcome("b", same), outcome("c", same), outcome("a", same))).toEqual(["a", "b", "c"]);
    const never = { ...same, recoveredMs: null };
    expect(order(outcome("b", never), outcome("a", never))).toEqual(["a", "b"]);
  });
  it("treats every share under 5% as the same, as the card shows them", () => {
    expect(shownShare(outcome("a", { missing: 4 }))).toBe(0);
    expect(shownShare(outcome("a", { missing: 5 }))).toBe(5);
    expect(order(outcome("a", { missing: 4, lost: 1 }), outcome("b", { missing: 1, lost: 2 }))).toEqual(["b", "a"]);
  });
});

describe("the sweep", () => {
  it("ranks what stops the traffic over what stops part of it, and names what does no lasting harm", () => {
    const d = shop();
    const s = sweep(d);
    expect(s.end).toBe("complete");
    expect(ranked(d, s.outcomes)).toEqual(["api", "db", "jobs"]);
    // Ten seconds at 20 a second, and the one it was working on.
    expect(s.by("api")).toMatchObject({ missing: 100, lost: 201, callers: ["web"], recoveredMs: 0 });
    // Half of what arrives is a database write, half a job.
    expect(s.by("db").missing).toBe(50);
    expect(s.by("db").callers).toEqual(["api"]);
    // The queue holds the worker's work until it's back: late, not lost.
    expect(harmful(s.by("worker"))).toBe(false);
    expect(s.by("worker")).toMatchObject({ lost: 0, waiting: 0, callers: [] });
    expect(s.by("worker").recoveredMs).toBeGreaterThan(0);
  });

  it("takes down components only: not sources, monitoring or what no message reaches", () => {
    const d = shop();
    d.nodes.push(node("grafana", "grafana"), node("spare", "service.node"));
    d.edges.push({ ...edge("api", "grafana", "async"), relation: "flow" });
    const s = sweep(d);
    expect([...s.plan.candidates].sort()).toEqual(["api", "db", "jobs", "worker"]);
    expect(s.plan.idle).toEqual(["spare"]);
    // Monitoring isn't where traffic ends, either: its copies would dilute every share.
    expect(s.by("db").missing).toBe(50);
  });

  it("tries the busiest first", () => {
    const d = shop();
    d.nodes.push(node("rare", "client.browser", { ratePerSec: 1 }), node("side", "service.node"));
    d.edges.push(edge("rare", "side"));
    expect(sweep(d).plan.candidates.at(-1)).toBe("side");
  });

  it("doesn't blame an outage for what the system loses anyway", () => {
    const d = shop();
    // A separate path that fails half its requests, whatever else happens.
    d.nodes.push(
      node("bots", "client.browser", { ratePerSec: 40 }),
      node("flaky", "service.node", { ...fast, failureRate: 0.5 }),
    );
    d.edges.push(edge("bots", "flaky"));
    const s = sweep(d);
    expect(s.plan.baselineLoses).toBe(true);
    expect(s.by("worker").lost).toBe(0);
    expect(harmful(s.by("worker"))).toBe(false);
    // The database's own losses only: 200 calls in 10 s, give or take the chance difference on the flaky path.
    expect(Math.abs(s.by("db").lost - 200)).toBeLessThan(90);
    expect(s.by("db").callers).toEqual(["api"]);
    // Down, it loses the half that would have succeeded, not all it was sent.
    expect(Math.abs(s.by("flaky").lost - 200)).toBeLessThan(90);
  });

  it("allows for chance: a queue whose worker fails half its messages anyway isn't hit by an outage it rides out", () => {
    // Only these seeds' own luck differs between the runs; none of it is the outage's doing.
    const blamed = [1, 2, 3, 4, 5, 6].map((seed) => {
      const d = shop();
      d.nodes[3].props = { maxDeliveryCount: 1 };
      d.nodes[4].props = { latencyMs: 100, concurrency: 10, failureRate: 0.5 };
      const traffic: Simulation["traffic"] = [
        { id: "t", node: "web", shape: { kind: "constant", ratePerSec: 20, durationMs: 30_000 } },
      ];
      d.simulations = [{ id: "s", title: "S", seed, traffic }];
      const s = sweep(d, { simulation: "s" });
      expect(s.plan.baselineLoses).toBe(true);
      const { lost, callers } = s.by("worker");
      return { lost, callers };
    });
    expect(blamed).toEqual(blamed.map(() => ({ lost: 0, callers: [] })));
  });

  it("counts even one lost message when the system otherwise loses none", () => {
    const d = shop();
    d.nodes.push(node("rare", "client.browser", { ratePerSec: 0.2 }), node("side", "service.node"));
    d.edges.push(edge("rare", "side"));
    const side = sweep(d).by("side");
    expect(side.lost).toBeGreaterThan(0);
    expect(side.lost).toBeLessThan(4);
    expect(harmful(side)).toBe(true);
  });

  it("says when a component's backlog never clears", () => {
    const d = shop();
    // 20 a second arrive and it can do 21: ten seconds' worth stays queued.
    d.nodes[4].props = { latencyMs: 95, concurrency: 2, jitter: 0 };
    const worker = sweep(d).by("worker");
    expect(worker).toMatchObject({ lost: 0, recoveredMs: null });
    expect(worker.waiting).toBeGreaterThan(50);
    expect(harmful(worker)).toBe(true);
  });

  it("gives the same numbers every time, and however the components are shared out", () => {
    const d = shop();
    const whole = sweep(d);
    expect(sweep(d)).toEqual({ ...whole, by: expect.any(Function) });
    const parts = [0, 1, 2].flatMap((part) => sweep(d, { part, of: 3 }).outcomes);
    const byNode = (a: OutageOutcome, b: OutageOutcome) => a.node.localeCompare(b.node);
    expect(parts.sort(byNode)).toEqual([...whole.outcomes].sort(byNode));
  });

  it("is the run Live plays: its drill report says the same", () => {
    const d = shop();
    const s = sweep(d);
    const run = createSimulationRun(d, outageSimulation(s.plan, "api"));
    run.step(s.plan.simulation.durationMs!);
    expect(run.state().done).toBe(true);
    expect(run.state().drills).toMatchObject([
      { lost: s.by("api").lost, callers: s.by("api").callers, recoveredMs: 0, startMs: 5000, endMs: 15_000 },
    ]);
  });

  it("leaves the diagram as it was", () => {
    const d = shop();
    const before = structuredClone(d);
    sweep(d);
    expect(d).toEqual(before);
  });
});

describe("limits", () => {
  it("stops at its wall-clock budget with what it finished, and says so", () => {
    let clock = 0;
    const d = shop();
    // One reading per look at the clock: enough for the run with nothing down and one outage.
    const s = sweep(d, { now: () => clock++, wallMs: 150 });
    expect(s.end).toBe("time");
    expect(s.outcomes.length).toBeGreaterThan(0);
    expect(s.outcomes.length).toBeLessThan(s.plan.candidates.length);
    expect(s.outcomes).toEqual(sweep(d).outcomes.slice(0, s.outcomes.length));
  });
  it("has nothing to rank when even the run with nothing down doesn't fit", () => {
    let clock = 0;
    expect(sweep(shop(), { now: () => clock++, wallMs: 5 })).toMatchObject({ end: "tooBig", outcomes: [] });
  });
  it("refuses a simulation that would start too much work", () => {
    const d = shop({ simulations: [{ id: "s", title: "S", traffic: [burst(1e9)] }] });
    expect(sweep(d, { simulation: "s" })).toMatchObject({ end: "tooBig", outcomes: [] });
  });
  it("has no traffic without a source that sends, or a component for it to reach", () => {
    const quiet = shop();
    quiet.nodes[0].props = { ratePerSec: 0 };
    expect(sweep(quiet).end).toBe("traffic");
    expect(sweep(shop({ nodes: [node("web", "client.browser")], edges: [] })).end).toBe("traffic");
    expect(sweep(shop({ nodes: [], edges: [] })).end).toBe("traffic");
    expect(sweep(shop(), { simulation: "gone" }).end).toBe("complete");
  });
});

const burst = (count: number, atMs = 0, spreadMs = 1000): Simulation["traffic"][number] => ({
  id: "t",
  node: "web",
  shape: { kind: "burst", count, atMs, spreadMs },
});

describe("a saved simulation's traffic", () => {
  const steady = (over: Partial<Simulation> = {}): Simulation => ({
    id: "s",
    title: "Rush",
    seed: 3,
    traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 50, durationMs: 20_000 } }],
    ...over,
  });

  it("starts after 5 s, or a quarter of the way into short traffic, or at the busiest 10 s", () => {
    const at = (...traffic: Simulation["traffic"]) => outageStart(steady({ traffic }));
    expect(outageStart(steady())).toBe(5000);
    expect(at(burst(10, 0, 4000))).toBe(1000);
    expect(at(burst(10, 0, 0))).toBe(500);
    expect(at(burst(10, 8000, 0))).toBe(8000);
    const spike = {
      kind: "spike",
      baseRate: 1,
      peakRate: 100,
      atMs: 20_000,
      peakMs: 10_000,
      durationMs: 40_000,
    } as const;
    expect(at({ id: "t", node: "web", shape: spike })).toBe(20_000);
    // Late enough to be busy, early enough for its recovery to be seen within the minute.
    expect(at({ id: "t", node: "web", shape: { ...spike, atMs: 50_000, durationMs: 60_000 } })).toBeLessThanOrEqual(
      35_000,
    );
    expect(at(burst(10, 70_000))).toBeUndefined();
    expect(at()).toBeUndefined();
    expect(
      outageStart(steady({ traffic: [], timeline: [{ atMs: 9000, action: { do: "inject", node: "web", count: 5 } }] })),
    ).toBe(9000);
  });

  it("plays it without its own outages, keeping its other steps", () => {
    const d = shop({
      simulations: [
        steady({
          setup: { status: { db: "down" }, props: { worker: { latencyMs: 30 } } },
          timeline: [
            { atMs: 1000, action: { do: "status", node: "db", status: "down" } },
            { atMs: 1000, action: { do: "fault", fault: { kind: "node", node: "db", down: true } } },
            { atMs: 2000, action: { do: "note", text: "Look", pause: true } },
            { atMs: 3000, action: { do: "props", node: "worker", props: { latencyMs: 40 } } },
          ],
        }),
      ],
    });
    const { plan, outcomes, end } = sweep(d, { simulation: "s" });
    expect(end).toBe("complete");
    expect(plan.baselineLoses).toBe(false);
    expect(plan.simulation.setup).toEqual({ props: { worker: { latencyMs: 30 } } });
    expect(plan.simulation.timeline).toHaveLength(1);
    // Its own 10 s only, at 50 a second (and the two calls on their way): not from the first second on.
    expect(outcomes.find((o) => o.node === "db")!.lost).toBe(502);
  });

  it("names the expectations an outage breaks: not those that fail anyway", () => {
    const expectations: Simulation["expectations"] = [
      { id: "a", label: "Nothing is dropped", metric: { node: "db", field: "dropped" }, op: "==", value: 0 },
      { id: "b", label: "A million orders", metric: { node: "db", field: "processed" }, op: ">", value: 1e6 },
    ];
    const s = sweep(shop({ simulations: [steady({ expectations })] }), { simulation: "s" });
    expect(s.by("db").failed).toEqual(["Nothing is dropped"]);
    expect(s.by("worker").failed).toEqual([]);
  });

  it("counts a broken expectation as harm by itself", () => {
    const expectations: Simulation["expectations"] = [
      {
        id: "a",
        label: "The queue stays short",
        metric: { node: "jobs", field: "backlog" },
        op: "<",
        value: 50,
        when: "always",
      },
    ];
    const worker = sweep(shop({ simulations: [steady({ expectations })] }), { simulation: "s" }).by("worker");
    expect(worker).toMatchObject({ lost: 0, waiting: 0, failed: ["The queue stays short"] });
    expect(harmful(worker)).toBe(true);
  });

  it("plays at most a minute, and then doesn't judge what was meant for the end", () => {
    const long = steady({
      durationMs: 90_000,
      expectations: [
        { id: "a", label: "End", metric: { node: "db", field: "dropped" }, op: "==", value: 0 },
        { id: "b", label: "Always", metric: { node: "db", field: "dropped" }, op: "==", value: 0, when: "always" },
      ],
    });
    const s = sweep(shop({ simulations: [long] }), { simulation: "s" });
    expect(s.plan.cut).toBe(true);
    expect(s.plan.simulation.durationMs).toBe(SWEEP_LIMITS.simulatedMs);
    expect(s.by("db").failed).toEqual(["Always"]);
    expect(sweep(shop({ simulations: [steady()] }), { simulation: "s" }).plan.cut).toBe(false);
  });
});
