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
