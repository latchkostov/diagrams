import type { DiagramEdge, DiagramFile, DiagramNode, Simulation, TrafficShape } from "../model/types";
import { edge, node } from "./outages";
import { random } from "./randomSystems";

// Random systems where a lot goes wrong, also with nothing down: services that fail or turn work away, callers that wait
// for a while, try again, open a breaker or answer from a fallback, queues that set messages aside, traffic in bursts
// and from a timeline, and some that never keep up. For checking what an outage is said to do on top of all that.

/** What its random numbers made of it: a test can say that all of these were there. */
export type Kind =
  "retries" | "breaker" | "fallback" | "fails" | "sheds" | "setsAside" | "injects" | "overloaded" | "topic";

export function troubledSystem(seed: number): { file: DiagramFile; kinds: ReadonlySet<Kind> } {
  const next = random(seed * 7919);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)];
  const often = (part: number) => next() < part;
  const kinds = new Set<Kind>();
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const add = (id: string, stencil: string, props?: Record<string, unknown>) => {
    nodes.push({ ...node(id, stencil, props), ...(stencil === "client.browser" ? {} : { group: pick(["a", "b"]) }) });
    return id;
  };
  const service = (id: string) => {
    const props: Record<string, unknown> = {
      latencyMs: pick([10, 50, 250]),
      concurrency: pick([1, 5, 20]),
      replicas: 1,
      jitter: pick([0, 0.3]),
    };
    if (often(0.35)) {
      kinds.add("fails");
      props.failureRate = pick([0.1, 0.45, 1]);
    }
    if (often(0.3)) {
      kinds.add("sheds");
      props.queue = { limit: pick([1, 3, 10]) };
    }
    if (props.latencyMs === 250 && props.concurrency === 1) kinds.add("overloaded");
    return add(id, "service.node", props);
  };
  const policy = (): Record<string, unknown> | undefined => {
    if (often(0.3)) return undefined;
    const caller: Record<string, unknown> = { deadlineMs: pick([150, 600, 1200, 4000]) };
    if (often(0.5)) {
      kinds.add("retries");
      caller.retry = {
        maxAttempts: pick([2, 3]),
        backoffMs: pick([50, 500]),
        strategy: pick(["fixed", "exponential"]),
        retryOn: ["throttled", "transient", "timeout"],
      };
    }
    if (often(0.35)) {
      kinds.add("breaker");
      caller.breaker = { minimumCalls: pick([3, 10]), openMs: pick([2000, 12_000]) };
    }
    if (often(0.4)) {
      kinds.add("fallback");
      caller.fallback = { latencyMs: pick([0, 20]) };
    }
    return caller;
  };
  const link = (from: string, to: string) => {
    const way = next();
    if (way < 0.1) {
      // Each service reads the topic for itself: one can be behind while another always is.
      const topic = nodes.find((n) => n.id === `topic-${from}`)?.id;
      if (!topic) {
        add(`topic-${from}`, "kafka.topic", { partitions: 1 });
        edges.push(edge(from, `topic-${from}`, "async"));
        kinds.add("topic");
      }
      edges.push(edge(`topic-${from}`, to, "async", { group: to }));
    } else if (way < 0.4) {
      const queue = add(
        `q${nodes.length}`,
        pick(["azure.service-bus.queue", "aws.sqs"]),
        often(0.7) ? { maxDeliveryCount: pick([1, 2, 5]) } : undefined,
      );
      kinds.add("setsAside");
      edges.push(edge(from, queue, "async"), edge(queue, to, "async"));
      if (often(0.4)) {
        const aside = add(`dead${nodes.length}`, "aws.sqs");
        edges.push(edge(queue, aside, "async", { dlq: true }));
      }
    } else if (way < 0.55) edges.push(edge(from, to, "async"));
    else {
      const caller = policy();
      edges.push(edge(from, to, "sync", caller && ({ caller } as DiagramEdge["props"])));
    }
  };
  const sources = Array.from({ length: pick([1, 1, 2]) }, (_, i) =>
    add(`web${i}`, "client.browser", { ratePerSec: 3 }),
  );
  let last = sources;
  for (let layer = 0; layer < pick([1, 2, 3]); layer++) {
    const now = Array.from({ length: pick([1, 1, 2]) }, (_, i) => service(`s${layer}${i}`));
    for (const to of now) for (const from of last) if (from === last[0] || often(0.6)) link(from, to);
    last = now;
  }
  if (often(0.6)) {
    const store = add("db", "postgres");
    for (const from of last) edges.push(edge(from, store));
  }
  const simulation: Simulation = {
    id: "s",
    title: "S",
    seed,
    durationMs: 30_000,
    traffic: sources.map((id, i) => ({
      id,
      node: id,
      shape: ((): TrafficShape =>
        i && often(0.3)
          ? { kind: "burst", count: 40, atMs: pick([0, 6000]), spreadMs: 4000 }
          : { kind: "constant", ratePerSec: pick([1, 3, 5, 12]), durationMs: 60_000 })(),
    })),
  };
  if (often(0.25)) {
    kinds.add("injects");
    simulation.timeline = [
      {
        atMs: pick([0, 7000, 14_000]),
        action: {
          do: "inject",
          node: pick(nodes.filter((n) => n.stencil !== "aws.sqs")).id,
          count: 20,
          spreadMs: pick([0, 3000]),
        },
      },
    ];
  }
  const file: DiagramFile = {
    format: "diagrams/v1",
    title: `Troubled ${seed}`,
    planning: { revision: pick(["p3-w2", "p4-w3"]) },
    nodes,
    edges,
    groups: ["a", "b"].map((id, i) => ({ id, label: id, x: i * 500, y: 0, width: 400, height: 400 })),
    simulations: [simulation],
  };
  return { file, kinds };
}
