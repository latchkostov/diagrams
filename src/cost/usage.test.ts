import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../model/types";
import autoscalingBasics from "../examples/autoscaling-basics.json";
import { validateDiagram } from "../interop/native";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import { workingText } from "./format";
import { steadyRate } from "./traffic";
import { RULED_STENCILS, RULES_READ, costRule } from "./rules";
import { MONTH_HOURS, MONTH_SECONDS, costReport, termValue, type CostReport } from "./usage";

type N = [id: string, stencil: string, props?: Record<string, unknown>];
type E = [from: string, to: string, extra?: Partial<DiagramEdge>];
const file = (nodes: N[], edges: E[], extra: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "Costs",
  nodes: nodes.map(([id, stencil, props], i): DiagramNode => ({
    id,
    stencil,
    label: id,
    x: i * 200,
    y: 0,
    ...(props ? { props } : {}),
  })),
  edges: edges.map(([from, to, more], i) => ({ id: `e${i}`, from, to, kind: "sync", ...more })),
  ...extra,
});
const planned = (revision: string): Partial<DiagramFile> => ({
  format: "diagrams/v2",
  planning: { revision } as DiagramFile["planning"],
});
const row = (r: CostReport, id: string) => r.rows.find((x) => x.id === id)!;
const line = (r: CostReport, id: string, driver: string) => row(r, id).lines.find((l) => l.driver === driver)!;
const quantity = (r: CostReport, id: string, driver: string) => line(r, id, driver)?.quantity;
const perSecond = (r: CostReport, id: string, driver: string) => quantity(r, id, driver)! / MONTH_SECONDS;
const source = (rate: number): N => ["app", "client.browser", { ratePerSec: rate }];
const sim = (more: Partial<Simulation>): Simulation => ({ id: "s", title: "S", traffic: [], ...more });

describe("monthly quantities", () => {
  it("counts a function's requests and GB-seconds from its rate, time and memory", () => {
    const d = file(
      [source(40), ["fn", "aws.lambda", { latencyMs: 200, costInputs: { memoryMB: 512 } }]],
      [["app", "fn"]],
    );
    const r = costReport(d);
    expect(MONTH_SECONDS).toBe(2_628_000);
    expect(quantity(r, "fn", "requests")).toBeCloseTo(40 * MONTH_SECONDS, 3);
    expect(perSecond(r, "fn", "gbSeconds")).toBeCloseTo(40 * 0.2 * 0.5, 9);
    expect(line(r, "fn", "gbSeconds").terms[0].steps.map((s) => s.kind)).toEqual([
      "rate",
      "seconds",
      "duration",
      "memory",
    ]);
  });

  it.each(["aws.dynamodb", "gcp.firestore", "postgres", "mysql", "mongodb", "aws.aurora", "gcp.cloud-sql"])(
    "counts the queries of %s whatever its limit, and says when more arrive than it can handle",
    (stencil) => {
      const d = (querySlots?: number) =>
        file(
          [source(300), ["db", stencil, { latencyMs: 40, costInputs: { writePercent: 20 }, querySlots }]],
          [["app", "db"]],
          planned("p4-w5"),
        );
      const [free, room, full] = [d(), d(20), d(8)].map((x) => row(costReport(x), "db"));
      expect(room).toEqual(free);
      expect(full.lines).toEqual(free.lines);
      expect(free.notes).not.toContain("overloaded");
      expect(full.notes).toContain("overloaded");
      expect(full.notes).not.toContain("behind");
    },
  );

  it("never assumes a function's memory", () => {
    const r = costReport(file([source(40), ["fn", "aws.lambda"]], [["app", "fn"]]));
    expect(line(r, "fn", "gbSeconds")).toMatchObject({ unknown: "memoryMB" });
    expect(line(r, "fn", "gbSeconds").quantity).toBeUndefined();
  });

  it("says there's no traffic instead of showing zero", () => {
    const r = costReport(file([["fn", "aws.lambda", { costInputs: { memoryMB: 512 } }]], []));
    expect(r.traffic).toBe(false);
    expect(row(r, "fn").lines.map((l) => [l.quantity, l.unknown])).toEqual([
      [undefined, "noTraffic"],
      [undefined, "noTraffic"],
    ]);
  });

  it("says so when messages go round a loop that never settles, and still counts machines", () => {
    const d = file(
      [source(5), ["a", "aws.lambda"], ["b", "service.node", { replicas: 3 }]],
      [
        ["app", "a", { kind: "async" }],
        ["a", "b", { kind: "async" }],
        ["b", "a", { kind: "async" }],
      ],
    );
    const r = costReport(d);
    expect(line(r, "a", "requests")).toMatchObject({ unknown: "loop" });
    expect(quantity(r, "b", "instanceHours")).toBe(3 * MONTH_HOURS);
  });

  it("counts a component once, with the traffic of every route into it", () => {
    const d = file(
      [source(30), ["one", "aws.api-gateway"], ["two", "aws.api-gateway"], ["svc", "service.node", { replicas: 2 }]],
      [
        ["app", "one"],
        ["app", "two"],
        ["one", "svc"],
        ["two", "svc"],
      ],
    );
    const r = costReport(d);
    expect(r.rows.map((x) => x.id)).toEqual(["one", "two", "svc"]);
    expect(perSecond(r, "one", "requests")).toBeCloseTo(30, 9);
    expect(perSecond(r, "two", "requests")).toBeCloseTo(30, 9);
    expect(quantity(r, "svc", "instanceHours")).toBe(2 * MONTH_HOURS);
  });

  it("adds two gateways' requests at the store behind them", () => {
    const d = file(
      [source(30), ["one", "aws.api-gateway"], ["two", "aws.api-gateway"], ["db", "aws.dynamodb"]],
      [
        ["app", "one"],
        ["app", "two"],
        ["one", "db"],
        ["two", "db"],
      ],
    );
    expect(perSecond(costReport(d), "db", "operations")).toBeCloseTo(60, 9);
  });

  it("splits a store's operations only once its share of writes is known", () => {
    const at = (writePercent?: number) =>
      costReport(
        file([source(10), ["db", "aws.dynamodb", { costInputs: { writePercent } }]], [["app", "db"]]),
      ).rows[0].lines.map((l) => [l.driver, l.quantity! / MONTH_SECONDS]);
    expect(at()).toEqual([["operations", 10]]);
    expect(at(20).map(([id]) => id)).toEqual(["reads", "writes"]);
    expect(at(20)[1][1]).toBeCloseTo(2, 9);
  });

  it("shows callers' retries as attempts", () => {
    const d = file(
      [source(10), ["api", "service.node", { failureRate: 0.5, latencyMs: 1 }], ["gw", "aws.api-gateway"]],
      [
        ["app", "gw"],
        [
          "gw",
          "api",
          {
            props: { caller: { retry: { maxAttempts: 3, backoffMs: 10, strategy: "fixed", retryOn: ["transient"] } } },
          },
        ],
        ["api", "db"],
      ],
      planned("p3-w2"),
    );
    d.nodes.push({ id: "db", stencil: "aws.dynamodb", label: "db", x: 0, y: 0 });
    const db = line(costReport(d), "db", "operations");
    const attempts = db.terms[0].steps.find((s) => s.kind === "attempts");
    expect(attempts?.value).toBeCloseTo(1.75, 6);
    expect(db.terms[0].steps[0].value).toBeCloseTo(db.quantity! / MONTH_SECONDS / 1.75, 6);
  });

  it("counts what cache hits save at the store, not at the cache", () => {
    const policy = { ttlMs: 60_000, keys: 10 };
    const d = file(
      [
        source(100),
        ["cdn", "generic.cdn", { cache: { rules: [], default: policy } }],
        ["s3", "aws.s3", { latencyMs: 10 }],
      ],
      [
        ["app", "cdn"],
        ["cdn", "s3"],
      ],
      planned("p3-w3"),
    );
    const r = costReport(d);
    expect(perSecond(r, "cdn", "requests")).toBeCloseTo(100, 6);
    expect(perSecond(r, "s3", "operations")).toBeGreaterThan(0);
    expect(perSecond(r, "s3", "operations")).toBeLessThan(5);
  });
});

describe("a function that waits", () => {
  // 10 a second, 50 ms of its own work, 512 MB: 657,000 GB-seconds if it never waited.
  const gbSeconds = (ms: number) => 10 * MONTH_SECONDS * (ms / 1000) * 0.5;
  const fn: N = ["fn", "aws.lambda", { latencyMs: 50, costInputs: { memoryMB: 512 } }];
  const waits = (nodes: N[], edges: E[], extra: Partial<DiagramFile> = {}) =>
    costReport(file([source(10), fn, ...nodes], [["app", "fn"], ...edges], extra));

  it.each([undefined, "p3-a1", "p3-w1", "p4"])("is billed while a slow store answers (planning %s)", (revision) => {
    const extra = revision ? planned(revision) : {};
    const alone = waits([], [], extra);
    expect(quantity(alone, "fn", "gbSeconds")).toBeCloseTo(657_000, 3);
    expect(row(alone, "fn").notes).toEqual([]);
    const r = waits([["db", "aws.dynamodb", { latencyMs: 500 }]], [["fn", "db"]], extra);
    expect(gbSeconds(550)).toBeCloseTo(7_227_000, 3);
    expect(quantity(r, "fn", "gbSeconds")).toBeCloseTo(7_227_000, 3);
    expect(row(r, "fn").notes).toEqual(["waits"]);
  });

  it("is billed for a gateway's time and the service's behind it", () => {
    const r = waits(
      [
        ["gw", "aws.api-gateway", { latencyMs: 30 }],
        ["svc", "service.node", { latencyMs: 200, concurrency: 100 }],
      ],
      [
        ["fn", "gw"],
        ["gw", "svc"],
      ],
      planned("p3-w1"),
    );
    expect(quantity(r, "fn", "gbSeconds")).toBeCloseTo(gbSeconds(50 + 30 + 200), 3);
  });

  it("is billed until it returns when the call doesn't hold a thread", () => {
    const free = { props: { caller: { wait: "free", replyMs: 10 } } };
    const r = waits([["db", "aws.dynamodb", { latencyMs: 500 }]], [["fn", "db", free]], planned("p3-w1"));
    // The reply takes 10 ms of work of its own.
    expect(quantity(r, "fn", "gbSeconds")).toBeCloseTo(gbSeconds(50 + 500 + 10), 3);
  });

  it("isn't billed for a message it only sends on", () => {
    const r = waits([["q", "aws.sqs"]], [["fn", "q", { kind: "async" }]], planned("p3-w1"));
    expect(quantity(r, "fn", "gbSeconds")).toBeCloseTo(657_000, 3);
  });

  it("has no number when functions wait for each other in a ring", () => {
    const r = waits(
      [["b", "aws.lambda", { latencyMs: 5 }]],
      [
        ["fn", "b"],
        ["b", "fn"],
      ],
    );
    expect(line(r, "fn", "gbSeconds").unknown).toBe("loop");
  });
});

describe("a call back on a type that never comes", () => {
  // fn asks svc on A; svc would call fn back on B, which nothing sends.
  const ring = (back: string, extra: Partial<DiagramFile> = {}) =>
    file(
      [
        ["app", "client.browser", { ratePerSec: 10, messageType: "A" }],
        ["fn", "aws.lambda", { latencyMs: 50, costInputs: { memoryMB: 512 } }],
        ["svc", "service.node", { latencyMs: 100, concurrency: 100 }],
      ],
      [
        ["app", "fn"],
        ["fn", "svc", { props: { filter: ["A"] } }],
        ["svc", "fn", { props: { filter: [back] } }],
      ],
      extra,
    );

  // The plan for waiting works through components, not types, so it finds a ring (docs/COST.md).
  it.each(["p3-w1", "p4"])("can't be worked out, and says so (planning %s)", (revision) => {
    const r = costReport(ring("B", planned(revision)));
    for (const driver of ["requests", "gbSeconds"] as const) expect(line(r, "fn", driver).unknown).toBe("loop");
  });

  it("leaves an older file only the time a function waits", () => {
    const r = costReport(ring("B"));
    expect(quantity(r, "fn", "requests")).toBeCloseTo(26_280_000, 3);
    expect(line(r, "fn", "gbSeconds").unknown).toBe("loop");
  });

  it("is one when the type does come", () => {
    expect(line(costReport(ring("A")), "fn", "gbSeconds").unknown).toBe("loop");
  });
});

describe("a function billed for at least so long a run", () => {
  const app: N = ["app", "client.browser", { ratePerSec: 10 }];
  const fn = (latencyMs: number, batch?: number): N => [
    "fn",
    "azure.functions",
    { latencyMs, costInputs: { memoryMB: 1024, batch } },
  ];
  const one = (latencyMs: number, batch?: number) =>
    costReport(
      file(
        [app, ["q", "azure.service-bus.queue"], fn(latencyMs, batch)],
        [
          ["app", "q", { kind: "async" }],
          ["q", "fn", { kind: "async" }],
        ],
      ),
    );

  it("counts the minimum once a run, not once a message", () => {
    const enough = one(20, 10);
    expect(quantity(enough, "fn", "gbSeconds")).toBeCloseTo(525_600, 3);
    expect(row(enough, "fn").notes).not.toContain("leastTime");
    const short = one(5, 10);
    expect(quantity(short, "fn", "gbSeconds")).toBeCloseTo(262_800, 3);
    expect(row(short, "fn").notes).toContain("leastTime");
    expect(line(short, "fn", "gbSeconds").terms.map((t) => workingText(t.steps))).toEqual([
      "10/s × 2.628 million seconds ÷ 10 at a time × 100 ms × 1 GB",
    ]);
    expect(quantity(one(5), "fn", "gbSeconds")).toBeCloseTo(2_628_000, 3);
  });

  it("counts each kind of run by itself when brokers and callers differ", () => {
    // Ten at a time from the queue, one at a time from Event Grid's push and from the browser.
    const r = costReport(
      file(
        [app, ["q", "azure.service-bus.queue"], ["push", "aws.sns"], fn(5, 10)],
        [
          ["app", "q", { kind: "async" }],
          ["app", "push", { kind: "async" }],
          ["app", "fn"],
          ["q", "fn", { kind: "async" }],
          ["push", "fn", { kind: "async" }],
        ],
      ),
    );
    expect(quantity(r, "fn", "gbSeconds")).toBeCloseTo(262_800 + 2 * 2_628_000, 3);
    expect(line(r, "fn", "gbSeconds").terms).toHaveLength(3);
    // At 20 ms the batches run for 200 ms and only the single ones are short.
    const d = structuredClone([app, fn(20, 10)]);
    const mixed = costReport(
      file(
        [...d, ["q", "azure.service-bus.queue"]],
        [
          ["app", "q", { kind: "async" }],
          ["app", "fn"],
          ["q", "fn", { kind: "async" }],
        ],
      ),
    );
    expect(quantity(mixed, "fn", "gbSeconds")).toBeCloseTo(525_600 + 2_628_000, 3);
  });
});

describe("dead letters", () => {
  // SQS gives up after three deliveries; the function fails half of them, so an eighth of 10/s is left.
  const base = (nodes: N[], edges: E[], rate = 10) =>
    file(
      [
        ["app", "client.browser", { ratePerSec: rate }],
        ["q", "aws.sqs", { maxDeliveryCount: 3 }],
        ["fn", "aws.lambda", { failureRate: 0.5, latencyMs: 100 }],
        ...nodes,
      ],
      [["app", "q", { kind: "async" }], ["q", "fn", { kind: "async" }], ...edges],
    );
  const dead: Partial<DiagramEdge> = { kind: "async", props: { dlq: true } };

  it.each([
    ["aws.sns", "requests"],
    ["aws.lambda", "requests"],
    ["aws.s3", "operations"],
    ["aws.sqs", "operations"],
  ])("arrive at %s like any other message", (stencil, driver) => {
    const r = costReport(base([["end", stencil]], [["q", "end", dead]]));
    expect(quantity(r, "end", driver)).toBeCloseTo(3_285_000, 3);
    expect(line(r, "end", driver).terms.map((t) => t.kind)).toEqual(["deadLettered"]);
    expect(row(r, "end").notes).toContain("deadLetters");
  });

  it("are told apart from what else arrives there", () => {
    const d = base(
      [["end", "aws.lambda", { latencyMs: 100, costInputs: { memoryMB: 1024 } }]],
      [
        ["q", "end", dead],
        ["app", "end"],
      ],
    );
    const r = costReport(d);
    for (const [driver, each] of [
      ["requests", 1],
      ["gbSeconds", 0.1],
    ] as const)
      expect(line(r, "end", driver).terms.map((t) => [t.kind, termValue(t) / MONTH_SECONDS / each])).toEqual([
        ["all", expect.closeTo(10, 9)],
        ["deadLettered", expect.closeTo(1.25, 9)],
      ]);
  });

  it("reach what reads the dead-letter queue, and that queue's own dead-letter queue", () => {
    const r = costReport(
      base(
        [
          ["dead", "aws.sqs", { maxDeliveryCount: 2 }],
          ["again", "aws.lambda", { failureRate: 0.5 }],
          ["last", "aws.sqs"],
          ["db", "aws.dynamodb"],
        ],
        [
          ["q", "dead", dead],
          ["dead", "again", { kind: "async" }],
          ["again", "db"],
          ["dead", "last", dead],
        ],
      ),
    );
    // 1.25 in, delivered 1.5 times each, three quarters of them deleted.
    expect(perSecond(r, "dead", "operations")).toBeCloseTo(1.25 * (1 + 1.5 + 0.75), 9);
    expect(perSecond(r, "again", "requests")).toBeCloseTo(1.25 * 1.5, 9);
    // What fails for good goes on to the last queue, not to the table.
    expect(perSecond(r, "db", "operations")).toBeCloseTo(1.25 * 0.75, 9);
    expect(perSecond(r, "last", "operations")).toBeCloseTo(1.25 / 4, 9);
  });

  it("are received and deleted again by a reader that works", () => {
    const r = costReport(
      base(
        [
          ["dead", "aws.sqs"],
          ["again", "aws.lambda"],
        ],
        [
          ["q", "dead", dead],
          ["dead", "again", { kind: "async" }],
        ],
      ),
    );
    expect(quantity(r, "dead", "operations")).toBeCloseTo(9_855_000, 3);
    expect(quantity(r, "again", "requests")).toBeCloseTo(3_285_000, 3);
  });

  const back = (failureRate: number) => {
    const d = base(
      [
        ["dead", "aws.sqs"],
        ["redrive", "aws.lambda"],
      ],
      [
        ["q", "dead", dead],
        ["dead", "redrive", { kind: "async" }],
        ["redrive", "q", { kind: "async" }],
      ],
    );
    d.nodes[2].props!.failureRate = failureRate;
    return costReport(d);
  };
  it("settle when they go back into the main queue", () => {
    // x = 10 + x/8.
    expect(perSecond(back(0.5), "redrive", "requests")).toBeCloseTo(10 / 7, 6);
    expect(line(back(0.5), "q", "operations").terms[0].steps[0].value).toBeCloseTo(80 / 7, 6);
  });
  it("have no number when every one of them comes back", () => {
    for (const id of ["q", "dead"]) expect(line(back(1), id, "operations").unknown, id).toBe("loop");
  });

  it("stay where a filter or a deny rule stops them", () => {
    for (const props of [
      { dlq: true, filter: ["other"] },
      { dlq: true, deny: true },
    ]) {
      const r = costReport(base([["end", "aws.sqs"]], [["q", "end", { kind: "async", props }]]));
      expect(line(r, "end", "operations").unknown).toBe("noTraffic");
    }
  });
});

describe("counts what playback does", () => {
  // playback.heavy.test.ts compares the two on random diagrams. These are the cases worth working out by hand.
  const dead: Partial<DiagramEdge> = { kind: "async", props: { dlq: true } };
  const fed: Partial<DiagramEdge> = { kind: "async" };

  it("tries a store that answers too late as often as the function is billed for", () => {
    const retry = { maxAttempts: 3, backoffMs: 10, strategy: "fixed", retryOn: ["timeout"] };
    const r = costReport(
      file(
        [
          source(10),
          ["fn", "aws.lambda", { latencyMs: 50, costInputs: { memoryMB: 1024 } }],
          ["db", "aws.dynamodb", { latencyMs: 500 }],
        ],
        [
          ["app", "fn"],
          ["fn", "db", { props: { caller: { deadlineMs: 200, retry } } }],
        ],
        planned("p3-w2"),
      ),
    );
    // Its own 50 ms, three waits of 200 ms and two pauses of 10 ms.
    expect(perSecond(r, "fn", "gbSeconds")).toBeCloseTo(10 * 0.67, 9);
    expect(perSecond(r, "db", "operations")).toBeCloseTo(10 * 3, 9);
  });

  it("fails a reader as often as its API says", () => {
    const r = costReport(
      file(
        [
          source(10),
          ["q", "aws.sqs", { maxDeliveryCount: 1 }],
          ["fn", "aws.lambda", { api: { errorRate: 1 } }],
          ["dead", "aws.sqs"],
        ],
        [
          ["app", "q", fed],
          ["q", "fn", fed],
          ["q", "dead", dead],
        ],
        planned("p3-w1"),
      ),
    );
    expect(perSecond(r, "dead", "operations")).toBeCloseTo(10, 9);
  });

  it("moves only the dead letters their connection's request filter takes", () => {
    const mix = { mode: "shares", entries: ["get", "post"].map((routeId) => ({ routeId, share: 0.5 })) };
    const requestRoutes = ["get", "post"].map((id) => ({ id, address: { method: id.toUpperCase(), path: "/a" } }));
    const r = costReport(
      file(
        [
          ["app", "client.browser", { ratePerSec: 10, trafficMix: mix }],
          ["q", "aws.sqs", { maxDeliveryCount: 1 }],
          ["fn", "aws.lambda", { failureRate: 1 }],
          ["dead", "aws.sqs"],
        ],
        [
          ["app", "q", fed],
          ["q", "fn", fed],
          ["q", "dead", { kind: "async", props: { dlq: true, requestFilter: { methods: ["POST"] } } }],
        ],
        { format: "diagrams/v2", planning: { revision: "p3-w1", requestRoutes } as DiagramFile["planning"] },
      ),
    );
    expect(perSecond(r, "dead", "operations")).toBeCloseTo(5, 9);
  });

  it("warns of a store that dead letters are too much for", () => {
    const api = { quotas: [{ id: "q", unit: "requests", amount: 5, windowMs: 1000, algorithm: "token-bucket" }] };
    const r = (failureRate: number) =>
      costReport(
        file(
          [
            source(10),
            ["q", "aws.sqs", { maxDeliveryCount: 1 }],
            ["fn", "aws.lambda", { failureRate }],
            ["end", "aws.dynamodb", { api }],
          ],
          [
            ["app", "q", fed],
            ["q", "fn", fed],
            ["q", "end", dead],
          ],
          planned("p3-w1"),
        ),
      );
    expect(row(r(1), "end").notes).toContain("overloaded");
    expect(row(r(0.4), "end").notes).not.toContain("overloaded");
  });

  it("shares a queue's messages among readers that fail differently", () => {
    // Four deliveries in all: each reader gets half of what's still there, whoever failed it before.
    const r = costReport(
      file(
        [
          source(16),
          ["q", "aws.sqs", { maxDeliveryCount: 4 }],
          ["bad", "aws.lambda", { failureRate: 1 }],
          ["good", "aws.lambda"],
          ["db", "aws.dynamodb"],
          ["dead", "aws.sqs"],
        ],
        [
          ["app", "q", fed],
          ["q", "bad", fed],
          ["q", "good", fed],
          ["good", "db"],
          ["q", "dead", dead],
        ],
      ),
    );
    for (const id of ["bad", "good"]) expect(perSecond(r, id, "requests")).toBeCloseTo(15, 9);
    expect(perSecond(r, "db", "operations")).toBeCloseTo(15, 9);
    expect(perSecond(r, "dead", "operations")).toBeCloseTo(1, 9);
  });

  it("fills a small reader and gives the others the rest", () => {
    const r = costReport(
      file(
        [
          source(50),
          ["q", "aws.sqs"],
          ["small", "aws.lambda", { latencyMs: 100, concurrency: 1, replicas: 1 }],
          ["large", "aws.lambda", { latencyMs: 100, concurrency: 100 }],
        ],
        [
          ["app", "q", fed],
          ["q", "small", fed],
          ["q", "large", fed],
        ],
      ),
    );
    expect(perSecond(r, "small", "requests")).toBeCloseTo(10, 9);
    expect(perSecond(r, "large", "requests")).toBeCloseTo(40, 9);
  });
});

describe("messages that come back", () => {
  // What fails goes to a second queue, and its reader sends it back to the first.
  const back = (rate: number, failureRate: number, more: N[] = [], edges: E[] = []) =>
    costReport(
      file(
        [
          source(rate),
          ["q", "aws.sqs", { maxDeliveryCount: 1 }],
          ["fn", "aws.lambda", { failureRate, concurrency: 1000 }],
          ["dead", "aws.sqs"],
          ["again", "aws.lambda", { concurrency: 1000 }],
          ...more,
        ],
        [
          ["app", "q", { kind: "async" }],
          ["q", "fn", { kind: "async" }],
          ["q", "dead", { kind: "async", props: { dlq: true } }],
          ["dead", "again", { kind: "async" }],
          ["again", "q", { kind: "async" }],
          ...edges,
        ],
      ),
    );

  it.each([
    [10, 0.8, 50],
    [100, 0.8, 500],
    [10, 0.9, 100],
    [10, 0.97, 1000 / 3],
  ])("settle at %i/s when %f of them fail", (rate, failureRate, all) => {
    expect(perSecond(back(rate, failureRate), "fn", "requests") / all).toBeCloseTo(1, 5);
  });

  it("have no number when all of them do", () => {
    expect(line(back(10, 1), "fn", "requests").unknown).toBe("loop");
  });

  it("aren't the reason a component without traffic has no number", () => {
    const r = back(
      10,
      1,
      [
        ["idle", "azure.functions", { latencyMs: 5, costInputs: { memoryMB: 1024 } }],
        ["store", "aws.dynamodb", { latencyMs: 500 }],
      ],
      [["idle", "store"]],
    );
    expect(row(r, "idle").lines.map((l) => l.unknown)).toEqual(["noTraffic", "noTraffic"]);
    expect(row(r, "idle").notes).toEqual([]);
    expect(line(r, "store", "operations").unknown).toBe("noTraffic");
  });

  it("have no number when the queue never gives up", () => {
    // From p4 SQS without a dead-letter queue delivers again until the message expires.
    const r = costReport(
      file(
        [source(10), ["q", "aws.sqs"], ["fn", "aws.lambda", { failureRate: 1 }], ["db", "aws.dynamodb"]],
        [
          ["app", "q", { kind: "async" }],
          ["q", "fn", { kind: "async" }],
          ["fn", "db"],
        ],
        planned("p4"),
      ),
    );
    expect(line(r, "q", "operations").unknown).toBe("neverSettles");
    expect(line(r, "fn", "requests").unknown).toBe("neverSettles");
    expect(line(r, "db", "operations").unknown).toBe("noTraffic");
  });
});

describe("what Show capacity says", () => {
  // 10 a second, 50 ms, five at a time: 10% busy. The store's 500 ms isn't in that, only in the bill. With it there
  // are 5.5 at a time, and the row says so.
  const d = file(
    [
      source(10),
      ["fn", "aws.lambda", { latencyMs: 50, api: { maxInFlight: 5 }, costInputs: { memoryMB: 1024 } }],
      ["db", "aws.dynamodb", { latencyMs: 500 }],
    ],
    [
      ["app", "fn"],
      ["fn", "db"],
    ],
    planned("p3-w1"),
  );
  it("is what the warnings go by", () => {
    const shown = analyzePlanningCapacity(
      d,
      sim({ traffic: [{ id: "t", node: "app", shape: { kind: "constant", ratePerSec: 10, durationMs: 1000 } }] }),
    );
    expect(shown.nodes.fn.capacity).toBeCloseTo(100, 6);
    const r = costReport(d);
    expect(row(r, "fn").notes).toEqual(["behind", "waits"]);
    expect(perSecond(r, "fn", "gbSeconds")).toBeCloseTo(10 * 0.55, 9);
    d.nodes[0].props = { ratePerSec: 101 };
    expect(row(costReport(d), "fn").notes).toContain("overloaded");
    d.nodes[0].props = { ratePerSec: 10 };
  });
});

describe("more than it can handle", () => {
  const slow = { latencyMs: 1000, concurrency: 1, replicas: 1 };
  it("is said of a function and of the queue it reads, not of machines paid by the hour", () => {
    const d = file(
      [source(10), ["q", "aws.sqs"], ["fn", "aws.lambda", slow], ["svc", "service.node", slow]],
      [
        ["app", "q", { kind: "async" }],
        ["q", "fn", { kind: "async" }],
        ["app", "svc", { kind: "async" }],
      ],
    );
    const r = costReport(d);
    expect(row(r, "q").notes).toContain("readersBehind");
    expect(row(r, "fn").notes).toContain("overloaded");
    expect(row(r, "svc").notes).toEqual([]);
    d.nodes[0].props = { ratePerSec: 0.5 };
    for (const id of ["q", "fn", "svc"]) expect(row(costReport(d), id).notes).not.toContain("overloaded");
    expect(row(costReport(d), "q").notes).not.toContain("readersBehind");
  });

  it("is said of a gateway and a store with a limit of their own", () => {
    const admission = (amount: number) => ({
      api: { quotas: [{ id: "q", unit: "requests", amount, windowMs: 1000, algorithm: "token-bucket" }] },
    });
    const limited = (limit: number) =>
      costReport(
        file(
          [source(10), ["gw", "aws.api-gateway", admission(limit)], ["db", "aws.dynamodb", admission(limit)]],
          [
            ["app", "gw"],
            ["app", "db"],
          ],
          planned("p3-w1"),
        ),
      );
    for (const id of ["gw", "db"]) {
      expect(row(limited(5), id).notes, id).toContain("overloaded");
      expect(row(limited(50), id).notes, id).not.toContain("overloaded");
    }
  });
});

describe("queues, topics and streams", () => {
  const queue = (stencil: string, reader: Record<string, unknown>, broker: Record<string, unknown> = {}) =>
    file(
      [source(10), ["q", stencil, broker], ["fn", "aws.lambda", { latencyMs: 100, ...reader }]],
      [
        ["app", "q", { kind: "async" }],
        ["q", "fn", { kind: "async" }],
      ],
    );

  it("bills three operations for a message: send, receive and delete", () => {
    const r = costReport(queue("aws.sqs", {}));
    expect(perSecond(r, "q", "operations")).toBeCloseTo(30, 9);
    expect(line(r, "q", "operations").terms.map((t) => t.kind)).toEqual(["sent", "received", "settled"]);
  });

  it("takes ten messages at a time: a tenth of the receives, deletes and invocations, the same work", () => {
    const r = costReport(queue("aws.sqs", { costInputs: { batch: 10, memoryMB: 1024 } }));
    expect(perSecond(r, "q", "operations")).toBeCloseTo(10 + 1 + 1, 9);
    expect(perSecond(r, "fn", "requests")).toBeCloseTo(1, 9);
    expect(perSecond(r, "fn", "gbSeconds")).toBeCloseTo(10 * 0.1, 9);
  });

  it("never receives more than the vendor's ten messages a call", () => {
    const r = costReport(queue("aws.sqs", { costInputs: { batch: 1000 } }));
    expect(perSecond(r, "q", "operations")).toBeCloseTo(12, 9);
    expect(perSecond(r, "fn", "requests")).toBeCloseTo(0.01, 9);
  });

  it("only batches what comes from a queue", () => {
    const d = queue("aws.sqs", { costInputs: { batch: 10 } });
    d.edges.push({ id: "direct", from: "app", to: "fn", kind: "sync" });
    const r = costReport(d);
    expect(perSecond(r, "fn", "requests")).toBeCloseTo(10 + 1, 9);
  });

  it("counts bigger messages once per 64 kB", () => {
    const r = costReport(queue("aws.sqs", {}, { messageKB: 100 }));
    expect(perSecond(r, "q", "operations")).toBeCloseTo(20 + 20 + 10, 9);
    expect(row(r, "q").notes).not.toContain("sizeAssumed");
    expect(row(costReport(queue("aws.sqs", {})), "q").notes).toContain("sizeAssumed");
  });

  it("counts failed deliveries again, and what reaches the dead-letter queue", () => {
    const d = queue("azure.service-bus.queue", { failureRate: 0.5 }, { maxDeliveryCount: 3 });
    d.nodes.push({ id: "dead", stencil: "azure.service-bus.queue", label: "dead", x: 0, y: 0 });
    d.edges.push({ id: "dlq", from: "q", to: "dead", kind: "async", props: { dlq: true } });
    const r = costReport(d);
    const deliveries = 1 + 0.5 + 0.25;
    expect(perSecond(r, "q", "operations")).toBeCloseTo(10 + 10 * deliveries * 2, 9);
    expect(perSecond(r, "fn", "requests")).toBeCloseTo(10 * deliveries, 9);
    expect(perSecond(r, "dead", "operations")).toBeCloseTo(10 * 0.125, 9);
    expect(row(r, "dead").notes).toContain("deadLetters");
  });

  it("says a message that always fails and is never dead-lettered has no steady number", () => {
    const d = { ...queue("aws.sqs", { failureRate: 1 }, { deadLetter: "redrive" }), ...planned("p4") };
    expect(line(costReport(d), "q", "operations")).toMatchObject({ unknown: "neverSettles" });
  });

  it("bills each subscription of a Service Bus topic, and only the publish of an SNS topic read by SQS", () => {
    const fan = (stencil: string, to: string) =>
      costReport(
        file(
          [source(10), ["t", stencil], ["a", to], ["b", to]],
          [
            ["app", "t", { kind: "async" }],
            ["t", "a", { kind: "async" }],
            ["t", "b", { kind: "async" }],
          ],
        ),
      );
    expect(perSecond(fan("azure.service-bus.topic", "service.node"), "t", "operations")).toBeCloseTo(10 + 20 + 20, 9);
    expect(row(fan("aws.sns", "aws.sqs"), "t").lines.map((l) => l.driver)).toEqual(["requests"]);
    expect(perSecond(fan("aws.sns", "service.node"), "t", "deliveries")).toBeCloseTo(20, 9);
  });

  it("shows messages taken at a time and billed parts as two factors", () => {
    const r = costReport(queue("aws.sqs", { costInputs: { batch: 10 } }, { messageKB: 100 }));
    const received = line(r, "q", "operations").terms.find((t) => t.kind === "received")!;
    // Ten of 100 kB are a million bytes: sixteen parts of 65,536.
    expect(received.steps.slice(2)).toEqual([
      { kind: "batch", value: 10 },
      { kind: "chunks", value: 16 },
    ]);
  });

  it.each(["aws.sns", "aws.eventbridge"])("%s hands a function one message at a time, whatever its batch", (topic) => {
    const r = costReport(queue(topic, { costInputs: { batch: 10 } }));
    expect(perSecond(r, "fn", "requests")).toBeCloseTo(10, 9);
  });

  it("bills a stream's shards whether or not anything flows", () => {
    const r = costReport(file([["k", "aws.kinesis", { partitions: 4 }]], []));
    expect(quantity(r, "k", "shardHours")).toBe(4 * MONTH_HOURS);
    expect(line(r, "k", "events").unknown).toBe("noTraffic");
  });

  it("needs a message size before it counts Pub/Sub's volume", () => {
    const at = (messageKB?: number) =>
      costReport(
        file(
          [source(10), ["t", "gcp.pubsub", { messageKB }], ["a", "service.node"]],
          [
            ["app", "t", { kind: "async" }],
            ["t", "a", { kind: "async" }],
          ],
        ),
      );
    expect(line(at(), "t", "tib").unknown).toBe("messageKB");
    expect(quantity(at(100), "t", "tib")).toBeCloseTo((2 * 10 * MONTH_SECONDS * 100_000) / 2 ** 40, 9);
  });
});

describe("instances and autoscaling", () => {
  // The public example's two fleets: a CPU policy with a minimum of one, and a queue policy that sleeps at zero.
  const props = (id: string) =>
    structuredClone(autoscalingBasics.nodes.find((n) => n.id === id)!.props) as Record<string, unknown>;
  const scaled = (id: string, rate: number, range: { minReplicas?: number; maxReplicas?: number } = {}) => {
    const p = props(id) as { autoscaling: { controller: object } };
    p.autoscaling.controller = {
      ...p.autoscaling.controller,
      ...range,
      ...(range.minReplicas ? { initialReplicas: range.minReplicas } : {}),
    };
    return file(
      [source(rate), ["render-requests", "kafka.topic", { partitions: 12 }], ["svc", "service.go", { ...p }]],
      [
        ["app", "render-requests", { kind: "async" }],
        ["render-requests", "svc", { kind: "async", props: { group: "renders" } }],
      ],
      planned("p3-a1"),
    );
  };
  const replicas = (d: DiagramFile) => quantity(costReport(d), "svc", "instanceHours")! / MONTH_HOURS;

  it("counts what autoscaling settles at, between its limits", () => {
    // 40 ms of CPU a message against 70% of 500 millicores: 35 messages a second need four.
    expect(replicas(scaled("image-workers", 35))).toBe(4);
    expect(replicas(scaled("image-workers", 1000))).toBe(6);
    expect(replicas(scaled("image-workers", 1, { minReplicas: 3 }))).toBe(3);
    expect(row(costReport(scaled("image-workers", 35)), "svc").notes).toEqual(["autoscaled"]);
    expect(row(costReport(scaled("image-workers", 1000)), "svc").notes).toEqual(["autoscaled"]);
  });

  it("follows a queue policy up from a minimum of zero", () => {
    expect(replicas(scaled("render-workers", 1))).toBe(1);
    expect(replicas(scaled("render-workers", 40))).toBe(3);
    expect(row(costReport(scaled("render-workers", 1)), "svc").notes).toEqual(["autoscaled", "scalesToZero"]);
  });

  it("scales to zero hours when nothing arrives, and says why", () => {
    const d = scaled("render-workers", 5);
    d.edges = [];
    expect(replicas(d)).toBe(0);
    expect(row(costReport(d), "svc").notes).toContain("scalesToZero");
  });

  it("counts CPU and memory hours once they're set", () => {
    const r = costReport(scaled("image-workers", 1, { minReplicas: 2 }));
    expect(quantity(r, "svc", "vcpuHours")).toBe(2 * MONTH_HOURS * 0.5);
    expect(quantity(r, "svc", "gbHours")).toBe(2 * MONTH_HOURS * 0.25);
  });
});

describe("saved simulations", () => {
  const d = file(
    [source(1), ["svc", "service.node", { replicas: 2 }], ["db", "aws.dynamodb"]],
    [
      ["app", "svc"],
      ["svc", "db"],
    ],
  );
  const constant = { kind: "constant", ratePerSec: 50, durationMs: 1000 } as const;

  it("follows a simulation's rates, multipliers and replicas", () => {
    const r = costReport(
      d,
      sim({
        traffic: [{ id: "t", node: "app", shape: constant }],
        multipliers: { traffic: 2 },
        setup: { props: { svc: { replicas: 5 } } },
      }),
    );
    expect(quantity(r, "svc", "instanceHours")).toBe(5 * MONTH_HOURS);
    expect(perSecond(r, "db", "operations")).toBeCloseTo(100, 9);
    expect(r.shaped).toBe(false);
  });

  it("multiplies databases and balancers as it does services", () => {
    const all = file(
      ["service.node", "aws.aurora", "load-balancer"].map((stencil, i): N => ["n" + i, stencil, { replicas: 2 }]),
      [],
    );
    const r = costReport(all, sim({ multipliers: { capacity: 3 } }));
    expect(r.rows.map((x) => quantity(r, x.id, "instanceHours"))).toEqual(all.nodes.map(() => 6 * MONTH_HOURS));
  });

  it("keeps a component's other cost inputs when it changes one", () => {
    const prices = {
      for: "aws.lambda",
      currency: "EUR",
      asOf: "2026-12-24",
      drivers: { requests: { price: 1, per: 1 } },
    };
    const fn = file(
      [source(10), ["q", "aws.sqs"], ["fn", "aws.lambda", { costInputs: { memoryMB: 512, batch: 5, prices } }]],
      [
        ["app", "q", { kind: "async" }],
        ["q", "fn", { kind: "async" }],
      ],
    );
    const r = costReport(fn, sim({ setup: { props: { fn: { costInputs: { memoryMB: 1024 } } } } }));
    expect(row(r, "fn").inputs).toEqual({ memoryMB: 1024, batch: 5, prices });
    // Free play's own rates: a simulation without traffic.
    expect(perSecond(r, "fn", "requests")).toBeCloseTo(2, 9);
    expect(line(r, "fn", "requests").from).toBe("own");
  });

  it("reads a spike as its base, a ramp as where it ends and a burst as nothing steady", () => {
    expect(steadyRate({ kind: "spike", baseRate: 5, peakRate: 500, atMs: 0, peakMs: 10, durationMs: 100 })).toBe(5);
    expect(steadyRate({ kind: "ramp", startRate: 1, stages: [{ targetRate: 9, durationMs: 10 }] })).toBe(9);
    expect(steadyRate({ kind: "burst", count: 100, spreadMs: 10 })).toBe(0);
    const burst = sim({ traffic: [{ id: "t", node: "app", shape: { kind: "burst", count: 100, spreadMs: 10 } }] });
    const r = costReport(d, burst);
    expect(r).toMatchObject({ shaped: true, traffic: false });
    expect(line(r, "db", "operations").unknown).toBe("noTraffic");
  });

  it("counts everything up, whatever a simulation breaks", () => {
    const traffic = [{ id: "t", node: "app", shape: constant }];
    const r = costReport(d, sim({ traffic, setup: { status: { svc: "down" } } }));
    expect(perSecond(r, "db", "operations")).toBeCloseTo(50, 9);
  });
});

describe("prices", () => {
  const dated = { currency: "EUR", asOf: "2026-12-24" };
  const gateways = (extra: Partial<DiagramFile>, own?: Record<string, unknown>) =>
    file(
      [source(10), ["a", "aws.api-gateway"], ["b", "aws.api-gateway", own ? { costInputs: { prices: own } } : {}]],
      [
        ["app", "a"],
        ["app", "b"],
      ],
      extra,
    );
  const price = (value: number) => ({ requests: { price: value, per: 1_000_000 } });
  const month = (10 * MONTH_SECONDS) / 1_000_000;

  it("has no money at all until a price is typed", () => {
    const r = costReport(gateways({}));
    expect(r).toMatchObject({ missing: 2 });
    expect(r.total).toBeUndefined();
    expect(r.currency).toBeUndefined();
  });

  it("prices every component of a kind with one price", () => {
    const r = costReport(gateways({ prices: { ...dated, stencils: { "aws.api-gateway": price(2) } } }));
    expect(r).toMatchObject({ currency: "EUR", asOf: "2026-12-24", missing: 0 });
    expect(r.total).toBeCloseTo(2 * month * 2, 6);
  });

  it("tells a price of 0 from no price", () => {
    const free = costReport(gateways({ prices: { ...dated, stencils: { "aws.api-gateway": price(0) } } }));
    expect(free).toMatchObject({ total: 0, missing: 0 });
    expect(row(free, "a").cost).toBe(0);
    const none = costReport(gateways({ prices: { ...dated, stencils: { "aws.sqs": price(0) } } }));
    expect(none.total).toBeUndefined();
    expect(none.missing).toBe(2);
  });

  it("uses a price's own unit, whatever this version quotes", () => {
    const per = { requests: { price: 2, per: 1000 } };
    const r = costReport(gateways({ prices: { ...dated, stencils: { "aws.api-gateway": per } } }));
    expect(row(r, "a").cost).toBeCloseTo(month * 1000 * 2, 6);
  });

  it("lets one component have its own price, and dates the total by the oldest price in it", () => {
    const own = { for: "aws.api-gateway", currency: "EUR", asOf: "2025-01-31", drivers: price(5) };
    const r = costReport(gateways({ prices: { ...dated, stencils: { "aws.api-gateway": price(2) } } }, own));
    expect(r.total).toBeCloseTo(month * 7, 6);
    expect(r.asOf).toBe("2025-01-31");
    expect(line(r, "b", "requests").from).toBe("own");
  });

  it("never adds two currencies: a pasted card's prices stay out of the total", () => {
    const own = { for: "aws.api-gateway", currency: "USD", asOf: "2026-01-31", drivers: price(5) };
    const r = costReport(gateways({ prices: { ...dated, stencils: { "aws.api-gateway": price(2) } } }, own));
    expect(r.total).toBeCloseTo(month * 2, 6);
    expect(r).toMatchObject({ currency: "EUR", missing: 0, foreign: 1, asOf: "2026-12-24" });
    expect(row(r, "b")).toMatchObject({ currency: "USD" });
    expect(row(r, "b").cost).toBeCloseTo(month * 5, 6);
  });

  it("ignores a component's own price once it's another kind of component", () => {
    const own = { for: "aws.sqs", currency: "EUR", asOf: "2026-01-31", drivers: price(5) };
    const r = costReport(gateways({ prices: { ...dated, stencils: { "aws.api-gateway": price(2) } } }, own));
    expect(row(r, "b").stale).toEqual(own);
    expect(row(r, "b").cost).toBeCloseTo(month * 2, 6);
  });

  it("counts a component with only some of its prices as missing", () => {
    const d = file([source(10), ["fn", "aws.lambda", { costInputs: { memoryMB: 128 } }]], [["app", "fn"]], {
      prices: { ...dated, stencils: { "aws.lambda": price(1) } },
    });
    expect(costReport(d)).toMatchObject({ missing: 1 });
    expect(costReport(d).total).toBeCloseTo(month, 6);
  });
});

const examples = import.meta.glob<unknown>("../examples/*.json", { eager: true, import: "default" });
describe("every public example", () => {
  it.each(Object.entries(examples))("adds up in %s", (_, json) => {
    const parsed = validateDiagram(structuredClone(json));
    if (!parsed.ok) throw new Error(parsed.error);
    const d = parsed.diagram;
    for (const s of [undefined, ...(d.simulations ?? [])]) {
      const r = costReport(d, s);
      expect(r.rows.length + r.notCounted.length).toBe(d.nodes.length);
      for (const { lines, notes, id, inputs } of r.rows) {
        expect(lines.length, id).toBeGreaterThan(0);
        for (const l of lines) {
          if (l.quantity === undefined) {
            expect(l.unknown, `${id} ${l.driver}`).toBeDefined();
            continue;
          }
          expect(Number.isFinite(l.quantity), id).toBe(true);
          expect(l.terms.length, id).toBeGreaterThan(0);
          expect(l.terms.reduce((sum, t) => sum + termValue(t), 0)).toBeCloseTo(l.quantity, 3);
          if (l.quantity === 0 && inputs.writePercent === undefined) expect(notes).toContain("scalesToZero");
        }
      }
    }
  });
});

describe("the rules table in planning-model.md", () => {
  const doc = fs.readFileSync("docs/research/planning-model.md", "utf8");
  it.each(RULED_STENCILS)("lists %s with its source and the day it was read", (id) => {
    const row = doc.split("\n").find((l) => l.startsWith("|") && l.split("|")[1].includes("`" + id + "`"));
    expect(row).toBeDefined();
    const { source } = costRule(id)!;
    if (source) expect(row).toContain(`(${source})`);
    expect(doc).toContain(`**${RULES_READ}**`);
  });
});
