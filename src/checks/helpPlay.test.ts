import { expect, it } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import { autoscalingFixture } from "../lab/autoscalingFixture";
import { edge, fast, node, sweep } from "../test/outages";
import stampede from "../examples/cache-stampede.json";
import { buildContext } from "./context";
import { helpChanges } from "./helpChanges";
import {
  HELP_KINDS,
  HELP_RUNS,
  helpDifference,
  pairsOf,
  type HelpBefore,
  type HelpKind,
  type HelpTried,
} from "./helpPlan";
import { wholeShare, type OutageMeasure } from "./outagePlan";
import { playHelp, type HelpEnd, type HelpOptions } from "./helpPlay";

const SIM: Simulation = { id: "own", title: "", traffic: [] };
/** Shoppers ask the shop, which asks the stock service: ten requests a second. */
const shop = (
  caller?: Record<string, unknown>,
  stock: Record<string, unknown> = fast,
  over: Partial<DiagramFile> = {},
): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "Shop",
    planning: { revision: "p4-w4" },
    nodes: [
      node("shoppers", "client.browser", { ratePerSec: 10 }),
      node("shop", "service.node", fast),
      node("stock", "service.node", stock),
    ],
    edges: [edge("shoppers", "shop"), edge("shop", "stock", "sync", caller ? { caller } : undefined)],
    ...over,
  }) as unknown as DiagramFile;

const choose = (d: DiagramFile, sim = SIM, id = "stock") => helpChanges(buildContext(d), id, sim);
const kinds = (d: DiagramFile, sim = SIM, id = "stock") => choose(d, sim, id).changes.map((c) => c.kind);
const skipped = (d: DiagramFile, sim = SIM) =>
  Object.fromEntries(choose(d, sim).skipped.map(({ kind, why }) => [kind, why]));

function play(d: DiagramFile, opts: Partial<HelpOptions> = {}) {
  const it = playHelp(d, { node: "stock", wallMs: Infinity, ...opts });
  const tried = {
    callers: new Map(),
    choice: { changes: [], skipped: [] },
    watchedMs: 0,
    before: [],
    after: {},
  } as unknown as {
    callers: HelpTried["callers"];
    watchedMs: number;
    choice: HelpTried["choice"];
    before: HelpBefore[];
    after: Partial<Record<HelpKind, OutageMeasure[]>>;
  };
  let end: HelpEnd;
  for (;;) {
    const next = it.next();
    if (next.done) {
      end = next.value;
      break;
    }
    const step = next.value;
    if (step.kind === "choice") Object.assign(tried, { choice: step.choice, watchedMs: step.watchedMs });
    if (step.kind === "before") tried.before[step.run] = step.outcome;
    if (step.kind === "after") (tried.after[step.change] ??= [])[step.run] = step.outcome!;
  }
  return { ...tried, end, did: (kind: HelpKind) => helpDifference(pairsOf(tried, kind)!) };
}

it("tries all six on a bare call to a service, in the order a request meets them", () => {
  expect(kinds(shop())).toEqual(["timeout", "retry", "breaker", "fallback", "replicas", "queue"]);
  expect(choose(shop()).skipped).toEqual([]);
  const by = Object.fromEntries(choose(shop()).changes.map((c) => [c.kind, c]));
  expect(by.timeout.edits).toEqual([{ id: "shop-stock", props: { caller: { deadlineMs: by.timeout.value } } }]);
  expect(by.replicas).toMatchObject({ edits: [{ id: "stock", props: { replicas: 2 } }], value: 2 });
  expect(by.retry).toMatchObject({ repeats: true, edits: [{ props: { caller: { retry: { budget: {} } } } }] });
});

it("leaves alone what is set, and keeps it beside what it adds", () => {
  const set = { deadlineMs: 700, breaker: {} };
  expect(skipped(shop(set))).toMatchObject({ timeout: "set", breaker: "set" });
  const fallback = choose(shop(set)).changes.find((c) => c.kind === "fallback")!;
  expect(fallback.edits[0].props).toEqual({ caller: { ...set, fallback: {} } });
  expect(skipped(shop(undefined, { ...fast, queue: { limit: 5 } }))).toMatchObject({ queue: "set" });
  expect(choose(autoscalingFixture(), SIM, "worker").skipped).toContainEqual({ kind: "replicas", why: "scales" });
});

it("says when a change is only for some of the calls", () => {
  const d = shop({ breaker: {} });
  d.nodes.push(node("admin", "service.node", fast));
  d.edges.push(edge("admin", "stock"));
  const by = Object.fromEntries(choose(d).changes.map((c) => [c.kind, c]));
  expect(by.breaker).toMatchObject({ edits: [{ id: "admin-stock" }], left: [{ why: "set", edges: ["shop-stock"] }] });
  expect(by.fallback.edits).toHaveLength(2);
  expect(by.fallback).not.toHaveProperty("left");
});

it("puts a limit on retries that have none, and changes nothing else about them", () => {
  const retry = { maxAttempts: 5, backoffMs: 50, retryOn: ["transient"] };
  const change = choose(shop({ retry })).changes.find((c) => c.kind === "retry")!;
  expect(change.limitOnly).toBe(true);
  expect(change.edits[0].props.caller).toEqual({ retry: { ...retry, budget: { percent: 20, minPerSec: 10 } } });
  expect(skipped(shop({ retry: { ...retry, budget: { percent: 10 } } })).retry).toBe("set");
});

it("doesn't repeat what isn't safe to repeat, nor try what the model doesn't play", () => {
  expect(
    skipped(shop({ retry: { maxAttempts: 1, backoffMs: 50, retryOn: ["transient"], idempotent: false } })).retry,
  ).toBe("unsafe");
  const old = (revision?: string) => shop(undefined, fast, { planning: revision ? { revision } : undefined } as never);
  expect(skipped(old())).toMatchObject({ timeout: "model", retry: "model", breaker: "model", fallback: "model" });
  expect(kinds(old())).toEqual(["replicas"]);
  expect(kinds(old("p3-w1"))).toEqual(["timeout", "replicas"]);
});

it("leaves out what the saved simulation sets itself: an edit of the diagram wouldn't show", () => {
  const sim = {
    ...SIM,
    setup: { edges: { "shop-stock": { caller: { breaker: null } } }, props: { stock: { replicas: 3 } } },
  } as unknown as Simulation;
  expect(skipped(shop(), sim)).toEqual({ breaker: "simulation", replicas: "simulation" });
});

it("changes a database's calls, but doesn't run one more of a hosted one, and has nothing for a topic", () => {
  const d = shop();
  d.nodes[2] = node("stock", "aws.dynamodb");
  expect(kinds(d)).not.toContain("replicas");
  const topic = shop();
  topic.nodes[2] = node("stock", "kafka.topic");
  topic.edges[1] = edge("shop", "stock", "async");
  expect(choose(topic)).toEqual({ changes: [], skipped: [] });
});

// Ten requests a second for the ten seconds the stock service is down: 100 of them, each asked once and refused at once.
// Only a fallback can answer them: a retry waits at most a few hundred milliseconds, and nothing else answers anything.
it("gets the answer that is known in advance", { timeout: 30_000 }, () => {
  const { before, did, after, end } = play(shop());
  expect(end).toBe("complete");
  expect(before.map((o) => o.share)).toEqual(Array(HELP_RUNS).fill(100));
  expect(did("fallback")).toMatchObject({ share: -1, recovery: 0 });
  expect(after.fallback!.map((o) => o.share)).toEqual(Array(HELP_RUNS).fill(0));
  expect(Math.abs(did("fallback").standIns - 100)).toBeLessThanOrEqual(1);
  // The first run rules the others out.
  expect(after.retry).toHaveLength(1);
  for (const kind of ["timeout", "retry", "replicas", "queue"] as const)
    expect(did(kind), kind).toMatchObject({ share: 0, recovery: 0, standIns: 0 });
  expect(did("breaker")).toMatchObject({ share: 0, standIns: 0 });
});

it("shows a change that makes it worse: a limit on retries that would have outlasted the outage", () => {
  const retry = { maxAttempts: 6, backoffMs: 4000, strategy: "fixed", jitter: 0, retryOn: ["transient"] };
  const d = shop({ retry });
  // Forty a second ask again every four seconds until it's back. The limit lets through ten a second and a few more.
  d.nodes[0].props = { ratePerSec: 40 };
  d.nodes[1].props = { latencyMs: 10, concurrency: 2000 };
  const { before, did } = play(d, { done: ["timeout", "breaker", "fallback", "replicas", "queue"] });
  expect(before[0].share).toBeLessThan(10);
  expect(did("retry").share).toBe(1);
});

it("stops when its time is up, with every change so far complete", () => {
  let now = 0;
  const { after, end } = play(shop(), { wallMs: 400, now: () => now++ });
  expect(end).toBe("time");
  for (const runs of Object.values(after).slice(0, -1)) expect([1, HELP_RUNS]).toContain(runs.length);
});

it("goes on with what wasn't tried, and says when nothing reaches the component", () => {
  const rest = play(shop(), { done: ["timeout", "retry", "breaker", "replicas", "queue"] });
  expect(Object.keys(rest.after)).toEqual(["fallback"]);
  const idle = shop();
  idle.nodes.push(node("spare", "service.node", fast));
  idle.nodes.push(node("batch", "service.node", fast));
  idle.edges.push(edge("batch", "spare"));
  expect(play(idle, { node: "spare" }).end).toBe("traffic");
});

const only = (kind: HelpKind) => HELP_KINDS.filter((k) => k !== kind);

/** Only the outage as the diagram is, in the first two runs: none of the changes is played. */
function before(d: DiagramFile, { runs = [0, 1], ...opts }: Partial<HelpOptions> = {}) {
  return runs.map((run): OutageMeasure => {
    for (const step of playHelp(d, { node: "db", wallMs: Infinity, ...opts, runs: [run] }))
      if (step.kind === "before") return step.outcome;
    throw new Error("nothing was played");
  });
}
/** The stampede example, whose outages depend on luck, as a saved simulation with this seed. */
const lucky = (seed?: number) => {
  const d = structuredClone(stampede) as unknown as DiagramFile;
  const { seed: _seed, ...sim } = d.simulations![0];
  d.simulations = [seed === undefined ? sim : { ...sim, seed }];
  return { d, simulation: sim.id };
};
const ranked = (d: DiagramFile, simulation?: string) =>
  sweep(d, { simulation, only: { kind: "component", id: "db" } }).by("db");

it("the first run is the ranking's own, and the second has other luck", { timeout: 30_000 }, () => {
  const d = stampede as unknown as DiagramFile;
  const row = ranked(d);
  const [first, second] = before(d);
  expect([wholeShare(first.share!), first.recoveredMs]).toEqual([row.missing, row.recoveredMs]);
  // Only other luck can tell the two apart: the traffic and the diagram are the same.
  expect(Math.abs(first.share! - second.share!)).toBeGreaterThan(5);
});

it("the second run has other luck for any seed a file can hold", { timeout: 30_000 }, () => {
  // The engine takes 32 bits of a seed, and this one plus 1 is itself.
  const { d, simulation } = lucky(2 ** 53);
  const [first, second] = before(d, { simulation });
  expect(first.share).not.toBe(second.share);
  expect(wholeShare(first.share!)).toBe(ranked(d, simulation).missing);
});

it("plays a saved simulation without a seed as the ranking does", { timeout: 30_000 }, () => {
  const first = ({ d, simulation }: ReturnType<typeof lucky>) =>
    wholeShare(before(d, { simulation, runs: [0] })[0].share!);
  const { d, simulation } = lucky();
  const row = ranked(d, simulation);
  expect(first(lucky())).toBe(row.missing);
  expect(first(lucky(7))).not.toBe(row.missing);
});

it("claims no improvement when the share can't be measured any more", { timeout: 30_000 }, () => {
  const d = shop();
  d.edges.push(edge("stock", "shop", "sync", { share: 0.1 }));
  const { before, after, did } = play(d, { done: only("fallback") });
  expect(before[0].share).toBe(100);
  expect(after.fallback![0].share).toBeNull();
  expect(did("fallback").share).toBeNull();
});

it("counts the stand-ins of a caller that answers from another fallback already", { timeout: 30_000 }, () => {
  const d = shop();
  d.nodes.push(node("reviews", "service.node", { ...fast, failureRate: 1 }));
  d.edges.push(edge("shop", "reviews", "sync", { caller: { fallback: {} } }));
  const { after, did } = play(d, { done: only("fallback") });
  expect(after.fallback!.map((o) => o.share)).toEqual(Array(HELP_RUNS).fill(0));
  const { standIns, standInsBefore } = did("fallback");
  // Reviews, which the shop asks for next, always need one: 200 times with the stock service up, and now all 300 times.
  expect(Math.abs(standInsBefore - 200)).toBeLessThanOrEqual(2);
  expect(Math.abs(standIns - 400)).toBeLessThanOrEqual(2);
});

it("names an expectation that is met with a change though the normal run misses it too", { timeout: 30_000 }, () => {
  const d = shop(undefined, { ...fast, failureRate: 0.2 });
  d.simulations = [
    {
      id: "s",
      title: "S",
      seed: 7,
      durationMs: 30_000,
      traffic: [{ id: "t", node: "shoppers", shape: { kind: "constant", ratePerSec: 10, durationMs: 30_000 } }],
      expectations: [
        { id: "served", label: "Orders", metric: { node: "shop", field: "processed" }, op: ">=", value: 290 },
      ],
    },
  ];
  const { before, did } = play(d, { simulation: "s", done: only("fallback") });
  expect(before[0].expectations).toEqual([{ id: "served", label: "Orders", met: false }]);
  expect(did("fallback").met).toEqual([{ id: "served", label: "Orders" }]);
  // The ranking is about what the outage breaks, so there it isn't one.
  expect(sweep(d, { simulation: "s" }).by("stock").failed).toEqual([]);
});

const endpoint = (method: string) => ({
  ...fast,
  api: {},
  endpoints: [{ id: "buy", method, path: "/orders" }],
});
const calling = (method: string, route?: string) => {
  const d = shop(undefined, endpoint(method));
  d.edges[1].props = { endpointId: "buy", ...(route && { requestRouteId: "r" }) };
  if (route) d.planning!.requestRoutes = [{ id: "r", address: { method: route, path: "/orders" } }] as never;
  return d;
};
it("takes the method from the endpoint that is called, with or without a request route", () => {
  expect(skipped(calling("POST")).retry).toBe("unsafe");
  expect(skipped(calling("POST", "GET")).retry).toBe("unsafe");
  const safe = choose(calling("GET")).changes.find((c) => c.kind === "retry")!;
  expect(safe).not.toHaveProperty("repeats");
  expect(safe.edits[0].props.caller).toMatchObject({ retry: { retryOn: ["throttled", "transient", "timeout"] } });
  // The simulation's own list of endpoints decides what the id means in its run.
  const sim = { ...SIM, setup: { props: { stock: { endpoints: endpoint("POST").endpoints } } } } as Simulation;
  expect(choose(calling("GET"), sim).skipped).toContainEqual({ kind: "retry", why: "unsafe" });
});

it("retries nothing that is a POST at any time: in the diagram, in the setup, or later in the run", () => {
  const list = (method: string) => ({ endpoints: endpoint(method).endpoints });
  const setup = (method: string) => ({ ...SIM, setup: { props: { stock: list(method) } } }) as Simulation;
  const later = (method: string, atMs: number) =>
    ({ ...SIM, timeline: [{ atMs, action: { do: "props", node: "stock", props: list(method) } }] }) as Simulation;
  const unsafe = { kind: "retry", why: "unsafe" };
  expect(choose(calling("GET"), later("POST", 0)).skipped).toContainEqual(unsafe);
  expect(choose(calling("GET"), later("POST", 20_000)).skipped).toContainEqual(unsafe);
  // Try it changes the diagram, where it still is a POST.
  expect(choose(calling("POST"), setup("GET")).skipped).toContainEqual(unsafe);
  expect(choose(calling("POST"), later("GET", 0)).skipped).toContainEqual(unsafe);
  expect(kinds(calling("GET"), later("PUT", 0))).toContain("retry");
  // By a POST route, whatever the endpoint is called with.
  expect(skipped(calling("GET", "POST")).retry).toBe("unsafe");
});

it("has nothing to set on what a store that is no cache passes on: it waits for no answer", () => {
  const cache = { rules: [], default: { ttlMs: 1000 } };
  const d = (props?: Record<string, unknown>) => {
    const d = shop();
    d.nodes.push(node("memory", "redis.cache", props));
    d.edges.push(edge("shop", "memory"), edge("memory", "stock"));
    return d;
  };
  const edited = (d: DiagramFile, sim?: Simulation) =>
    choose(d, sim)
      .changes.find((c) => c.kind === "breaker")!
      .edits.map((e) => e.id);
  expect(edited(d())).toEqual(["shop-stock"]);
  expect(edited(d({ cache }))).toEqual(["shop-stock", "memory-stock"]);
  // As this simulation has it.
  expect(edited(d(), { ...SIM, setup: { props: { memory: { cache } } } } as Simulation)).toHaveLength(2);
  expect(edited(d({ cache }), { ...SIM, setup: { props: { memory: { cache: null } } } } as never)).toHaveLength(1);
});

it("adds as many replicas as it takes for one more to run, within what a file can hold", () => {
  const replicas = (own: number, capacity?: number, over: Record<string, unknown> = {}) => {
    const sim = { ...SIM, ...(capacity !== undefined && { multipliers: { capacity } }) };
    const choice = choose(shop(undefined, { ...fast, replicas: own, ...over }), sim);
    return choice.changes.find((c) => c.kind === "replicas") ?? choice.skipped.find((c) => c.kind === "replicas");
  };
  const edits = (n: number) => [{ id: "stock", props: { replicas: n } }];
  expect(replicas(1)).toEqual({ kind: "replicas", edits: edits(2), value: 2 });
  // At half the capacity one of two runs, so it takes three for a second one.
  expect(replicas(1, 0.5)).toEqual({ kind: "replicas", edits: edits(3), value: 2, setTo: 3 });
  expect(replicas(2, 2)).toEqual({ kind: "replicas", edits: edits(3), value: 6, setTo: 3 });
  for (let m = 0.1; m < 3; m += 0.1) expect(replicas(3, m), String(m)).toHaveProperty("value");
  // 15 × 0.7 comes out as 10.5, and 10.5 / 0.7 as a little over 15.
  expect(replicas(14, 0.7)).toEqual({ kind: "replicas", edits: edits(15), value: 11, setTo: 15 });
  const runs = (n: number, m: number) => Math.max(1, Math.round(n * m));
  for (const m of [0.1, 0.3, 0.55, 0.7, 1.1, 2.3])
    for (let n = 1; n < 40; n += 3) {
      let least = n + 1;
      while (runs(least, m) <= runs(n, m)) least++;
      expect(replicas(n, m), `${n} × ${m}`).toMatchObject({ edits: edits(least), value: runs(least, m) });
    }
  expect(replicas(9_999)).toMatchObject({ value: 10_000 });
  expect(replicas(10_000)).toEqual({ kind: "replicas", why: "most" });
  expect(replicas(1, 0)).toEqual({ kind: "replicas", why: "most" });
});

it("keeps the order a person chose for a queue", () => {
  const order = (queue?: Record<string, unknown>) =>
    choose(shop(undefined, { ...fast, ...(queue && { queue }) })).changes.find((c) => c.kind === "queue")!.edits[0]
      .props.queue;
  expect(order({ order: "fifo" })).toMatchObject({ order: "fifo", limit: expect.any(Number) });
  expect(order()).toMatchObject({ order: "lifo" });
});

it("changes every call, however many, and leaves out only what it says", () => {
  const d = shop();
  for (let i = 0; i < 100; i++) {
    d.nodes.push(node(`c${i}`, "service.node", fast));
    d.edges.push(edge(`c${i}`, "stock"));
  }
  const all = choose(d).changes.find((c) => c.kind === "breaker")!;
  expect(all.edits).toHaveLength(101);
  expect(all).not.toHaveProperty("left");
});

it("retries the simulation sets itself don't keep the other calls from getting some", () => {
  const retry = { maxAttempts: 5, backoffMs: 50, retryOn: ["transient"] };
  const d = shop({ retry });
  d.nodes.push(node("admin", "service.node", fast));
  d.edges.push(edge("admin", "stock"));
  const of = (sim?: Simulation) => choose(d, sim).changes.find((c) => c.kind === "retry");
  expect(of()).toMatchObject({
    limitOnly: true,
    edits: [{ id: "shop-stock" }],
    left: [{ why: "bare", edges: ["admin-stock"] }],
  });
  const sim = { ...SIM, setup: { edges: { "shop-stock": { caller: { retry: null } } } } } as unknown as Simulation;
  expect(of(sim)).toMatchObject({
    repeats: true,
    edits: [{ id: "admin-stock" }],
    left: [{ why: "simulation", edges: ["shop-stock"] }],
  });
  expect(of(sim)).not.toHaveProperty("limitOnly");
});

it("limits a queue by the timeout this simulation plays", () => {
  const deadline = (deadlineMs: number) =>
    ({ ...SIM, setup: { edges: { "shop-stock": { caller: { deadlineMs } } } } }) as unknown as Simulation;
  const wait = (sim: Simulation) =>
    choose(shop({ deadlineMs: 5000 }), sim).changes.find((c) => c.kind === "queue")!.value!;
  expect(wait(deadline(100))).toBeLessThan(100);
  expect(wait(SIM)).toBeGreaterThan(1000);
});
