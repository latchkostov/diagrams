import { describe, expect, it } from "vitest";
import "../sim/cache/cacheRuntime";
import type { DiagramFile } from "../model/types";
import { messagesIn, outages, play, played, together } from "../test/helpMeasures";
import { edge, node, seeded, sweep } from "../test/outages";
import { randomSystem } from "../test/randomSystems";
import { arrivalsOf } from "./arrivals";
import { buildContext } from "./context";
import { placesOf } from "./outageDamage";
import { ruledOut } from "./helpPlan";
import { baseline } from "./outageSweep";

// What would help? says that something helps only where somebody gets more, and nobody less: an answer that never came
// isn't made up for by what arrives somewhere else.

const file = (over: Partial<DiagramFile> & Pick<DiagramFile, "nodes" | "edges">, rates: Record<string, object>) =>
  ({
    format: "diagrams/v2",
    title: "T",
    planning: { revision: "p4-w4" },
    simulations: [
      {
        id: "s",
        title: "S",
        seed: 1,
        durationMs: 30_000,
        traffic: Object.entries(rates).map(([id, shape]) => ({ id, node: id, shape: { kind: "constant", ...shape } })),
      },
    ],
    ...over,
  }) as unknown as DiagramFile;
const service = (id: string, props: object = {}) =>
  node(id, "service.node", { latencyMs: 20, concurrency: 200, jitter: 0, ...props });

describe("extra deliveries", () => {
  /** An audit log gets a copy of every request, also of one that is answered too late and asked again. */
  const audited = () =>
    file(
      {
        nodes: [node("web", "client.browser"), service("api", { latencyMs: 200 }), service("audit")],
        edges: [edge("web", "api", "sync", { caller: { deadlineMs: 400 } }), edge("api", "audit", "async")],
      },
      { web: { ratePerSec: 20, durationMs: 2000, startMs: 5000 } },
    );
  it("don't make up for answers that never came", { timeout: 60_000 }, () => {
    const { pairs, did } = play(audited(), "slow", "api", "retry");
    const [{ before, after }] = pairs;
    expect(before.places.web).toBeLessThan(-20);
    expect(Math.abs(after.places.web - before.places.web)).toBeLessThan(3);
    // Half of what normally arrives are the answers.
    expect(after.share).toBeGreaterThan(30);
    expect(did.share).toBe(0);
  });
});

describe("somebody gets less", () => {
  /** Who asks the ledger directly waits behind what the shop sends it. */
  const ledger = () =>
    file(
      {
        nodes: [
          node("buyers", "client.browser"),
          node("clerks", "client.browser"),
          service("shop"),
          service("orders"),
          service("ledger", { latencyMs: 80, concurrency: 1, queue: { limit: 1 } }),
        ],
        edges: [
          edge("buyers", "shop"),
          edge("shop", "orders", "sync", { caller: { deadlineMs: 60 } }),
          edge("shop", "ledger", "async"),
          edge("clerks", "ledger", "sync", { caller: { deadlineMs: 120 } }),
        ],
      },
      { buyers: { ratePerSec: 5, durationMs: 30_000 }, clerks: { ratePerSec: 5, durationMs: 29_960, startMs: 40 } },
    );
  it("is not an improvement, however much more the others get", { timeout: 60_000 }, () => {
    const { pairs, did } = play(ledger(), "slow", "orders", "fallback");
    const [{ before, after }] = pairs;
    expect(after.places.buyers).toBeGreaterThan(before.places.buyers + 30);
    expect(after.places.clerks).toBeLessThan(before.places.clerks - 20);
    expect(did).toMatchObject({ share: 0, mixed: true });
  });
});

describe("stand-ins", () => {
  /** Two sites ask for orders, and every price in them is a stand-in already. */
  const priced = () =>
    file(
      {
        nodes: [
          node("first", "client.browser"),
          node("second", "client.browser"),
          service("orders", { latencyMs: 200 }),
          service("quote", { failureRate: 1 }),
        ],
        edges: [
          edge("first", "orders", "sync", { caller: { deadlineMs: 500 } }),
          edge("second", "orders"),
          edge("orders", "quote", "sync", { caller: { fallback: {} } }),
        ],
      },
      { first: { ratePerSec: 10, durationMs: 30_000 }, second: { ratePerSec: 10, durationMs: 30_000 } },
    );
  it("are the changed caller's own, whatever others give fewer of", { timeout: 60_000 }, () => {
    const { did } = play(priced(), "cut", "first-orders", "fallback");
    expect(did.share).toBe(-1);
    expect(did.standIns).toBeGreaterThan(95);
    expect(did.standIns).toBeLessThan(110);
    expect(did.standInsBefore).toBe(0);
  });
  it("are counted in an outage too", { timeout: 60_000 }, () => {
    const { did } = play(priced(), "down", "orders", "fallback");
    expect(did.standIns).toBeGreaterThan(190);
  });
});

it("the ranking doesn't call it nothing missing when retries fill the log", () => {
  const d = file(
    {
      nodes: [node("web", "client.browser"), service("api"), service("stock"), service("audit")],
      edges: [
        edge("web", "api", "sync", { caller: { retry: { maxAttempts: 3, backoffMs: 100, retryOn: ["transient"] } } }),
        edge("api", "stock"),
        edge("api", "audit", "async"),
      ],
    },
    { web: { ratePerSec: 10, durationMs: 30_000 } },
  );
  expect(sweep(d, { simulation: "s" }).by("stock").missing).toBeGreaterThanOrEqual(50);
});

describe("a worker that stays stuck", () => {
  // Every answer comes. Behind a queue, a worker whose call was cut waits for ever, and with all its places taken it does
  // nothing more: it's short of 25 s of work, where the cut lasted 10.
  const sharesOf = (system: number, cuts: string[]) =>
    outages(seeded(randomSystem(system), 1), cuts).map(({ share }) => share);
  it("counts for more than its own ten seconds, and together for no more than all", () => {
    // 200 answers, and 200 jobs at each of two workers. One of them is short of about 500 of those 600: 83%, and not 67%.
    // Cut behind both, it's about 1,000 of 600.
    const [one, both] = sharesOf(301, ["s01-s10", "s20-db"]);
    expect(one).toBeGreaterThan(80);
    expect(one).toBeLessThan(87);
    expect(both).toBe(100);
    // The only worker, short of about 500 of 400.
    expect(sharesOf(304, ["s20-db"])).toEqual([100]);
  });
});

describe("consumers of one queue", () => {
  it("show 0% whenever they do as much as before", { timeout: 60_000 }, () => {
    let same = 0;
    for (let seed = 1; seed <= 16; seed++) {
      const workers = Array.from({ length: 2 + (seed % 3) }, (_, i) => `w${i}`);
      const d = file(
        {
          nodes: [
            node("web", "client.browser", { ratePerSec: 5 + (seed % 9) }),
            service("shop"),
            service("mail"),
            service("post"),
            node("jobs", "aws.sqs"),
            ...workers.map((id, i) =>
              service(id, { latencyMs: 20 + ((seed * (i + 3)) % 7) * 40, concurrency: 4 + seed }),
            ),
          ],
          edges: [
            edge("web", "shop"),
            edge("shop", "mail", "async"),
            edge("shop", "post", "async"),
            edge("mail", "jobs", "async"),
            edge("post", "jobs", "async"),
            ...workers.map((id) => edge("jobs", id, "async")),
          ],
        },
        {},
      );
      const [of] = outages(seeded(d, seed), ["w0"]);
      const [usually, now] = together(of, workers);
      const { lost, deadLettered, waiting } = of.outcome;
      if (Math.abs(now - usually) > 1e-6 || lost || deadLettered || waiting) continue;
      same++;
      expect(of.share, `${seed}`).toBe(0);
    }
    expect(same).toBeGreaterThan(3);
  });
});

describe("several consumers are one place", () => {
  /** Two flows need the same service, and only the first asks it again. Then both put their work on one queue. */
  const shared = (workers: Pick<DiagramFile, "nodes" | "edges">, orders = "q") =>
    file(
      {
        nodes: [
          node("s1", "client.browser"),
          node("s2", "client.browser"),
          service("gw1"),
          service("gw2"),
          service("svc", { latencyMs: 200, concurrency: 10, queue: { limit: 1 } }),
          node("q", "aws.sqs"),
          ...workers.nodes,
        ],
        edges: [
          edge("s1", "gw1", "async", { emits: "order" }),
          edge("s2", "gw2", "async", { emits: "payment" }),
          edge("gw1", "svc", "sync", {
            caller: {
              deadlineMs: 600,
              retry: {
                maxAttempts: 3,
                backoffMs: 100,
                budgetPercent: 20,
                retryOn: ["transient", "throttled", "timeout"],
              },
            },
          }),
          edge("gw2", "svc"),
          edge("gw1", orders, "async"),
          edge("gw2", "q", "async"),
          ...workers.edges,
        ],
      },
      { s1: { ratePerSec: 20, durationMs: 30_000 }, s2: { ratePerSec: 10, durationMs: 30_000 } },
    );
  const pair = (first: Record<string, unknown> = {}, second: Record<string, unknown> = {}) => ({
    nodes: [service("orders"), service("payments")],
    edges: [edge("q", "orders", "async", first), edge("q", "payments", "async", second)],
  });
  const stores = {
    nodes: [service("w1"), service("w2"), node("db1", "postgres"), node("db2", "postgres")],
    edges: [edge("q", "w1", "async"), edge("q", "w2", "async"), edge("w1", "db1", "async"), edge("w2", "db2", "async")],
  };
  const placesIn = (d: DiagramFile) => Object.keys(outages(d, ["svc"])[0].places).sort();

  it("not when each takes its own kind of message: one gains what the other loses", { timeout: 60_000 }, () => {
    const { pairs, did } = play(shared(pair({ filter: ["order"] }, { filter: ["payment"] })), "slow", "svc", "breaker");
    // Without the change and with it, the engine's count of each.
    for (const { before, after } of pairs) {
      expect(after.places.orders).toBeLessThan(before.places.orders - 25);
      expect(after.places.payments).toBeGreaterThan(before.places.payments + 25);
    }
    expect(did).toMatchObject({ share: 0, mixed: true });
  });
  it("only when any of them can take every message, and nothing else gets there", { timeout: 60_000 }, () => {
    expect(placesIn(shared(pair()))).toEqual(["orders"]);
    expect(placesIn(shared(stores))).toEqual(["w1"]);
    // Each calls a service of its own, which keeps a record: the job can be lost, and the record there.
    const recorded = {
      nodes: [...stores.nodes.slice(0, 2), ...["call1", "call2", "log1", "log2"].map((id) => service(id))],
      edges: [
        ...stores.edges.slice(0, 2),
        ...[1, 2].flatMap((i) => [edge(`w${i}`, `call${i}`), edge(`call${i}`, `log${i}`, "async")]),
      ],
    };
    expect(placesIn(shared(recorded))).toEqual(["log1", "log2", "w1", "w2"]);
    const apart = ["orders", "payments"];
    expect(placesIn(shared(pair({ filter: ["order"] })))).toEqual(apart);
    expect(placesIn(shared(pair({ requestFilter: { methods: ["GET"] } })))).toContain("payments");
    // A queue takes no notice of a share: the second consumer gets as much as with a whole one. In doubt, still apart.
    const [none, whole] = [{ share: 0 }, {}].map((second) => outages(shared(pair({}, second)), ["svc"])[0]);
    expect(Object.keys(none.places).sort()).toEqual(apart);
    expect(none.done("payments")).toEqual(whole.done("payments"));
    // The first flow writes to one of the stores itself.
    expect(placesIn(shared(stores, "db1"))).toEqual(["db1", "db2"]);
  });

  /** An order makes two notifications, and the one for its shipment needs the carrier. */
  const notified = () =>
    file(
      {
        nodes: [
          node("web", "client.browser"),
          service("shop"),
          service("orders"),
          service("shipments"),
          service("carrier"),
          node("notify", "aws.sqs"),
          service("email"),
          service("push"),
        ],
        edges: [
          edge("web", "shop", "async"),
          edge("shop", "orders", "async"),
          edge("shop", "shipments", "async"),
          edge("shipments", "carrier"),
          edge("orders", "notify", "async"),
          edge("shipments", "notify", "async"),
          edge("notify", "email", "async"),
          edge("notify", "push", "async"),
        ],
      },
      { web: { ratePerSec: 10, durationMs: 30_000 } },
    );
  it("and get every message of an order that makes two", { timeout: 60_000 }, () => {
    const [of] = outages(notified(), ["carrier"]);
    const [usually, now] = together(of, ["email", "push"]);
    expect(usually - now).toBe(100);
    expect(of.places.email).toBe(-100);
    const { pairs, did } = play(notified(), "down", "carrier", "fallback");
    expect(pairs.every(({ after }) => after.share === 0 && after.places.email === 0)).toBe(true);
    expect(did).toMatchObject({ share: -1, standIns: 100 });
  });
  it("and what is asked again counts once, also with nothing down", () => {
    const d = file(
      {
        nodes: [node("web", "client.browser"), service("api", { latencyMs: 200, jitter: 0.5 }), service("audit")],
        edges: [
          edge("web", "api", "sync", {
            caller: { deadlineMs: 230, retry: { maxAttempts: 3, backoffMs: 100, retryOn: ["timeout"] } },
          }),
          edge("api", "audit", "async"),
        ],
      },
      { web: { ratePerSec: 10, durationMs: 20_000 } },
    );
    const ctx = buildContext(d);
    const { simulation } = baseline(d, "s")!;
    const normal = played(ctx, arrivalsOf(ctx, simulation), simulation);
    const { normally: places } = placesOf(normal, normal, (id) => id);
    expect(normal.totals.get("audit")!.processed).toBeGreaterThan(210);
    expect(places.get("audit")).toBeLessThanOrEqual(200);
    expect(places.get("audit")).toBeGreaterThan(190);
  });
});

// A retry asks the same again: what it makes is a copy, and no second message. An order and its shipment are two.
describe("an order and its shipment in one queue", () => {
  /** Two of the eight, which all show the same: helpBranches.heavy.test.ts plays them all. */
  const RUNS = [0, 1];
  const RETRY = { maxAttempts: 3, backoffMs: 100, retryOn: ["transient", "throttled", "timeout"] };
  const notify = (ends: string) => [edge(ends, "notify", "async")];
  const design = (
    svc: object,
    caller: object,
    {
      first = "async" as "async" | "sync",
      nodes = [] as DiagramFile["nodes"],
      edges = [] as DiagramFile["edges"],
    } = {},
  ) =>
    file(
      {
        nodes: [
          node("web", "client.browser"),
          service("shop"),
          service("svc", svc),
          service("shipments"),
          node("notify", "aws.sqs"),
          service("email"),
          service("push"),
          ...nodes,
        ],
        edges: [
          edge("web", "shop", first),
          edge("shop", "shipments", "async"),
          ...(edges.length ? edges : [edge("shop", "svc", "sync", { caller }), ...notify("svc")]),
          ...notify("shipments"),
          edge("notify", "email", "async"),
          edge("notify", "push", "async"),
        ],
      },
      { web: { ratePerSec: 10, durationMs: 30_000 } },
    );
  const SLOW = { node: "svc", slow: true } as const;
  /** By run: how many more there are with the change, by the engine's account. */
  const more = (d: DiagramFile, { change }: ReturnType<typeof play>, at: string[]) =>
    messagesIn(d, SLOW, change!, RUNS).map(({ before, after }) => after(at)[1] - before(at)[1]);

  it("a retry storm that costs orders doesn't help", { timeout: 60_000 }, () => {
    const d = design({ latencyMs: 180, concurrency: 8 }, { deadlineMs: 600 });
    const played = play(d, "slow", "svc", "retry", RUNS);
    // The engine: about 140 orders fewer in every run, each with its shipment.
    expect(Math.max(...more(d, played, ["shipments"]))).toBeLessThan(-100);
    expect(played.did).toMatchObject({ unsure: false, share: 0, arrives: "less", mixed: false });
  });
  it("nor where somebody waits for the answer", { timeout: 60_000 }, () => {
    const d = design({ latencyMs: 180, concurrency: 8 }, { deadlineMs: 600 }, { first: "sync" });
    const played = play(d, "slow", "svc", "retry", RUNS);
    expect(Math.max(...more(d, played, ["shipments"]))).toBeLessThan(-100);
    expect(played.did).toMatchObject({ unsure: false, arrives: "less", mixed: false });
  });
  it("a timeout that costs orders says so, however often the others are asked again", { timeout: 60_000 }, () => {
    const d = design({ latencyMs: 250, concurrency: 50 }, { retry: RETRY });
    const played = play(d, "slow", "svc", "timeout", RUNS);
    expect(Math.max(...more(d, played, ["shipments"]))).toBeLessThan(-50);
    expect(played.did).toMatchObject({ unsure: false, arrives: "less", mixed: false });
  });
  it("redelivered orders don't stand in for shipments", { timeout: 60_000 }, () => {
    const caller = { deadlineMs: 500 };
    const d = design({ latencyMs: 250, concurrency: 50 }, caller, {
      nodes: [node("q1", "aws.sqs", { redeliveryMs: 100, maxDeliveryCount: 3 }), service("orders")],
      edges: [
        edge("shop", "q1", "async", { emits: "order" }),
        edge("q1", "orders", "async"),
        edge("orders", "svc", "sync", { caller }),
        edge("shipments", "svc", "sync", { caller }),
        edge("svc", "notify", "async", { filter: ["order"] }),
      ],
    });
    const [of] = outages(d, ["svc"]);
    expect(of.places.email).toBeLessThan(0);
    const played = play(d, "slow", "svc", "breaker", RUNS);
    const [{ before }] = played.pairs;
    const [engine] = messagesIn(d, SLOW, played.change!, [0]);
    // Every shipment that is missing is missed, whatever else came twice.
    expect(before.places.email).toBeLessThanOrEqual(
      engine.before(["shipments"])[1] - engine.normal(["shipments"])[1] + 2,
    );
  });
});

// One that gives up leaves what its call did, and another one gets the message and does it all. What is a copy then can't be
// told, so nothing is said of the change.
describe("consumers that time out and try again", () => {
  const RUNS = [0, 1];
  const SLOW = { node: "svc", slow: true } as const;
  const caller = { deadlineMs: 500 };
  const workers = ({ shipments = false, dead = false, senders = false } = {}) =>
    file(
      {
        nodes: [
          node("web", "client.browser"),
          ...(shipments ? [service("shop"), service("shipments")] : []),
          node("q1", "aws.sqs", { redeliveryMs: 100, maxDeliveryCount: 3 }),
          service("w1"),
          service("w2"),
          service("svc", { latencyMs: 180, concurrency: 50 }),
          // A log, or a queue that two senders take from.
          ...(senders ? [node("audit", "aws.sqs"), service("email"), service("push")] : [service("audit")]),
          ...(dead ? [node("dead", "aws.sqs")] : []),
        ],
        edges: [
          ...(shipments
            ? [
                edge("web", "shop", "async"),
                edge("shop", "q1", "async"),
                edge("shop", "shipments", "async"),
                edge("shipments", "audit", "async"),
              ]
            : [edge("web", "q1", "async")]),
          edge("q1", "w1", "async"),
          edge("q1", "w2", "async"),
          edge("w1", "svc", "sync", { caller }),
          edge("w2", "svc", "sync", { caller }),
          edge("svc", "audit", "async"),
          ...(senders ? [edge("audit", "email", "async"), edge("audit", "push", "async")] : []),
          ...(dead ? [edge("q1", "dead", "async", { dlq: true })] : []),
        ],
      },
      { web: { ratePerSec: 10, durationMs: 30_000 } },
    );
  const all = [["w1", "w2"]];
  it.each([
    ["breaker", {}],
    ["fallback", {}],
    ["breaker", { shipments: true }],
    ["fallback", { shipments: true }],
    // Fallback saves orders here, and retries cost some: neither may read as a loss in the other place.
    ["fallback", { dead: true, senders: true }],
    ["retry", { dead: true, senders: true }],
  ] as const)("say nothing of a change: %s, %o", { timeout: 60_000 }, (kind, design) => {
    const { pairs, did } = play(workers(design), "slow", "svc", kind, RUNS);
    expect(pairs[0].before.twice).toBeGreaterThan(20);
    expect(did).toMatchObject({ unsure: true, share: 0, arrives: undefined, mixed: false, met: [], broken: [] });
  });
  it("nor that there's no difference, where messages are lost for good", { timeout: 60_000 }, () => {
    const d = workers({ dead: true });
    const { pairs, did, change } = play(d, "slow", "svc", "breaker", RUNS);
    for (const { normal, before, after } of messagesIn(d, SLOW, change!, RUNS)) {
      // Lost by both, though the record of them arrived; and more of them with the change.
      expect(before(all)[1]).toBeLessThan(normal(all)[1] - 50);
      expect(before(["svc"])[1]).toBe(normal(["svc"])[1]);
      expect(after(all)[1]).toBeLessThan(before(all)[1] - 20);
    }
    expect(ruledOut(pairs)).toBe(true);
    expect(did.unsure).toBe(true);
  });
  it(
    "but retries to one component, and one consumer in place of another, are no such thing",
    { timeout: 60_000 },
    () => {
      const one = workers();
      const alone = {
        ...one,
        nodes: one.nodes.filter(({ id }) => id !== "w2"),
        edges: one.edges.filter(({ from, to }) => from !== "w2" && to !== "w2"),
      };
      expect(play(alone, "slow", "svc", "retry", [0]).pairs[0].after.twice).toBe(0);
      // With w1 down, w2 has its messages.
      const [of] = outages(one, ["w1"]);
      expect(of.done("w2")[1]).toBeGreaterThan(of.done("w2")[0] + 30);
      // But for one that w1 had just then.
      expect(of.twice).toBeLessThan(3);
    },
  );
});
