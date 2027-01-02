import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { edge, node } from "./outages";
import { randomOf } from "./randomShop";

// Random designs where one message makes two or three, which meet again in one queue or store, each after work of its own:
// with deadlines, retries and redelivery, so that one of them can come twice while another never does.

export interface Workers {
  diagram: DiagramFile;
  /** Places, and the components that any message which gets there has been handled by, one list for each way to it. */
  places: { at: string[]; by: string[][] }[];
  shared: string;
}

/**
 * Consumers of one queue that each call the same service, which writes a record of every request. Those that time out leave
 * the record, and another one gets the message.
 */
export function randomWorkers(seed: number): Workers {
  const random = randomOf(seed);
  const chance = (p: number) => random() < p;
  const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)];
  const service = (id: string, props: object = {}) =>
    node(id, "service.node", { latencyMs: 20, concurrency: 200, jitter: pick([0, 0.2]), ...props });
  const workers = pick([
    ["w1", "w2"],
    ["w1", "w2"],
    ["w1", "w2", "w3"],
  ]);
  const nodes: DiagramNode[] = [
    node("web", "client.browser"),
    service("shop"),
    node("q1", "aws.sqs", { redeliveryMs: pick([100, 1000]), maxDeliveryCount: pick([1, 2, 3, 5]) }),
    ...workers.map((id) => service(id)),
    service("svc", { latencyMs: pick([100, 180, 250]), concurrency: pick([8, 50, 50]) }),
    service("audit"),
  ];
  const caller = {
    deadlineMs: pick([300, 500, 800]),
    ...(chance(0.3) && { retry: { maxAttempts: 2, backoffMs: 100, retryOn: ["timeout"] } }),
  };
  // The first worker can have a service and a record of its own.
  const apart = chance(0.25);
  if (apart) nodes.push(service("svc2", { latencyMs: 100 }), service("audit2"));
  const edges: DiagramEdge[] = [
    edge("web", "shop", "async"),
    edge("shop", "q1", "async"),
    ...workers.flatMap((id, i) => [edge("q1", id, "async"), edge(id, apart && i ? "svc2" : "svc", "sync", { caller })]),
    edge("svc", "audit", "async"),
    ...(apart ? [edge("svc2", "audit2", "async")] : []),
  ];
  // The record can be a message, for whichever of two senders is free.
  const senders = !apart && chance(0.4) ? ["email", "push"] : undefined;
  if (senders) {
    nodes.splice(
      nodes.findIndex(({ id }) => id === "audit"),
      1,
      node("audit", "aws.sqs"),
      ...senders.map((id) => service(id)),
    );
    edges.push(...senders.map((id) => edge("audit", id, "async")));
  }
  // Without one, its queue never gives up.
  if (chance(0.5)) {
    nodes.push(node("dead", "aws.sqs"));
    edges.push(edge("q1", "dead", "async", { dlq: true }));
  }
  const places: Workers["places"] = [
    { at: apart ? ["audit", "audit2"] : (senders ?? ["audit"]), by: [apart ? ["svc", "svc2"] : ["svc"]] },
  ];
  // Each ends there, or they all write to one place after that, or each to one of its own.
  const ends = pick(["there", "together", "apart"] as const);
  if (ends === "there") places.push({ at: workers, by: [workers] });
  else {
    const stores = ends === "together" ? ["db"] : workers.map((id) => `db-${id}`);
    nodes.push(...stores.map((id) => service(id)));
    workers.forEach((id, i) => edges.push(edge(id, stores[ends === "together" ? 0 : i], "async")));
    // As one place they go by the first worker's name.
    places.push({ at: [...workers, ...stores], by: [workers] });
  }
  if (chance(0.5)) {
    nodes.push(service("shipments"));
    edges.push(edge("shop", "shipments", "async"), edge("shipments", "audit", "async"));
    places[0].by.push(["shipments"]);
  }
  return { diagram: design(seed, nodes, edges, pick([5, 10])), places, shared: "svc" };
}

const design = (seed: number, nodes: DiagramNode[], edges: DiagramEdge[], ratePerSec: number) =>
  ({
    format: "diagrams/v2",
    title: "Branches",
    planning: { revision: "p4-w4" },
    nodes,
    edges,
    simulations: [
      {
        id: "s",
        title: "S",
        seed,
        durationMs: 30_000,
        traffic: [{ id: "web", node: "web", shape: { kind: "constant", ratePerSec, durationMs: 30_000 } }],
      },
    ],
  }) as unknown as DiagramFile;

export interface Branches {
  diagram: DiagramFile;
  /** The component each of them passes last, and no other does. */
  last: string[];
  /** Where they meet: each place, which all of them reach together. */
  meet: string[];
  /** What the branches ask. */
  shared: string;
}

export function randomBranches(seed: number): Branches {
  const random = randomOf(seed);
  const chance = (p: number) => random() < p;
  const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)];
  const service = (id: string, props: object = {}) =>
    node(id, "service.node", { latencyMs: 20, concurrency: 200, jitter: pick([0, 0.2]), ...props });
  const waits = chance(0.4);
  const nodes: DiagramNode[] = [
    node("web", "client.browser"),
    service("shop"),
    service("svc", { latencyMs: pick([100, 180, 250]), concurrency: pick([6, 8, 50, 50]) }),
  ];
  const edges: DiagramEdge[] = [edge("web", "shop", waits ? "sync" : "async")];
  const caller = () => ({
    ...(chance(0.7) && { deadlineMs: pick([400, 600, 1000]) }),
    ...(chance(0.4) && { retry: { maxAttempts: 3, backoffMs: 100, retryOn: ["transient", "throttled", "timeout"] } }),
  });
  const toStore = chance(0.35);
  const meet = toStore ? "db" : "notify";
  nodes.push(toStore ? node("db", "postgres", { latencyMs: 5, concurrency: 500 }) : node("notify", "aws.sqs"));
  if (!toStore)
    for (const id of chance(0.6) ? ["email", "push"] : ["email"]) {
      nodes.push(service(id));
      edges.push(edge("notify", id, "async"));
    }
  const last: string[] = [];
  let asked = false;
  const count = pick([2, 2, 3]);
  for (let i = 0; i < count; i++) {
    const id = `b${i}`;
    // The component that asks passes the work on, or the one that is asked does, each time that it is.
    const how = i === 0 ? pick(["asked", "asks", "queue"] as const) : pick(["plain", "asks", "queue"] as const);
    asked ||= how === "asked";
    if (how === "asked") {
      // Only this one passes work on from there.
      nodes.push(service(id));
      edges.push(edge("shop", "svc", "sync", { caller: caller() }), edge("svc", id, "async"));
    } else {
      nodes.push(service(id));
      if (how === "queue") {
        nodes.push(node(`q${i}`, "aws.sqs", { redeliveryMs: pick([100, 1000]), maxDeliveryCount: pick([2, 3, 5]) }));
        edges.push(edge("shop", `q${i}`, "async"));
        nodes.push(service(`w${i}`));
        const workers = chance(0.4) ? [`w${i}`, `v${i}`] : [`w${i}`];
        if (workers.length > 1) nodes.push(service(`v${i}`));
        for (const w of workers) edges.push(edge(`q${i}`, w, "async"), edge(w, id, "async"));
        // What is asked passes work on whoever asks, and each branch is to have one way.
        if (!asked) for (const w of workers) edges.push(edge(w, "svc", "sync", { caller: caller() }));
      } else {
        edges.push(edge("shop", id, "async"));
        if (how === "asks" && !asked) edges.push(edge(id, "svc", "sync", { caller: caller() }));
      }
    }
    edges.push(edge(id, meet, "async"));
    last.push(id);
  }
  return {
    diagram: design(seed, nodes, edges, pick([5, 10])),
    last,
    meet: toStore ? ["db"] : nodes.flatMap(({ id }) => (id === "email" || id === "push" ? [id] : [])),
    shared: "svc",
  };
}
