import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import { harmful, outageOrder, outageSimulation, shownShare, SWEEP_LIMITS, type OutageOutcome } from "./outagePlan";
import { outageStart } from "./outageSweep";
import cacheStampede from "../examples/cache-stampede.json";
import optionalReviews from "../examples/optional-reviews.json";
import sharedApiQuotas from "../examples/shared-api-quotas.json";
import { accounts, edge, fast, node, planOf, seeded, SEEDS, sweep } from "../test/outages";

// What breaks first: each component down in turn, measured against the same run with nothing down. No millisecond
// budgets: the clock is injected.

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
  fallback: [],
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
        outcome("d", { ...same, recoveredMs: "unknown" }),
      ),
    ).toEqual(["c", "d", "b", "a"]);
    expect(order(outcome("b", same), outcome("c", same), outcome("a", same))).toEqual(["a", "b", "c"]);
    const never = { ...same, recoveredMs: null };
    expect(order(outcome("b", never), outcome("a", never))).toEqual(["a", "b"]);
  });
  it("ranks no share, and none missing, by messages lost", () => {
    expect(shownShare(outcome("a", { missing: null }))).toBe(0);
    expect(
      order(outcome("a", { lost: 1 }), outcome("b", { missing: null, lost: 2 }), outcome("c", { missing: 1 })),
    ).toEqual(["c", "b", "a"]);
    // Both say "under 1%".
    expect(order(outcome("a", { missing: 0.8, lost: 1 }), outcome("b", { missing: 0.2, lost: 2 }))).toEqual(["b", "a"]);
  });
  it("never calls a component harmless while it isn't back to normal", () => {
    expect(harmful(outcome("a"))).toBe(false);
    expect(harmful(outcome("a", { recoveredMs: 14_500 }))).toBe(false);
    expect(harmful(outcome("a", { recoveredMs: null }))).toBe(true);
    // The others are said to have caught up by the end.
    expect(harmful(outcome("a", { recoveredMs: "unknown" }))).toBe(true);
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

  it("tells what no message can reach from what too few reach to show", () => {
    const d = shop();
    // Two a minute, at 100 real messages to a sampled one.
    d.nodes.push(client("rare", 0.03), service("import"), service("spare"), service("after"));
    d.edges.push(edge("rare", "import"), edge("import", "after"));
    d.nodes[0].props = { ratePerSec: 2000 };
    const { plan } = sweep(d, { part: 0, of: 99 });
    expect(plan.rare).toEqual(["import", "after"]);
    expect(plan.idle).toEqual(["spare"]);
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

  it("blames an outage for the work it interrupts, and for nothing the worker fails anyway", () => {
    // One delivery each, half of which fail anyway: the ones in hand when the worker goes down are lost with it.
    for (let seed = 1; seed <= 6; seed++) {
      const d = shop();
      d.nodes[3].props = { maxDeliveryCount: 1 };
      d.nodes[4].props = { latencyMs: 100, concurrency: 10, failureRate: 0.5 };
      const s = sweep(seeded(d, seed), { simulation: "s" });
      expect(s.plan.baselineLoses).toBe(true);
      expect(s.by("worker").lost).toBeGreaterThan(0);
      expect(s.by("worker").lost).toBeLessThanOrEqual(10);
    }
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
    expect(worker.missing).toBeGreaterThan(30);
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
      expect(worker).toMatchObject({ deadLettered: 0, waiting: 0, refused: 0 });
      // An interrupted delivery is one of a message's five.
      expect(worker.lost).toBeLessThanOrEqual(2);
      // 200 wait when it comes back, and it works off 50 a second more than arrive.
      expect(recoveredMs).toBeGreaterThanOrEqual(3000);
      expect(recoveredMs).toBeLessThanOrEqual(7000);
      expect(missing).toBeLessThan(2);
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

  it("counts what all of them lose over what they normally do, and not what only moved", () => {
    const d = file(
      [client("web", 20), service("a"), service("flaky", { failureRate: 0.5 })],
      [edge("web", "a"), edge("a", "flaky", "async")],
    );
    // 200 at the component that's down, less the 100 or so that normally fail after it.
    const { lost } = sweep(d).by("a");
    expect(lost).toBeGreaterThan(75);
    expect(lost).toBeLessThan(125);
  });

  it("doesn't name a caller for the trouble it always has", () => {
    const d = file(
      [
        client("web", 20),
        node("topic", "azure.service-bus.topic", { maxDeliveryCount: 3 }),
        service("reporter", { latencyMs: 50 }),
        service("flaky", { failureRate: 0.9 }),
      ],
      [
        edge("web", "topic", "async"),
        edge("topic", "reporter", "async", { group: "reports" }),
        edge("topic", "flaky", "async", { group: "flaky" }),
      ],
    );
    const s = sweep(d);
    expect(s.plan.baselineLoses).toBe(true);
    expect(s.by("reporter")).toMatchObject({ lost: 0, callers: [] });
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

describe("the same luck in both runs", () => {
  it("gives a small share of the traffic its share on every seed", () => {
    const d = file(
      [client("web", 20), service("api"), service("svcA"), service("svcB"), node("db", "postgres")],
      [
        edge("web", "api"),
        edge("api", "svcA", "async", { share: 0.7 }),
        edge("api", "svcB", "async", { share: 0.3 }),
        edge("svcA", "db"),
        edge("svcB", "db"),
      ],
    );
    for (const seed of SEEDS) {
      const { harm } = accounts(seeded(d, seed), "s");
      const missing = (id: string) => harm(id).missing!;
      // 14 and 6 of the 24 or so arrivals a second: a message can go both ways, or stay where it is.
      expect(Math.abs(missing("svcA") - 57)).toBeLessThanOrEqual(7);
      expect(Math.abs(missing("svcB") - 25)).toBeLessThanOrEqual(7);
    }
  }, 30_000);

  it("never lets luck on one route of a gateway hide what another route loses", () => {
    const routes = ["orders", "flaky"];
    const d = file(
      [
        node("web", "client.browser", {
          trafficMix: {
            mode: "rates",
            entries: [
              { routeId: "orders", ratePerSec: 5 },
              { routeId: "flaky", ratePerSec: 100 },
            ],
          },
        }),
        node("gw", "kong", {
          ...fast,
          routeTable: {
            rules: routes.map((r) => ({
              id: r,
              label: r,
              match: { path: { kind: "prefix", value: `/${r}` } },
              targets: [{ edgeId: `gw-${r}`, weight: 1 }],
            })),
          },
        }),
        service("orders"),
        service("flaky", { failureRate: 0.5 }),
        node("ordersDb", "postgres"),
        node("flakyDb", "postgres"),
      ],
      [
        edge("web", "gw"),
        edge("gw", "orders"),
        edge("gw", "flaky"),
        edge("orders", "ordersDb"),
        edge("flaky", "flakyDb"),
      ],
      {
        planning: {
          revision: "p3-a1",
          requestRoutes: routes.map((id) => ({ id, label: id, address: { method: "GET", path: `/${id}` } })),
        } as DiagramFile["planning"],
      },
    );
    const s = sweep(d);
    // 5 of the 55 or so that arrive a second.
    for (const id of ["orders", "ordersDb"]) {
      expect(Math.abs(s.by(id).lost - 50)).toBeLessThanOrEqual(2);
      expect(Math.abs(s.by(id).missing! - 9)).toBeLessThanOrEqual(2);
    }
  });

  it("counts nothing for messages an outage can't touch, on 20 seeds, with failures and shares all around", () => {
    // Nothing the bots' path does can reach the shop's, and the reporter only ever waits for its queue.
    const d = file(
      [
        client("bots", 30),
        node("lb", "haproxy", { healthChecks: true }),
        service("flaky", { failureRate: 0.5, jitter: 0.3 }),
        service("other", { failureRate: 0.2, jitter: 0.3 }),
        node("cache", "redis"),
        client("shop", 10),
        service("orders", { failureRate: 0.1, jitter: 0.3 }),
        node("ordersDb", "postgres"),
        node("reports", "azure.service-bus.queue"),
        service("reporter", { latencyMs: 50 }),
      ],
      [
        edge("bots", "lb"),
        edge("lb", "flaky"),
        edge("lb", "other"),
        edge("flaky", "cache", "sync", { share: 0.4 }),
        edge("other", "cache", "sync", { share: 0.7 }),
        edge("shop", "orders"),
        edge("orders", "ordersDb"),
        edge("orders", "reports", "async", { share: 0.5 }),
        edge("reports", "reporter", "async"),
      ],
    );
    for (const seed of SEEDS) {
      const { plan, play, normal, from, stories, harm } = accounts(seeded(d, seed), "s");
      expect(plan.baselineLoses).toBe(true);
      const lost = (of: typeof normal) => d.nodes.map(({ id }) => of.totals.get(id)!.lost);

      // Ridden out: not a message short, lost or waiting, whatever else fails.
      const reporter = play("reporter");
      expect(harm("reporter", reporter)).toEqual({ missing: 0, waiting: 0 });
      expect(lost(reporter)).toEqual(lost(normal));

      for (const [down, untouched] of [
        ["flaky", "shop"],
        ["orders", "bots"],
      ]) {
        const now = play(down);
        const theirs = from(untouched);
        expect(theirs.length).toBeGreaterThan(200);
        expect(stories(now, theirs)).toBe(stories(normal, theirs));
        const other = (id: string) => (down === "flaky" ? id.startsWith("orders") : ["flaky", "other"].includes(id));
        for (const { id } of d.nodes) if (other(id)) expect(now.totals.get(id)!.lost).toBe(normal.totals.get(id)!.lost);
      }
    }
  }, 30_000);

  it("sends each message its own way through a gateway, whoever else comes by", () => {
    const planning = {
      revision: "p3-a1",
      requestRoutes: [{ id: "all", label: "All", address: { method: "GET", path: "/" } }],
    } as DiagramFile["planning"];
    const targets = ["a", "b"].map((id) => ({ edgeId: `gw-${id}`, weight: 1 }));
    const rule = { id: "all", label: "All", match: { path: { kind: "prefix", value: "/" } }, targets };
    const routed = (id: string, ratePerSec: number) =>
      node(id, "client.browser", { trafficMix: { mode: "rates", entries: [{ routeId: "all", ratePerSec }] } });
    for (const [gw, sources] of [
      [node("gw", "haproxy", fast), [client("bots", 7), client("shop", 10)]],
      [node("gw", "kong", { ...fast, routeTable: { rules: [rule] } }), [routed("bots", 7), routed("shop", 10)]],
    ] as const) {
      const d = file(
        [...sources, service("front"), gw, service("a"), service("b")],
        [edge("bots", "front"), edge("front", "gw"), edge("shop", "gw"), edge("gw", "a"), edge("gw", "b")],
        { planning },
      );
      const { play, normal, from } = accounts(d);
      const now = play("front");
      const shop = from("shop");
      const ways = (of: typeof now) => shop.map((i) => of.arrived[i]?.map((e) => e.node).join());
      expect(ways(normal)).toEqual(expect.arrayContaining(["a", "b"]));
      expect(ways(now)).toEqual(ways(normal));
    }
  });

  it("gives callers of the same quota the same answer when neither is touched", () => {
    const s = sweep(structuredClone(sharedApiQuotas as unknown as DiagramFile));
    expect(s.by("assistant").missing).toBe(s.by("gateway").missing);
  });

  it("lets one message take another's place only where the normal run turns some away", () => {
    // Twice what the API takes, by two equal ways in: with one down, the other's messages get the answers.
    const d = file(
      [
        client("web", 20),
        node("lb", "haproxy", { healthChecks: true }),
        service("a"),
        service("b"),
        node("api", "generic.external-api", {
          ...fast,
          api: {
            quotas: [{ id: "q", unit: "requests", amount: 10, windowMs: 1000, algorithm: "token-bucket", burst: 1 }],
          },
        }),
      ],
      [edge("web", "lb"), edge("lb", "a"), edge("lb", "b"), edge("a", "api"), edge("b", "api")],
      { planning: { revision: "p3-w1" } as DiagramFile["planning"] },
    );
    const s = sweep(d);
    expect(s.by("a").missing).toBeLessThanOrEqual(5);
    expect(s.by("api").missing).toBeGreaterThan(90);
  });
});

describe("held up, back to normal and harmless are one question", () => {
  const worker = service("worker", { latencyMs: 58, concurrency: 1 });
  const slow = [client("web", 10), node("q", "azure.service-bus.queue"), worker];
  const way = [edge("web", "q", "async"), edge("q", "worker", "async")];

  it("says what is held up when a queue is still catching up at the end", () => {
    for (const d of [
      file(slow, way),
      file([...slow, client("other", 20), service("api")], [...way, edge("other", "api")]),
    ]) {
      const s = sweep(d);
      expect(s.by("worker")).toMatchObject({ lost: 0, recoveredMs: null });
      expect(s.by("worker").waiting).toBeGreaterThan(0);
      expect(harmful(s.by("worker"))).toBe(true);
    }
  });

  it("sees one copy of a message held up while another is always late", () => {
    const d = file(
      [
        client("web", 10),
        node("topic", "kafka.topic", { partitions: 1 }),
        service("slow", { latencyMs: 200, concurrency: 1 }),
        service("steady", { latencyMs: 85, concurrency: 1, jitter: 0 }),
      ],
      [
        edge("web", "topic", "async"),
        edge("topic", "slow", "async", { group: "slow" }),
        edge("topic", "steady", "async", { group: "steady" }),
      ],
    );
    const steady = sweep(d).by("steady");
    expect(steady.recoveredMs).toBeNull();
    expect(steady.waiting).toBeGreaterThan(20);
  });
});

describe("an outage a fallback answers for", () => {
  it("loses nothing, and says who answered instead", () => {
    const d = structuredClone(optionalReviews as unknown as DiagramFile);
    const without = sweep(d, { simulation: "timeout-breaker" });
    const answered = sweep(d, { simulation: "fallback" });
    expect(without.by("reviews")).toMatchObject({ missing: 100, fallback: [], callers: ["page"] });
    expect(without.by("reviews").lost).toBeGreaterThan(300);
    // 40 a second for 10 s, and a few more while the breaker is still open.
    const { fallback, ...reviews } = answered.by("reviews");
    expect(reviews).toMatchObject({ missing: 0, lost: 0, waiting: 0, callers: ["page"] });
    // Until the breaker closes, the page still does without.
    expect(reviews.recoveredMs).toBeGreaterThan(0);
    expect(harmful(answered.by("reviews"))).toBe(false);
    expect(fallback).toEqual([{ node: "page", requests: expect.any(Number) }]);
    expect(fallback[0].requests).toBeGreaterThanOrEqual(400);
    expect(fallback[0].requests).toBeLessThan(500);
    // What has no fallback still costs every page. All the same share, so by pages lost: the open breaker costs more of
    // them after the reviews are back, and a page that waited for the catalog is no second loss.
    expect(ranked(d, without.outcomes)).toEqual(["reviews", "page", "catalog"]);
    expect(ranked(d, answered.outcomes)).toEqual(["page", "catalog"]);
    for (const id of ["catalog", "page"]) expect(answered.by(id)).toMatchObject({ missing: 100, fallback: [] });
  });

  // An order is saved, its customer looked up, and the parcel booked later.
  const orders = (fallback?: { latencyMs: number }, kind: "sync" | "async" = "async") =>
    file(
      [
        client("web", 20),
        service("api"),
        node("ordersDb", "postgres"),
        service("customers"),
        node("customersDb", "postgres"),
        node("parcels", "azure.service-bus.queue"),
        service("courier"),
      ],
      [
        edge("web", "api", kind),
        edge("api", "ordersDb"),
        edge("api", "customers", "sync", { caller: { deadlineMs: 500, ...(fallback && { fallback }) } }),
        edge("customers", "customersDb"),
        edge("api", "parcels", "async"),
        edge("parcels", "courier", "async"),
      ],
      { planning: { revision: "p3-w2" } as DiagramFile["planning"] },
    );

  it("counts as arrived in the stores further down as well, when the job goes on", () => {
    const answered = sweep(orders({ latencyMs: 5 }));
    const without = sweep(orders());
    for (const id of ["customers", "customersDb"]) {
      expect(answered.by(id)).toMatchObject({ missing: 0, lost: 0, waiting: 0 });
      expect(answered.by(id).fallback.map((f) => f.node)).toEqual(["api"]);
      expect(without.by(id).missing).toBeGreaterThan(95);
      expect(without.by(id).fallback).toEqual([]);
    }
    // It answers for the call itself, not for one that failed further down.
    expect(answered.by("customers").callers).toEqual(["api"]);
    expect(answered.by("ordersDb").missing).toBeGreaterThan(95);
  });

  it("is seen once per message, where the request started", () => {
    const d = orders({ latencyMs: 5 }, "sync");
    const { plan, normal, play } = accounts(d);
    const now = play("customers");
    const at = (of: typeof now) => of.arrived.map((list) => list?.filter((e) => e.node === "web").length ?? 0);
    expect(Math.max(...at(normal), ...at(now))).toBe(1);
    const degraded = now.arrived.flatMap((list) => list?.filter((e) => e.degraded) ?? []);
    expect(degraded.length).toBeGreaterThanOrEqual(195);
    expect(degraded.filter((e) => e.node !== "web" || e.at < plan.startMs)).toEqual([]);
    expect(now.lost.flat()).toEqual([]);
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
    // Those of the last half second or so get through on their second try.
    expect(db.missing).toBeGreaterThanOrEqual(92);
    expect(db.missing).toBeLessThan(100);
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

  it("not at monitoring, nor at a job or topic that only feeds it", () => {
    const flow = [client("web", 20), service("api"), node("db", "postgres")];
    const edges = [edge("web", "api"), edge("api", "db")];
    const logs = [node("logs", "kafka.topic"), service("rollup"), node("grafana", "grafana")];
    const watched = [edge("api", "logs", "async"), edge("logs", "rollup", "async"), edge("rollup", "grafana", "async")];
    expect(shares(file([...flow, ...logs], [...edges, ...watched]))).toEqual({
      api: 100,
      db: 100,
      logs: null,
      rollup: null,
    });
    // The same behind a store: what's in the store arrived.
    expect(shares(file([...flow, ...logs], [...edges, edge("db", "logs", "async"), ...watched.slice(1)]))).toEqual({
      api: 100,
      db: 100,
      logs: null,
      rollup: null,
    });
    // All there is: the topic is one nobody reads.
    expect(
      shares(
        file(
          [
            client("web", 20),
            service("api"),
            node("topic", "kafka.topic"),
            // Too slow for all of it, which is nobody's loss.
            node("grafana", "grafana", { latencyMs: 2000, concurrency: 1 }),
          ],
          [edge("web", "api"), edge("api", "topic", "async"), edge("topic", "grafana", "async")],
        ),
      ),
    ).toEqual({ api: 100, topic: 100 });
    // A source of logs only, beside one of orders.
    const agent = [client("agent", 200), service("collector")];
    expect(
      shares(file([...flow, ...agent, logs[2]], [...edges, edge("agent", "collector"), edge("collector", "grafana")])),
    ).toEqual({ api: 100, db: 100, collector: null });
  });

  it("at a store that answers a job, also when the job passes work on", () => {
    const nodes = [client("web", 20), service("api"), node("db", "postgres"), node("jobs", "azure.service-bus.queue")];
    const rest = [edge("api", "jobs", "async"), edge("jobs", "worker", "async")];
    for (const revision of [undefined, "p3-w1"]) {
      const waits = revision ? { planning: { revision } as DiagramFile["planning"] } : {};
      const d = file([...nodes, service("worker")], [edge("web", "api", "async"), edge("api", "db"), ...rest], waits);
      expect(shares(d).jobs).toBe(50);
      // Behind a service of its own, too.
      const deeper = file(
        [...nodes, service("worker"), service("repo")],
        [edge("web", "api", "async"), edge("api", "repo"), edge("repo", "db"), ...rest],
        waits,
      );
      expect(shares(deeper).jobs).toBe(50);
    }
  });

  it("at a store, whatever watches it or follows its changes", () => {
    const nodes = [client("web", 20), service("api"), node("db", "postgres")];
    const edges = [edge("web", "api"), edge("api", "db")];
    const watched = file(
      [...nodes, node("grafana", "grafana")],
      [...edges, { ...edge("db", "grafana", "async"), relation: "flow" }],
    );
    expect(shares(watched)).toEqual({ api: 100, db: 100 });
    // A store is no part of what watches it, also beside another.
    const two = file(
      [...nodes, node("grafana", "grafana"), node("audit", "postgres")],
      [...edges, edge("api", "audit"), { ...edge("db", "grafana", "async"), relation: "flow" }],
    );
    expect(shares(two)).toEqual({ api: 100, db: 50, audit: 50 });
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
    for (const id of ["lb", "jobs"]) expect(Math.abs(s.by(id).missing! - 50)).toBeLessThanOrEqual(1);
  });
});

describe("messages that pile up with nothing down", () => {
  /** The shop's worker at a part of what it can handle: 1 is all of it. */
  const loaded = (load: number) => {
    const d = shop();
    d.nodes[4].props = { latencyMs: 500 * load, concurrency: 10, jitter: 0.3 };
    return d;
  };
  const pilesUp = (d: DiagramFile, simulation?: string) => planOf(d, simulation).baselinePilesUp;

  it("is said when they come in faster than they're handled until the end", () => {
    for (const seed of SEEDS.slice(0, 5)) {
      expect(planOf(seeded(loaded(1.2), seed), "s")).toMatchObject({ baselinePilesUp: true, baselineLoses: false });
      expect(pilesUp(seeded(loaded(0.95), seed), "s")).toBe(false);
    }
    expect(pilesUp(loaded(1.2))).toBe(true);
  });

  it("isn't said of a queue that only works off a burst, however much still waits at the end", () => {
    const d = loaded(1);
    d.simulations = [{ id: "s", title: "S", seed: 1, traffic: [burst(900)] }];
    const { baselinePilesUp, simulation } = planOf(d, "s");
    const run = createSimulationRun(d, simulation);
    run.step(simulation.durationMs!);
    expect(run.engine.measure({ node: "jobs", field: "backlog" })).toBeGreaterThan(200);
    expect(baselinePilesUp).toBe(false);
  });

  it("isn't said of what nothing waits for: a queue nobody reads, or a slow copy for monitoring", () => {
    const d = shop();
    d.nodes.push(
      node("unread", "azure.service-bus.queue"),
      node("copies", "azure.service-bus.queue"),
      node("shipper", "service.node", { latencyMs: 1000, concurrency: 1 }),
      node("logs", "grafana"),
    );
    d.edges.push(
      edge("api", "unread", "async"),
      edge("api", "copies", "async"),
      edge("copies", "shipper", "async"),
      edge("shipper", "logs", "async"),
    );
    expect(pilesUp(d)).toBe(false);
    // The same where nobody reading it is all there is.
    const only = [client("web", 20), node("unread", "azure.service-bus.queue")];
    expect(pilesUp(file(only, [edge("web", "unread", "async")]))).toBe(false);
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
    expect(Math.abs(outcomes.find((o) => o.node === "db")!.lost - 502)).toBeLessThanOrEqual(1);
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
