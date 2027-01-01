import type { DiagramFile, TrafficShape } from "../model/types";
import { edge, fast, node } from "./outages";

// Small diagrams on which an outage's moments are easy to get wrong: each once made the drill sheet say something untrue.

const file = (
  nodes: DiagramFile["nodes"],
  edges: DiagramFile["edges"],
  over: Partial<DiagramFile> = {},
): DiagramFile => ({
  format: "diagrams/v1",
  title: "T",
  planning: { revision: "p3-w2" },
  nodes,
  edges,
  ...over,
});
const client = (id: string, ratePerSec: number) => node(id, "client.browser", { ratePerSec });
const service = (id: string, props = {}) => node(id, "service.node", { ...fast, ...props });
const constant = (ratePerSec: number, durationMs = 30_000): TrafficShape => ({
  kind: "constant",
  ratePerSec,
  durationMs,
});
type Simulation = NonNullable<DiagramFile["simulations"]>[number];
/** A saved simulation "s" with traffic by source. */
const playing = (shapes: Record<string, TrafficShape>, over: Partial<Simulation> = {}) => ({
  simulations: [
    {
      id: "s",
      title: "Quiet hour",
      seed: 1,
      durationMs: 30_000,
      traffic: Object.entries(shapes).map(([id, shape]) => ({ id, node: id, shape })),
      ...over,
    },
  ],
});

/** What a worker catches up on is more than the mail service's limit lets through: that turns some away once it's back. */
export const quota = file(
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
  { planning: { revision: "p3" } },
);

/** Everything arrives in the end when the worker is down, and something else loses messages all the time. */
export const lossy = file(
  [
    client("web", 10),
    node("queue", "aws.sqs"),
    service("worker", { latencyMs: 50, concurrency: 1 }),
    client("other", 4),
    service("flaky", { failureRate: 0.3 }),
  ],
  [edge("web", "queue", "async"), edge("queue", "worker", "async"), edge("other", "flaky", "async")],
  playing(
    { web: constant(10), other: constant(4) },
    {
      expectations: [
        {
          id: "e",
          label: "The queue stays short",
          metric: { node: "queue", field: "backlog" },
          op: "<",
          value: 20,
          when: "always",
        },
      ],
    },
  ),
);

/** One of the two sends nothing any more by the time of the outage. */
export const quiet = file(
  [client("busy", 3), client("done", 1), service("api")],
  [edge("busy", "api", "async"), edge("done", "api", "async")],
  playing({ busy: constant(3), done: constant(1, 2000) }),
);

/** More callers than a list names. */
export const many = (count = 8, label = (i: number) => `Client ${i + 1}`): DiagramFile => {
  const ids = Array.from({ length: count }, (_, i) => `client${i}`);
  return file(
    [...ids.map((id, i) => ({ ...client(id, 2), label: label(i) })), service("api")],
    ids.map((id) => edge(id, "api")),
  );
};

/** Nothing but what its timeline starts. */
export const injected = file(
  [client("web", 3), service("api")],
  [edge("web", "api", "async")],
  playing({}, { timeline: [{ atMs: 6000, action: { do: "inject", node: "web", count: 50, spreadMs: 5000 } }] }),
);

/** A boundary with a source in it, which keeps going, and somebody who is never in trouble. */
export const east = file(
  [
    { ...client("web", 5), group: "east" },
    { ...service("api"), group: "east" },
    { ...service("stock"), group: "east" },
    service("west"),
  ],
  [edge("web", "api"), edge("api", "stock"), edge("web", "west")],
  { groups: [{ id: "east", label: "East", x: 0, y: 0, width: 9, height: 9 }] },
);

// The six of the second review. Each had one wrong answer, and runs 30 s.

/** More at the very start than the service takes: it turns some away before the run has begun. */
export const atOnce = file(
  [client("web", 1), service("worker", { concurrency: 1, latencyMs: 200, queue: { limit: 1 } })],
  [edge("web", "worker", "async")],
  {
    planning: { revision: "p4-w3" },
    ...playing({ web: constant(1) }, { timeline: [{ atMs: 0, action: { do: "inject", node: "worker", count: 20 } }] }),
  },
);

/** A worker that fails: what it couldn't try during the outage is set aside after it. */
export const lateDead = file(
  [
    client("web", 3),
    node("queue", "azure.service-bus.queue", { maxDeliveryCount: 2 }),
    service("worker", { failureRate: 0.45 }),
  ],
  [edge("web", "queue", "async"), edge("queue", "worker", "async")],
  { planning: { revision: "p3" }, ...playing({ web: constant(3) }, { seed: 704 }) },
);

/** All is lost either way: in the service, or before it gets there. */
export const moved = file(
  [client("web", 5), service("api"), service("broken", { failureRate: 1 })],
  [edge("web", "api", "async"), edge("api", "broken", "async")],
  playing({ web: constant(5) }),
);

/** Calls that are turned away, tried again and answered from a fallback all the time. */
export const busy = file(
  [client("web", 12), service("api"), service("stock", { concurrency: 1, latencyMs: 250, queue: { limit: 3 } })],
  [
    edge("web", "api"),
    edge("api", "stock", "sync", {
      caller: {
        deadlineMs: 1200,
        retry: { maxAttempts: 3, backoffMs: 50, strategy: "fixed", retryOn: ["throttled", "transient", "timeout"] },
        fallback: { latencyMs: 0 },
      },
    }),
  ],
  { planning: { revision: "p4-w3" }, ...playing({ web: constant(12) }, { seed: 703 }) },
);

/** A breaker that is open most of the time, and opens at other moments after the outage. */
export const breaker = file(
  [client("web", 3), service("api"), service("broken", { failureRate: 1 })],
  [
    edge("web", "api"),
    edge("api", "broken", "sync", {
      caller: { deadlineMs: 150, breaker: { minimumCalls: 3, openMs: 12_000 }, fallback: { latencyMs: 0 } },
    }),
  ],
  { planning: { revision: "p4-w3" }, ...playing({ web: constant(3) }, { seed: 715 }) },
);

/** Two minutes of traffic, of which a sweep plays one: 101 messages that take until 1:46. */
export const cutOff = file(
  [client("web", 3), service("api")],
  [edge("web", "api", "async")],
  playing(
    {},
    {
      durationMs: 120_000,
      timeline: [{ atMs: 6000, action: { do: "inject", node: "web", count: 101, spreadMs: 100_000 } }],
    },
  ),
);

/** It can do 40 a second of the 36 that come: the 360 that wait take longer than the simulation does. */
export const neverBack = file(
  [client("web", 36), node("queue", "aws.sqs"), service("worker", { latencyMs: 50, concurrency: 2, replicas: 1 })],
  [edge("web", "queue", "async"), edge("queue", "worker", "async")],
);

// Those of the third review, one wrong answer each.

/** A queue that sets half of them aside, and is down itself: the same ones, some seconds later. */
export const queueDown = file(
  [
    client("web", 8),
    node("bus", "azure.service-bus.queue", { maxDeliveryCount: 2 }),
    service("api", { failureRate: 0.45 }),
  ],
  [edge("web", "bus", "async"), edge("bus", "api", "async")],
  { planning: { revision: "p4-w4" }, ...playing({ web: constant(8) }, { seed: 8750 }) },
);

/** A worker that comes back with all at once for an API that handles two at a time: that is over within a second. */
export const shortPeak = file(
  [
    client("web", 10),
    node("queue", "aws.sqs"),
    service("worker", { concurrency: 200, jitter: 0 }),
    service("api", { concurrency: 2, jitter: 0 }),
  ],
  [edge("web", "queue", "async"), edge("queue", "worker", "async"), edge("worker", "api", "async")],
  {
    planning: { revision: "p4-w4" },
    ...playing(
      { web: constant(10, 20_000) },
      {
        expectations: [
          {
            id: "x",
            label: "Few wait",
            metric: { node: "api", field: "backlog" },
            op: "<=",
            value: 50,
            when: "always",
          },
        ],
      },
    ),
  },
);

/** Answers get slow in the last half second of the outage. */
export const slowAtLast = file(
  [client("web", 10), service("api", { concurrency: 200, jitter: 0 }), node("db", "postgres")],
  [edge("web", "api"), edge("web", "db", "async")],
  {
    planning: { revision: "p4-w4" },
    ...playing(
      { web: constant(10) },
      {
        timeline: [
          { atMs: 14_500, action: { do: "props", node: "api", props: { latencyMs: 200 } } },
          { atMs: 14_600, action: { do: "inject", node: "web", count: 20 } },
        ],
      },
    ),
  },
);

/** A breaker that hardly anybody calls after the outage: once in vain, then all is well until the end. */
export const fewCalls = file(
  [client("web", 10), service("api"), node("db", "postgres")],
  [
    edge("web", "api"),
    edge("api", "db", "sync", { caller: { deadlineMs: 500, breaker: { minimumCalls: 3, openMs: 14_500 } } }),
  ],
  {
    planning: { revision: "p4-w4" },
    ...playing(
      { web: constant(10, 10_000) },
      {
        timeline: [
          { atMs: 23_500, action: { do: "inject", node: "web", count: 1 } },
          { atMs: 25_500, action: { do: "inject", node: "web", count: 35, spreadMs: 3500 } },
        ],
      },
    ),
  },
);

/** As `cutOff`, and 50 more in the last moment that is played, and some just after it. */
export const atTheEnd = file(
  [client("web", 3), service("api")],
  [edge("web", "api", "async")],
  playing(
    {},
    {
      durationMs: 120_000,
      timeline: [
        { atMs: 6000, action: { do: "inject", node: "web", count: 101, spreadMs: 100_000 } },
        { atMs: 60_000, action: { do: "inject", node: "web", count: 50 } },
        { atMs: 60_001, action: { do: "inject", node: "web", count: 7 } },
      ],
    },
  ),
);

/** A breaker that only the simulation has: the diagram's own call hasn't. */
export const savedBreaker = file(
  [client("web", 3), service("api"), service("broken", { failureRate: 0.7 })],
  [edge("web", "api"), edge("api", "broken")],
  {
    planning: { revision: "p4-w3" },
    ...playing(
      { web: constant(3) },
      {
        seed: 715,
        setup: {
          edges: { "api-broken": { caller: { deadlineMs: 150, breaker: { minimumCalls: 3, openMs: 12_000 } } } },
        },
      },
    ),
  },
);

/** Two clients, each with an API of its own: the second one's gets slow in the outage. */
export const twoClients = file(
  [
    client("quick", 10),
    client("slow", 10),
    service("api", { jitter: 0 }),
    service("other", { jitter: 0, latencyMs: 100 }),
    node("log", "postgres"),
  ],
  [edge("quick", "api"), edge("slow", "other"), edge("quick", "log", "async")],
  { planning: { revision: "p4-w4" }, ...playing({ quick: constant(10), slow: constant(10) }) },
);

/** Slow answers that all come in the very step in which the outage ends. */
export const slowAtTheEnd = file(
  [client("web", 10), service("api", { concurrency: 200, jitter: 0 }), node("db", "postgres")],
  [edge("web", "api"), edge("web", "db", "async")],
  {
    planning: { revision: "p4-w4" },
    ...playing(
      { web: constant(10) },
      {
        timeline: [
          { atMs: 14_500, action: { do: "props", node: "api", props: { latencyMs: 400 } } },
          { atMs: 14_590, action: { do: "inject", node: "web", count: 20 } },
        ],
      },
    ),
  },
);
