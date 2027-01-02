import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { edge, node } from "./outages";
import { randomOf } from "./randomShop";

// Random designs where one message makes two or three, which meet again in one queue or store, each after work of its own:
// with deadlines, retries and redelivery, so that one of them can come twice while another never does.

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
    diagram: {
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
          traffic: [
            { id: "web", node: "web", shape: { kind: "constant", ratePerSec: pick([5, 10]), durationMs: 30_000 } },
          ],
        },
      ],
    } as unknown as DiagramFile,
    last,
    meet: toStore ? ["db"] : nodes.flatMap(({ id }) => (id === "email" || id === "push" ? [id] : [])),
    shared: "svc",
  };
}
