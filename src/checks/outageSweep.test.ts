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
import cacheStampede from "../examples/cache-stampede.json";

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
const edge = (
  from: string,
  to: string,
  kind: "sync" | "async" = "sync",
  props?: DiagramEdge["props"],
): DiagramEdge => ({
  id: `${from}-${to}`,
  from,
  to,
  kind,
  ...(props ? { props } : {}),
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
  refused: 0,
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
    // With no share to give, messages lost decide among those too.
    expect(
      order(
        outcome("a", { missing: 4, lost: 1 }),
        outcome("b", { missing: null, lost: 2 }),
        outcome("c", { missing: 5 }),
      ),
    ).toEqual(["c", "b", "a"]);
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

const file = (nodes: DiagramNode[], edges: DiagramEdge[], over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "D",
  nodes,
  edges,
  ...over,
});
const client = (id: string, ratePerSec: number) => node(id, "client.browser", { ratePerSec });
const service = (id: string, props: Record<string, unknown> = {}) => node(id, "service.node", { ...fast, ...props });

describe("each component against its own normal run", () => {
  it("sees a small path's total loss beside a large path that fails half its requests", () => {
    const d = file(
      [
        client("bots", 60),
        service("flaky", { failureRate: 0.5 }),
        client("checkout", 5),
        service("payApi"),
        node("stripe", "generic.external-api", fast),
      ],
      [edge("bots", "flaky"), edge("checkout", "payApi"), edge("payApi", "stripe")],
    );
    const s = sweep(d);
    for (const id of ["payApi", "stripe"]) {
      expect(harmful(s.by(id))).toBe(true);
      expect(Math.abs(s.by(id).lost - 51)).toBeLessThanOrEqual(1);
      // 50 of the 350 or so that arrive in 10 s.
      expect(s.by(id).missing).toBeGreaterThan(10);
      expect(s.by(id).missing).toBeLessThan(18);
    }
    expect(s.by("payApi").callers).toEqual(["checkout"]);
  });

  it("never lets what one path gains hide what another loses", () => {
    // Two services share an API that takes 10 of their 20 calls a second: with one down, the other gets all of them.
    const d = file(
      [
        client("shop", 10),
        service("orders"),
        client("partners", 10),
        service("sync"),
        node("api", "generic.external-api", {
          ...fast,
          api: {
            quotas: [{ id: "q", unit: "requests", amount: 10, windowMs: 1000, algorithm: "token-bucket", burst: 1 }],
          },
        }),
      ],
      [edge("shop", "orders"), edge("orders", "api"), edge("partners", "sync"), edge("sync", "api")],
      { planning: { revision: "p3-w1" } as DiagramFile["planning"] },
    );
    const s = sweep(d);
    // The shop gets most of the answers: about 80 fewer in the outage, while the partners get about 70 more.
    expect(s.by("orders").missing).toBeGreaterThan(60);
    expect(s.by("api").missing).toBeGreaterThan(80);
  });

  it("counts what others lose when a queue catching up floods what they share", () => {
    const d = file(
      [
        client("shop", 20),
        node("jobs", "azure.service-bus.queue"),
        service("worker", { concurrency: 100 }),
        client("partners", 10),
        service("sync"),
        service("api", { latencyMs: 100, concurrency: 4, replicas: 1, jitter: 0 }),
      ],
      [
        edge("shop", "jobs", "async"),
        edge("jobs", "worker", "async"),
        edge("worker", "api"),
        edge("partners", "sync"),
        edge("sync", "api", "sync", { caller: { deadlineMs: 500 } }),
      ],
      { planning: { revision: "p3-w1" } as DiagramFile["planning"] },
    );
    const worker = sweep(d).by("worker");
    expect(worker.lost).toBeGreaterThan(100);
    expect(worker.missing).toBeGreaterThan(40);
  });

  it("isn't moved by luck on a path the outage can't reach, whatever the seed", () => {
    const d = (seed: number) =>
      file(
        [client("bots", 5), service("flaky", { failureRate: 0.5 }), client("web", 0.2), service("side")],
        [edge("bots", "flaky"), edge("web", "side")],
        {
          simulations: [
            {
              id: "s",
              title: "S",
              seed,
              traffic: [
                { id: "a", node: "bots", shape: { kind: "constant", ratePerSec: 5, durationMs: 60_000 } },
                { id: "b", node: "web", shape: { kind: "constant", ratePerSec: 0.2, durationMs: 60_000 } },
              ],
              durationMs: 30_000,
            },
          ],
        },
      );
    for (let seed = 1; seed <= 10; seed++) {
      const side = sweep(d(seed), { simulation: "s" }).by("side");
      expect(side.lost).toBe(2);
      // Two of the 25 or so that arrive in 10 s.
      expect(side.missing).toBeGreaterThanOrEqual(5);
      expect(side.missing).toBeLessThanOrEqual(10);
    }
  });

  it("isn't fooled by luck on its own path either: a component that is ridden out is never blamed", () => {
    for (let seed = 1; seed <= 8; seed++) {
      const d = shop();
      d.nodes[2].props = { failureRate: 0.2 };
      d.nodes[3].props = { maxDeliveryCount: 5 };
      d.nodes[4].props = { latencyMs: 100, concurrency: 10, failureRate: 0.3 };
      d.simulations = [
        {
          id: "s",
          title: "S",
          seed,
          traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 20, durationMs: 30_000 } }],
        },
      ];
      const { missing, recoveredMs, ...worker } = sweep(d, { simulation: "s" }).by("worker");
      expect(worker).toMatchObject({ lost: 0, deadLettered: 0, waiting: 0, refused: 0, callers: [] });
      // 200 wait when it comes back, and it works off 50 a second more than arrive.
      expect(recoveredMs).toBeGreaterThanOrEqual(3000);
      expect(recoveredMs).toBeLessThanOrEqual(5000);
      expect(missing).toBeLessThan(5);
    }
  });

  it("never puts what was lost because a component was down to luck", () => {
    // One a second, half of them failing anyway: the outage loses about five more.
    const d = file([client("web", 1), service("flaky", { failureRate: 0.5 })], [edge("web", "flaky")]);
    const flaky = sweep(d).by("flaky");
    expect(flaky.lost).toBeGreaterThanOrEqual(3);
    expect(flaky.lost).toBeLessThanOrEqual(8);
    expect(harmful(flaky)).toBe(true);
  });

  it("nor by a random split of messages that all get through later", () => {
    for (let seed = 1; seed <= 8; seed++) {
      const d = file(
        [
          client("web", 10),
          node("events", "azure.service-bus.queue"),
          service("router"),
          service("push"),
          service("sms"),
        ],
        [
          edge("web", "events", "async"),
          edge("events", "router", "async"),
          edge("router", "push", "async", { share: 0.6 }),
          edge("router", "sms", "async", { share: 0.3 }),
        ],
        {
          simulations: [
            {
              id: "s",
              title: "S",
              seed,
              durationMs: 30_000,
              traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 10, durationMs: 60_000 } }],
            },
          ],
        },
      );
      const s = sweep(d, { simulation: "s" });
      expect(harmful(s.by("router"))).toBe(false);
      expect(s.by("events").missing).toBeGreaterThan(80);
    }
  });

  it("sees a queue that never clears beside a path a hundred times as busy", () => {
    const d = file(
      [
        client("web", 200),
        service("fastApi", { concurrency: 100 }),
        node("fastDb", "postgres", { concurrency: 100, latencyMs: 5 }),
        client("orders", 2),
        node("q", "azure.service-bus.queue"),
        service("slowWorker", { latencyMs: 480, concurrency: 1, jitter: 0 }),
      ],
      [
        edge("web", "fastApi"),
        edge("fastApi", "fastDb"),
        edge("orders", "q", "async"),
        edge("q", "slowWorker", "async"),
      ],
    );
    const slow = sweep(d).by("slowWorker");
    expect(slow.waiting).toBeGreaterThan(10);
    expect(slow.waiting).toBeLessThanOrEqual(20);
    expect(slow.recoveredMs).toBeNull();
    expect(harmful(slow)).toBe(true);
  });

  it("sees a queue grow that was already growing", () => {
    // 6 a second arrive, 3 can be done: it's 90 behind by the end anyway, and 30 more with the reader down for 10 s.
    const d = file(
      [
        client("web", 6),
        node("log", "kafka.topic", { partitions: 1 }),
        service("reader", { latencyMs: 333, concurrency: 1 }),
      ],
      [edge("web", "log", "async"), edge("log", "reader", "async")],
    );
    const reader = sweep(d).by("reader");
    expect(Math.abs(reader.waiting - 30)).toBeLessThan(5);
    expect(reader.recoveredMs).toBeNull();
  });

  it("names only callers that had something to send", () => {
    const d = shop();
    d.nodes.push(service("idle"));
    d.edges.push(edge("idle", "api"));
    const s = sweep(d);
    expect(s.plan.idle).toEqual(["idle"]);
    expect(s.by("api").callers).toEqual(["web"]);
  });

  it("counts what a rate limit turns away once a queue catches up", () => {
    const d = file(
      [
        client("web", 5),
        node("jobs", "azure.service-bus.queue"),
        service("worker"),
        node("mail", "generic.external-api", {
          ...fast,
          api: {
            quotas: [{ id: "q", unit: "requests", amount: 8, windowMs: 1000, algorithm: "token-bucket", burst: 8 }],
          },
        }),
      ],
      [edge("web", "jobs", "async"), edge("jobs", "worker", "async"), edge("worker", "mail")],
      { planning: { revision: "p3" } as DiagramFile["planning"] },
    );
    const worker = sweep(d).by("worker");
    expect(worker).toMatchObject({ lost: 0, waiting: 0 });
    expect(worker.refused).toBeGreaterThan(10);
    expect(worker.missing).toBeGreaterThan(20);
    expect(harmful(worker)).toBe(true);
  });
});

describe("what counts as arrived", () => {
  const shares = (d: DiagramFile) => Object.fromEntries(sweep(d).outcomes.map((o) => [o.node, o.missing]));

  it("not a dead letter, whatever reads the dead-letter queue", () => {
    const d = file(
      [
        client("web", 20),
        node("q", "azure.service-bus.queue", { maxDeliveryCount: 2 }),
        service("worker"),
        node("db", "postgres"),
        node("dlq", "azure.service-bus.queue"),
        service("mender"),
      ],
      [
        edge("web", "q", "async"),
        edge("q", "worker", "async"),
        edge("worker", "db"),
        edge("q", "dlq", "async", { dlq: true }),
        edge("dlq", "mender", "async"),
      ],
      // Callers wait: a call that fails goes back to the queue, and then to its dead letters.
      { planning: { revision: "p3-w1" } as DiagramFile["planning"] },
    );
    const db = sweep(d).by("db");
    expect(db.missing).toBeGreaterThanOrEqual(95);
    expect(db.deadLettered).toBeGreaterThan(150);
  });

  it("not a message a component puts in the dead-letter queue itself", () => {
    const d = file(
      [
        client("web", 20),
        node("q", "azure.service-bus.queue"),
        service("worker"),
        node("db", "postgres"),
        node("dlq", "azure.service-bus.queue"),
        service("mender"),
      ],
      [
        edge("web", "q", "async"),
        edge("q", "worker", "async"),
        edge("worker", "db"),
        edge("q", "dlq", "async", { dlq: true }),
        edge("worker", "dlq", "async", { share: 0.5 }),
        edge("dlq", "mender", "async"),
      ],
    );
    const s = sweep(d);
    expect(s.by("db").missing).toBe(100);
    expect(s.by("dlq")).toMatchObject({ missing: null });
    expect(s.by("dlq").lost).toBeGreaterThan(50);
    expect(s.by("mender").missing).toBeNull();
  });

  it("not a copy on a topic nobody reads, unless that is all there is", () => {
    const nodes = [client("web", 20), service("api"), node("topic", "kafka.topic")];
    const edges = [edge("web", "api"), edge("api", "topic", "async")];
    expect(shares(file([...nodes, node("db", "postgres")], [...edges, edge("api", "db")]))).toEqual({
      api: 100,
      db: 100,
      topic: null,
    });
    expect(shares(file(nodes, edges))).toEqual({ api: 100, topic: 100 });
  });

  it("at a store, whatever watches it or follows its changes", () => {
    const nodes = [client("web", 20), service("api"), node("db", "postgres")];
    const edges = [edge("web", "api"), edge("api", "db")];
    const watched = file(
      [...nodes, node("grafana", "grafana")],
      [...edges, { ...edge("db", "grafana", "async"), relation: "flow" }],
    );
    expect(shares(watched)).toEqual({ api: 100, db: 100 });
    // The search index misses its copy; the order itself is kept.
    const indexed = file([...nodes, service("indexer")], [...edges, edge("db", "indexer", "async")]);
    expect(shares(indexed)).toEqual({ api: 100, db: 100, indexer: 50 });
  });

  it("each time round a loop nothing leaves", () => {
    const d = (kind: "sync" | "async") =>
      file(
        [client("web", 20), service("svcA"), service("svcB"), service("side")],
        [
          edge("web", "svcA", kind),
          edge("svcA", "svcB", kind),
          edge("svcB", "svcA", kind),
          edge("svcA", "side", kind, { share: 0.05 }),
        ],
      );
    for (const kind of ["sync", "async"] as const) {
      const s = shares(d(kind));
      expect(s.svcA).toBeGreaterThan(90);
      expect(s.svcB).toBeGreaterThan(90);
      expect(s.side).toBeLessThan(5);
    }
  });

  it("where a loop lets it go", () => {
    const d = file(
      [client("web", 20), service("a"), service("b"), service("side")],
      [
        edge("web", "a", "async"),
        edge("a", "b", "async"),
        edge("b", "a", "async", { share: 0.3 }),
        edge("a", "side", "async", { share: 0.05 }),
      ],
    );
    const s = sweep(d);
    expect(ranked(d, s.outcomes)).toEqual(["a", "b", "side"]);
    expect(s.by("b").missing).toBeGreaterThan(85);
    expect(s.by("side").missing).toBeLessThan(15);
  });

  it("answered from a cache: the origin's outage costs the misses, the cache's every request", () => {
    // The public example with less traffic, so nothing is overrun, and a launch page (four in five requests) that stays.
    const d = structuredClone(cacheStampede as unknown as DiagramFile);
    d.nodes = d.nodes.map((n) => (n.id === "shoppers" ? { ...n, props: { ...n.props, ratePerSec: 40 } } : n));
    (d.nodes[1].props!.cache as { rules: { policy: { ttlMs: number } }[] }).rules[0].policy.ttlMs = 86_400_000;
    d.simulations = undefined;
    const s = sweep(d);
    expect(s.by("cdn").missing).toBeGreaterThan(95);
    for (const id of ["origin", "db"]) {
      expect(s.by(id).missing).toBeGreaterThan(5);
      expect(s.by(id).missing).toBeLessThanOrEqual(21);
    }
  });

  it("at whatever stands in for a component that is down", () => {
    const d = file(
      [
        client("web", 20),
        node("lb", "haproxy", { healthChecks: true }),
        service("a"),
        service("b"),
        node("jobs", "azure.service-bus.queue"),
        service("x"),
        service("y"),
      ],
      [
        edge("web", "lb"),
        edge("lb", "a"),
        edge("lb", "b"),
        edge("web", "jobs", "async"),
        edge("jobs", "x", "async"),
        edge("jobs", "y", "async"),
      ],
    );
    const s = sweep(d);
    for (const id of ["a", "b", "x", "y"]) expect(s.by(id).missing).toBeLessThan(5);
    expect(s.by("lb").missing).toBe(50);
    expect(s.by("jobs").missing).toBe(50);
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
    expect(sweep(shop(), { now: () => clock++, wallMs: 5 })).toMatchObject({ end: "time", outcomes: [] });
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
    // All at once: down before it arrives, not after it has gone by.
    expect(at(burst(10, 0, 0))).toBe(0);
    expect(at(burst(10, 1800, 0))).toBe(1500);
    // Down from 35 s to 45 s at the latest, so 15 s of recovery still fit in the minute.
    expect(at(burst(10, 44_000, 0))).toBe(35_000);
    expect(at(burst(10, 45_000, 0))).toBeUndefined();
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

  it("takes a component down for a burst that is sent all at once", () => {
    for (const atMs of [0, 40_000]) {
      const d = shop({ simulations: [steady({ traffic: [burst(50, atMs, 0)] })] });
      const s = sweep(d, { simulation: "s" });
      expect(s.plan.startMs + 10_000).toBeGreaterThan(atMs);
      expect(s.plan.simulation.durationMs).toBeLessThanOrEqual(SWEEP_LIMITS.simulatedMs);
      expect(s.by("api")).toMatchObject({ missing: 100, lost: 50, callers: ["web"] });
    }
  });

  it("isn't made longer by a note or an outage it leaves out", () => {
    const expectations: Simulation["expectations"] = [
      { id: "a", label: "Nothing lost", metric: { node: "db", field: "dropped" }, op: "==", value: 0 },
    ];
    const timeline: Simulation["timeline"] = [
      { atMs: 55_000, action: { do: "note", text: "Over" } },
      { atMs: 70_000, action: { do: "fault", fault: { kind: "node", node: "db", down: true } } },
    ];
    const d = shop({ simulations: [steady({ timeline, expectations })] });
    const s = sweep(d, { simulation: "s" });
    expect(s.plan).toMatchObject({ cut: false, simulation: { durationMs: 30_000 } });
    expect(s.by("db").failed).toEqual(["Nothing lost"]);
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
