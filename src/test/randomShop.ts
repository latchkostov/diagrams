import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { edge, node } from "./outages";

// Random small designs for What would help?: requests and queues, fan-out, failures, limits, retries, breakers,
// fallbacks, dead letters, monitoring, caches, several replicas, a loop now and then, and traffic that is sampled.

export function randomOf(seed: number) {
  let a = seed * 0x9e3779b1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let h = Math.imul(a ^ (a >>> 15), 1 | a);
    h = (h + Math.imul(h ^ (h >>> 7), 61 | h)) ^ h;
    return ((h ^ (h >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function randomShop(seed: number): DiagramFile {
  const random = randomOf(seed);
  const chance = (p: number) => random() < p;
  const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)];
  const nodes: DiagramNode[] = [node("web", "client.browser", { ratePerSec: pick([5, 10, 20, 40]) })];
  const edges: DiagramEdge[] = [];
  const caller = () => ({
    ...(chance(0.4) && { deadlineMs: pick([300, 1000, 2000]) }),
    ...(chance(0.3) && {
      retry: {
        maxAttempts: 3,
        backoffMs: 100,
        retryOn: ["transient", "throttled", "timeout"],
        ...(chance(0.5) && { budget: { percent: 20, minPerSec: 10 } }),
      },
    }),
    ...(chance(0.2) && { breaker: {} }),
    ...(chance(0.2) && { fallback: {} }),
  });
  const service = (id: string) =>
    node(id, "service.node", {
      latencyMs: pick([10, 50, 100, 200]),
      concurrency: pick([2, 4, 20]),
      replicas: pick([1, 1, 2, 3]),
      jitter: pick([0, 0.2, 0.5]),
      ...(chance(0.2) && { failureRate: pick([0.05, 0.2]) }),
      ...(chance(0.2) && { queue: { limit: pick([5, 20]) } }),
    });
  const asks = (from: string, to: string) => edges.push(edge(from, to, "sync", { caller: caller() }));
  nodes.push(service("front"));
  asks("web", "front");
  const count = 1 + Math.floor(random() * 3);
  for (let i = 0; i < count; i++) {
    const id = `s${i}`;
    const from = i && chance(0.5) ? `s${i - 1}` : "front";
    nodes.push(service(id));
    if (chance(0.35)) {
      nodes.push(node(`q${i}`, pick(["azure.service-bus.queue", "kafka.topic"])));
      edges.push(edge(from, `q${i}`, "async"), edge(`q${i}`, id, "async"));
      if (chance(0.4)) {
        nodes.push(node(`dead${i}`, "azure.service-bus.queue"));
        edges.push(edge(`q${i}`, `dead${i}`, "async", { dlq: true }));
      }
    } else asks(from, id);
    if (chance(0.6)) {
      nodes.push(node(`db${i}`, "postgres", { latencyMs: pick([5, 20, 80]), concurrency: pick([5, 50]) }));
      asks(id, `db${i}`);
    }
  }
  if (chance(0.3)) {
    nodes.push(node("watch", "datadog.datadog"));
    edges.push(edge("front", "watch", "async"));
  }
  if (chance(0.15)) edges.push({ ...edge("s0", "front", "async", { share: 0.1 }), id: "again" });
  // Another client, which asks one of the services directly, and a log that gets a copy of every request.
  const other = chance(0.4) ? pick(["front", "s0"]) : undefined;
  if (other) {
    nodes.push(node("app", "client.browser"));
    asks("app", other);
  }
  if (chance(0.3)) {
    nodes.push(service("log"));
    edges.push(edge("front", "log", "async"));
  }
  const scale = pick([undefined, undefined, 2, 5]);
  const ratePerSec = (nodes[0].props!.ratePerSec as number) * (scale ?? 1);
  // With more messages a dot, the capacity has to grow as well, or everything is overloaded.
  if (scale)
    for (const n of nodes)
      if (n.props?.concurrency) n.props = { ...n.props, concurrency: Number(n.props.concurrency) * scale };
  return {
    format: "diagrams/v2",
    title: "Random",
    planning: { revision: "p4-w4" },
    nodes,
    edges,
    simulations: [
      {
        id: "s",
        title: "S",
        seed,
        ...(scale && { scale }),
        traffic: ["web", ...(other ? ["app"] : [])].map((client) => ({
          id: client,
          node: client,
          shape: { kind: "constant", ratePerSec, durationMs: 30_000 },
        })),
      },
    ],
  } as unknown as DiagramFile;
}

/** The same design by other names: everything works the same, and luck, which goes by name and number, is another. */
export function renamed(d: DiagramFile): DiagramFile {
  const other = (id: string) => `other-${id}`;
  return {
    ...d,
    nodes: d.nodes.map((n) => ({ ...n, id: other(n.id) })),
    edges: d.edges.map((e) => ({ ...e, id: other(e.id), from: other(e.from), to: other(e.to) })),
    simulations: d.simulations!.map((s) => ({ ...s, traffic: s.traffic.map((p) => ({ ...p, node: other(p.node) })) })),
  };
}
