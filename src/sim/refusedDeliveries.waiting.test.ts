import { describe, expect, it, vi } from "vitest";
import { kedaLesson } from "../model/autoscalingLessons";
import type { DiagramFile, PlanningModel } from "../model/types";
import { design, engine, quota, real, type Props } from "../test/waitingDesigns";
import { analyzeCapacity } from "./capacity";

// Who waits for whom in front of a managed component (planning p4-w3): what is paused or short of room keeps its
// place, what can never fit is refused, and one endpoint or function doesn't hold up another.

/** How many pieces of work can have replicas' processors at once, over the whole design. */
const parts = vi.hoisted(() => ({ most: 20_000 }));
vi.mock("./resourceWork", async (original) => ({
  ...(await original<typeof import("./resourceWork")>()),
  get MAX_CPU_PARTS() {
    return parts.most;
  },
}));

const RESOURCES = {
  preset: "custom",
  presetRevision: "1",
  cpuMsPerMessage: 50,
  cpuRequestMilli: 100,
  cpuLimitMilli: 1000,
  baselineMemoryMiB: 32,
  memoryMiBPerMessage: 1,
  startup: { delayMs: 0, jitterFraction: 0 },
  terminationGraceMs: 1000,
};

describe("a delivery that can't start yet", () => {
  const travel = { travelMs: 100 };
  it("keeps its place, whole and uncharged, when it arrives at a paused function", () => {
    const sim = engine(
      design({ broker: ["aws.sqs"], target: ["aws.lambda", { scaling: "fixed", concurrency: 3, latencyMs: 100 }] }, [
        ["broker", "target", travel],
      ]),
      10,
    );
    sim.inject("broker", 1);
    sim.step(50);
    sim.setNodeStatus("target", "paused");
    sim.step(200);
    sim.setNodeStatus("target", "up");
    sim.step(30_000);
    expect(real(sim).target.processed).toBeCloseTo(10, 6);
    expect(sim.snapshot().inSystem).toBe(0);
  });

  it("spends no rate budget and no delivery while the API is paused", () => {
    const sim = engine(
      design(
        {
          broker: ["rabbitmq.queue", { maxDeliveryCount: 1 }],
          target: ["generic.external-api", { api: { quotas: [quota(2)] } }],
        },
        [["broker", "target", travel]],
      ),
    );
    sim.inject("broker", 5);
    sim.step(50);
    sim.setNodeStatus("target", "paused");
    sim.step(5000);
    expect(real(sim).target.rejected ?? 0).toBe(0);
  });

  it("keeps its place, whole and uncharged, until a replica has started", () => {
    // Its workers follow the other queue, and are gone when this one's messages arrive.
    const autoscaling = kedaLesson("rabbitmq", { node: "work" });
    const { controller } = autoscaling;
    Object.assign(controller, { pollingMs: 1000, cooldownMs: 1000 });
    if (controller.kind === "keda") controller.settings.down.stabilizationMs = 0;
    const sim = engine(
      design(
        {
          work: ["rabbitmq.queue"],
          broker: ["rabbitmq.queue", { maxDeliveryCount: 1 }],
          target: [
            "generic.service",
            {
              latencyMs: 100,
              concurrency: 5,
              api: { maxInFlight: 8, quotas: [quota(5)] },
              resources: { ...RESOURCES, startup: { delayMs: 1000, jitterFraction: 0 } },
              autoscaling,
            },
          ],
        },
        [
          ["work", "target"],
          ["broker", "target", { travelMs: 30_000 }],
        ],
      ),
      10,
    );
    sim.inject("work", 1);
    sim.step(1500);
    sim.inject("broker", 1);
    sim.step(30_500);
    const { rejected } = real(sim).target;
    expect(sim.snapshot().nodes.target.fleet).toMatchObject({ ready: 0 });
    expect(real(sim).target.backlog).toBeGreaterThanOrEqual(10);
    sim.step(5000);
    expect(real(sim).target.rejected).toBe(rejected);
    expect(real(sim).broker.dropped).toBe(0);
  });

  it("keeps its place, whole and uncharged, while no processor can be handed to it", () => {
    parts.most = 1;
    const sim = engine(
      design(
        {
          broker: ["rabbitmq.queue", { maxDeliveryCount: 1 }],
          target: [
            "generic.service",
            {
              latencyMs: 1000,
              concurrency: 5,
              replicas: 4,
              api: { maxInFlight: 15, quotas: [quota(10)] },
              resources: RESOURCES,
            },
          ],
        },
        [["broker", "target"]],
      ),
      10,
    );
    sim.inject("broker", 2);
    sim.step(500);
    expect(real(sim).target).toMatchObject({ inFlight: 10, backlog: 10, rejected: 0 });
    sim.step(10_000);
    parts.most = 20_000;
    expect(real(sim).target).toMatchObject({ processed: 20, rejected: 0 });
    expect(sim.snapshot().inSystem).toBe(0);
  });

  it("is refused only in part when it waited for a replica and the budget covers some of it", () => {
    const sim = engine(
      design(
        {
          broker: ["rabbitmq.queue", { maxDeliveryCount: 1 }],
          target: [
            "generic.service",
            {
              latencyMs: 100,
              concurrency: 5,
              replicas: 2,
              api: { quotas: [quota(14, { windowMs: 10_000 })] },
              resources: RESOURCES,
            },
          ],
        },
        [["broker", "target"]],
      ),
      10,
    );
    sim.inject("broker", 2);
    sim.step(5000);
    const { target, broker } = real(sim);
    expect(target.processed + broker.dropped).toBeCloseTo(20, 6);
    expect(target.processed).toBeGreaterThanOrEqual(14);
    expect(target.processed).toBeLessThan(16);
  });

  it("lets a request that already has its call go first after a pause", () => {
    const sim = engine(
      design(
        {
          client: ["client.browser", { ratePerSec: 0 }],
          broker: ["aws.sqs"],
          api: ["generic.external-api", { latencyMs: 100, api: { maxInFlight: 1 } }],
        },
        [
          ["broker", "api", { travelMs: 100 }],
          ["client", "api", { travelMs: 300 }],
        ],
      ),
    );
    sim.inject("broker", 1);
    sim.inject("client", 1);
    sim.step(50);
    sim.setNodeStatus("api", "paused");
    sim.step(1000);
    sim.setNodeStatus("api", "up");
    sim.step(5000);
    expect(real(sim).api.processed).toBe(2);
    expect(sim.snapshot().inSystem).toBe(0);
  });
});

describe("a request larger than a full rate budget", () => {
  const api = {
    quotas: [quota(50, { id: "tpm", unit: "tokens" })],
    costPerRequest: { tokens: 100 },
  };
  it("is refused by a log's reader, which goes on to the next record", () => {
    const sim = engine(
      design({ broker: ["kafka.topic", { partitions: 1, maxDeliveryCount: 3 }], target: ["openai", { api }] }, [
        ["broker", "target"],
      ]),
    );
    sim.inject("broker", 2);
    sim.step(60_000);
    const { target, broker } = real(sim);
    expect(target.processed).toBe(0);
    expect(target.rejected).toBe(6);
    expect(broker.dropped).toBe(2);
    expect(sim.snapshot().inSystem).toBe(0);
  });
});

describe("one doesn't hold up another", () => {
  it("a full endpoint and one with free calls", () => {
    const endpoints = [
      { id: "slow", method: "POST", path: "/p1", behaviour: { maxInFlight: 1, latencyMs: 10_000 } },
      { id: "fast", method: "POST", path: "/p2", behaviour: { maxInFlight: 10, latencyMs: 100 } },
    ];
    for (const broker of ["aws.sqs", "kafka.topic"]) {
      const sim = engine(
        design({ q1: [broker], q2: [broker], api: ["generic.external-api", { api: { maxInFlight: 20 }, endpoints }] }, [
          ["q1", "api", { endpointId: "slow" }],
          ["q2", "api", { endpointId: "fast" }],
        ]),
      );
      sim.inject("q1", 3);
      sim.step(1000);
      sim.inject("q2", 10);
      sim.step(3000);
      expect(real(sim).api.processed).toBe(10);
    }
  });

  it("a small endpoint's queue beside a larger, busy one", () => {
    const endpoints = [
      { id: "large", method: "POST", path: "/p1", behaviour: { maxInFlight: 20, latencyMs: 20_000 } },
      { id: "small", method: "POST", path: "/p2", behaviour: { maxInFlight: 1, latencyMs: 100 } },
    ];
    const sim = engine(
      design(
        { q1: ["aws.sqs"], q2: ["aws.sqs"], api: ["generic.external-api", { api: { maxInFlight: 30 }, endpoints }] },
        [
          ["q1", "api", { endpointId: "large" }],
          ["q2", "api", { endpointId: "small" }],
        ],
      ),
    );
    sim.inject("q1", 60);
    sim.step(1000);
    sim.inject("q2", 10);
    sim.step(5000);
    expect(real(sim).api.processed).toBe(10);
  });

  it.each([1, 10])("two functions that share an account's calls (scale %i)", (scale) => {
    const f: [string, Props] = ["aws.lambda", { scaling: "auto", latencyMs: 100 }];
    const sim = engine(
      design(
        { q1: ["aws.sqs"], q2: ["aws.sqs"], f1: f, f2: f },
        [
          ["q1", "f1"],
          ["q2", "f2"],
        ],
        { sharedAllocations: [{ id: "lambda-account-region", maxInFlight: 5 }] },
      ),
      scale,
    );
    sim.inject("q1", 1000 / scale);
    sim.step(500);
    sim.inject("q2", 1000 / scale);
    const before = real(sim).f1.processed;
    sim.step(10_000);
    const { f1, f2 } = real(sim);
    expect(f1.processed - before + f2.processed).toBeGreaterThan(450);
    expect(Math.min(f1.processed - before, f2.processed)).toBeGreaterThan(200);
  });
});

describe("one rate limit for two APIs", () => {
  const shared = { sharedQuotas: [quota(10, { id: "sq" })] };
  const api: [string, Props] = [
    "generic.external-api",
    { latencyMs: 50, api: { maxInFlight: 10, quotas: [quota(10, { sharedGroup: "sq" })] } },
  ];
  const edges: Parameters<typeof design>[1] = [
    ["q1", "a1"],
    ["q2", "a2"],
  ];
  it.each([1, 10])("lets both read their logs, at scale %i", (scale) => {
    const log: [string, Props] = ["kafka.topic", { partitions: 2 }];
    const sim = engine(design({ q1: log, a1: api, q2: log, a2: api }, edges, shared), scale);
    sim.inject("q1", 200 / scale);
    sim.step(200);
    sim.inject("q2", 200 / scale);
    sim.step(10_000);
    const { a1, a2 } = real(sim);
    expect(a1.processed + a2.processed).toBeGreaterThan(95);
    expect(Math.min(a1.processed, a2.processed)).toBeGreaterThan(40);
  });

  it.each([1, 10])("lets both take from their queues, at scale %i", (scale) => {
    const queue: [string, Props] = ["aws.sqs", { redeliveryMs: 200, maxDeliveryCount: 3 }];
    const source: [string, Props] = ["client.browser", { ratePerSec: 10 }];
    const d = design(
      { s1: source, s2: source, q1: queue, a1: api, q2: queue, a2: api },
      [["s1", "q1"], ["s2", "q2"], ...edges],
      shared,
    );
    const sim = engine(d, scale);
    sim.setTraffic(true);
    sim.step(30_000);
    const { a1, a2 } = real(sim);
    expect(a1.processed + a2.processed).toBeGreaterThan(270);
    expect(Math.min(a1.processed, a2.processed)).toBeGreaterThan(110);
  });

  // A refused message is away until it's delivered again: the budget keeps its share, which others would take.
  it.each([
    ["a log that always waits", "kafka.topic", 200, 1],
    ["a log that always waits", "kafka.topic", 200, 10],
    ["a busier queue, with the usual visibility timeout", "aws.sqs", 30_000, 1],
    ["a busier queue, with the usual visibility timeout", "aws.sqs", 30_000, 10],
  ])("lets a queue take its share beside %s (%s, %i ms, scale %i)", (_, broker, redeliveryMs, scale) => {
    const sim = engine(
      design(
        {
          s1: ["client.browser", { ratePerSec: 30 }],
          s2: ["client.browser", { ratePerSec: 10 }],
          q1: [broker, { redeliveryMs }],
          a1: api,
          q2: ["aws.sqs", { redeliveryMs }],
          a2: api,
        },
        [["s1", "q1"], ["s2", "q2"], ...edges],
        shared,
      ),
      scale,
    );
    sim.setTraffic(true);
    sim.step(60_000);
    const { a1, a2 } = real(sim);
    expect(a1.processed + a2.processed).toBeGreaterThan(580);
    expect(Math.min(a1.processed, a2.processed)).toBeGreaterThan(180);
  });
});

it.each(["kafka.topic", "straight"])("one short of calls keeps no rate budget from the other (%s)", (broker) => {
  const api = (over: Props): Props => ({ api: { quotas: [quota(10, { sharedGroup: "sq" })], ...over } });
  const straight = broker === "straight";
  const d = design(
    {
      q: [straight ? "generic.service" : broker, straight ? { latencyMs: 0 } : {}],
      slow: ["generic.external-api", { latencyMs: 300_000, ...api({ maxInFlight: 1 }) }],
      q2: ["aws.sqs"],
      quick: ["generic.external-api", { latencyMs: 20, ...api({}) }],
    },
    [
      ["q", "slow"],
      ["q2", "quick"],
    ],
    { sharedQuotas: [quota(10, { id: "sq" })] },
  );
  const sim = engine(d);
  // Its one call is busy for minutes, so what else it's sent lacks a call, not budget.
  sim.inject("q", 5);
  sim.step(2000);
  sim.inject("q", 1);
  sim.step(300);
  sim.inject("q2", 10);
  sim.step(1000);
  expect(real(sim).quick).toMatchObject({ processed: 10, rejected: 0 });
});

it("a checkpoint keeps whose turn it is, and what a budget set aside", () => {
  const api = { latencyMs: 50, api: { quotas: [quota(10, { sharedGroup: "sq" })] } };
  const d = design(
    {
      s1: ["client.browser", { ratePerSec: 20 }],
      q1: ["aws.sqs", { redeliveryMs: 700 }],
      a1: ["generic.external-api", api],
      s2: ["client.browser", { ratePerSec: 9 }],
      q2: ["kafka.topic"],
      a2: ["generic.external-api", api],
    },
    [
      ["s1", "q1"],
      ["q1", "a1"],
      ["s2", "q2"],
      ["q2", "a2"],
    ],
    { sharedQuotas: [quota(10, { id: "sq" })] },
  );
  const sim = engine(d, 3);
  sim.setTraffic(true);
  sim.step(7310);
  const saved = sim.checkpoint();
  sim.step(9000);
  const straight = sim.snapshot().nodes;
  sim.restore(saved);
  sim.step(9000);
  expect(sim.snapshot().nodes).toEqual(straight);
});

describe("a log that loses partitions", () => {
  it.each([1, 10])("gives the new owner what the last one hadn't started (scale %i)", (scale) => {
    for (const reader of ["generic.service", "aws.lambda"]) {
      const f: [string, Props] = [reader, { latencyMs: 100, concurrency: 2 }];
      const sim = engine(
        design({ log: ["kafka.topic", { partitions: 3 }], r1: f, r2: f }, [
          ["log", "r1", { group: "g" }],
          ["log", "r2", { group: "g" }],
        ]),
        scale,
      );
      sim.inject("log", 60);
      sim.step(700);
      sim.setNodeProps("log", { partitions: 1 });
      sim.step(350_000);
      const { r1, r2 } = real(sim);
      expect(r1.processed + r2.processed).toBeCloseTo(60 * scale, 6);
      expect(sim.snapshot().inSystem).toBe(0);
    }
  });
});

it("an API takes what its budget covers of a dot after the scale is lowered", () => {
  const sim = engine(
    design(
      {
        broker: ["rabbitmq.queue", { redeliveryMs: 500, maxDeliveryCount: 3 }],
        target: ["generic.external-api", { latencyMs: 500, api: { maxInFlight: 6, quotas: [quota(5)] } }],
      },
      [["broker", "target", { travelMs: 100 }]],
    ),
    10,
  );
  sim.inject("broker", 1);
  sim.step(50);
  sim.setScale(1);
  sim.step(10_000);
  const { target, broker } = sim.snapshot().nodes;
  expect(broker.dropped).toBe(0);
  expect(target.processed).toBe(10);
  expect(sim.snapshot().inSystem).toBe(0);
});

describe("Show capacity says what playback does", () => {
  const run = (d: DiagramFile) => {
    const sim = engine(d);
    sim.setTraffic(true);
    sim.step(30_000);
    return { plan: analyzeCapacity(d).nodes, played: real(sim) };
  };
  it.each<[string, Props, Props, Partial<PlanningModel>?]>([
    [
      "an endpoint's",
      {
        api: { maxInFlight: 50, quotas: [quota(100)] },
        endpoints: [{ id: "ep1", method: "POST", path: "/p3", behaviour: { maxInFlight: 2 } }],
      },
      { endpointId: "ep1" },
    ],
    [
      "an account's",
      { api: { sharedConcurrency: "acct", maxInFlight: 50, quotas: [quota(100)] } },
      {},
      { sharedAllocations: [{ id: "acct", maxInFlight: 2 }] },
    ],
  ])("%s limit on calls makes messages wait, whatever its rate limit", (_, props, edge, shared) => {
    const { plan, played } = run(
      design(
        {
          src: ["client.browser", { ratePerSec: 20 }],
          q: ["aws.sqs"],
          api: ["generic.external-api", { latencyMs: 250, ...props }],
        },
        [
          ["src", "q"],
          ["q", "api", edge],
        ],
        shared,
      ),
    );
    expect(played.api.rejected ?? 0).toBe(0);
    expect(played.q.backlog).toBeGreaterThan(200);
    expect(plan.api.capacity).toBeCloseTo(8, 6);
    expect(plan.q.capacity).toBeCloseTo(8, 6);
    expect(plan.api.queued).toBe(true);
  });

  it.each(["aws.sqs", "kafka.topic"])("an endpoint that isn't there refuses what %s delivers", (broker) => {
    const { plan, played } = run(
      design(
        {
          src: ["client.browser", { ratePerSec: 10 }],
          q: [broker, { redeliveryMs: 100, maxDeliveryCount: 2 }],
          api: [
            "generic.external-api",
            { api: { maxInFlight: 10 }, endpoints: [{ id: "real", method: "POST", path: "/p4" }] },
          ],
        },
        [
          ["src", "q"],
          ["q", "api", { endpointId: "gone" }],
        ],
      ),
    );
    expect(played.api.processed).toBe(0);
    expect(played.api.rejected).toBeGreaterThan(100);
    expect(plan.api.queued).toBeFalsy();
  });

  it("a log's reader is as quick as the endpoint it calls", () => {
    const { plan, played } = run(
      design(
        {
          src: ["client.browser", { ratePerSec: 30 }],
          q: ["kafka.topic", { partitions: 3 }],
          api: [
            "generic.external-api",
            {
              latencyMs: 250,
              api: {},
              endpoints: [{ id: "fast", method: "POST", path: "/p5", behaviour: { latencyMs: 50 } }],
            },
          ],
        },
        [
          ["src", "q"],
          ["q", "api", { endpointId: "fast" }],
        ],
      ),
    );
    expect(played.api.processed).toBeGreaterThan(850);
    expect(plan.q.capacity).toBeCloseTo(60, 6);
    expect(plan.api.laneRate).toBeCloseTo(60, 6);
  });
});
