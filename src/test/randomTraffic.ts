import type {
  DiagramEdge,
  DiagramFile,
  DiagramNode,
  Expectation,
  Simulation,
  TimelineStep,
  TrafficShape,
} from "../model/types";
import { edge, node } from "./outages";
import { random } from "./randomSystems";

// Small random diagrams with a small saved simulation, for How much can it take?: few enough messages to follow each one
// (src/test/plainTraffic.ts), and with what has fooled its judge before: batches at the first and the last moment, work
// sent straight into a service, shutdowns, small limits, and expectations due at any time.

export interface RandomTraffic {
  diagram: DiagramFile;
  simulation: Simulation;
}

/** From this number on, diagrams also have what got past both judges once: see twist(). */
export const TWISTED = 50_000;

/** And from this one, diagrams have a call that some answers are too late for, whatever the traffic. */
export const TAILED = 60_000;

/** `busy`: so many times the traffic, and most limits with it. */
export function randomTraffic(seed: number, busy = 1): RandomTraffic {
  const next = random(seed * 7919 + 1);
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)];
  const chance = (p: number) => next() < p;
  const room = () => (busy > 1 && chance(0.75) ? busy : 1);
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const services: string[] = [];
  const service = (id: string) => {
    nodes.push(
      node(id, "service.go", {
        replicas: 1,
        jitter: pick([0, 0.2]),
        latencyMs: pick([20, 50, 100, 100, 300]),
        concurrency: pick([1, 1, 2, 5, 10, 50]) * room(),
        ...(chance(0.3) && { queue: { limit: pick([2, 5, 20]) * room() } }),
        ...(chance(0.15) && { failureRate: pick([0.02, 0.1]) }),
      }),
    );
    services.push(id);
    return id;
  };
  const call = (from: string, to: string) =>
    edges.push(
      edge(from, to, "sync", {
        travelMs: 20,
        ...(chance(0.3) && {
          caller: {
            deadlineMs: pick([300, 1000]),
            ...(chance(0.5) && {
              retry: {
                maxAttempts: 3,
                backoffMs: 100,
                strategy: "fixed",
                retryOn: ["timeout", "throttled", "transient"],
              },
            }),
          },
        }),
      }),
    );
  const sources = Array.from({ length: pick([1, 1, 1, 2, 3]) }, (_, i) => `in${i}`);
  for (const id of sources) nodes.push(node(id, "client.browser"));
  const front = service("front");
  for (const id of sources) {
    if (id === "in0" || chance(0.5)) call(id, front);
    else call(id, service(`for-${id}`));
  }
  if (chance(0.5)) {
    // Behind a topic each reader gets its own copy; behind a queue they share.
    const broker = pick(["kafka.topic", "azure.service-bus.queue"]);
    nodes.push(node("log", broker, { partitions: pick([1, 3]) }));
    edges.push(edge(front, "log", "async", { travelMs: 20 }));
    for (const id of chance(0.5) ? ["r1", "r2"] : ["r1"])
      edges.push(edge("log", service(id), "async", { travelMs: 20, group: id }));
  }
  if (chance(0.5)) call(front, service("back"));
  if (chance(0.3)) {
    nodes.push(
      node("ext", "generic.external-api", {
        latencyMs: 50,
        api: {
          quotas: [
            {
              id: "limit",
              unit: "requests",
              algorithm: "token-bucket",
              amount: pick([5, 20, 50]) * busy,
              windowMs: 1000,
              burst: pick([1, 5, 20]) * room(),
            },
          ],
        },
      }),
    );
    call(pick(services), "ext");
  }

  const endMs = pick([4000, 8000, 12_000]);
  const shape = (): TrafficShape => {
    const ratePerSec = pick([0.3, 2, 5, 8, 10, 12, 20, 40]) * busy;
    switch (pick(["constant", "constant", "constant", "late", "burst", "spike", "ramp"] as const)) {
      case "constant":
        return { kind: "constant", ratePerSec, durationMs: endMs };
      case "late":
        return {
          kind: "constant",
          ratePerSec,
          fromMs: pick([1000, endMs / 2, endMs - 500]),
          durationMs: pick([500, endMs / 4]),
        };
      case "burst":
        return {
          kind: "burst",
          count: pick([5, 20, 100]) * busy,
          atMs: pick([0, 0, endMs / 2, endMs]),
          spreadMs: pick([0, 0, 1000]),
        };
      case "spike":
        return {
          kind: "spike",
          baseRate: ratePerSec / 4,
          peakRate: ratePerSec * 2,
          atMs: endMs / 2,
          peakMs: pick([200, 1000]),
          durationMs: endMs,
        };
      case "ramp":
        return {
          kind: "ramp",
          startRate: 0,
          stages: [
            { durationMs: endMs / 2, targetRate: ratePerSec },
            { durationMs: endMs / 2, targetRate: pick([0, ratePerSec]) },
          ],
        };
    }
  };
  const traffic = sources
    .flatMap((id) => (chance(0.25) ? [id, id] : [id]))
    .map((at, i) => ({ id: `t${i}`, node: at, shape: shape() }));
  if (chance(0.15)) traffic.push({ id: "straight", node: pick(services), shape: shape() });
  // Every ninth changes in its last moments: what grew stops, or something only then begins to.
  if (seed % 9 === 0) {
    const lastMs = pick([500, 1000]);
    const rates = [pick([5, 10, 20]) * busy, pick([2, 10, 100]) * busy];
    const steady = (ratePerSec: number, fromMs: number, toMs: number): TrafficShape => ({
      kind: "constant",
      ratePerSec,
      fromMs,
      durationMs: toMs - fromMs,
    });
    traffic.splice(
      0,
      traffic.length,
      { id: "most", node: "in0", shape: steady(rates[0], 0, endMs - lastMs) },
      { id: "end", node: "in0", shape: steady(rates[1], endMs - lastMs, endMs) },
    );
  }
  const timeline: TimelineStep[] = [];
  if (chance(0.25))
    timeline.push({
      atMs: pick([0, 0, 10, endMs / 2, endMs]),
      action: { do: "inject", node: pick([...services, ...sources]), count: pick([10, 50, 150]) * busy },
    });
  if (chance(0.15)) {
    const at = pick([0, 2000, endMs / 2]);
    const down = pick(services);
    timeline.push({ atMs: at, action: { do: "status", node: down, status: "down" } });
    if (chance(0.5)) timeline.push({ atMs: at + 1000, action: { do: "status", node: down, status: "up" } });
  }
  const expectations: Expectation[] = [];
  if (chance(0.4))
    for (let i = pick([1, 1, 2]); i--;) {
      const field = pick(["p95", "p50", "processed", "backlog", "rejected"] as const);
      const metric = { node: pick(services), field };
      const when = pick(["end", "end", "at", "always", "eventually"] as const);
      const [op, value] =
        field === "processed"
          ? ([">=", pick([1, 20, 100]) * busy] as const)
          : field === "rejected"
            ? (["<=", 0] as const)
            : ([pick(["<", ">"] as const), field === "backlog" ? pick([5, 20]) * busy : pick([120, 400])] as const);
      expectations.push({
        id: `e${i}`,
        // Two can have the same words.
        label: "Expected",
        metric,
        op,
        value,
        when,
        ...(when === "at" && { atMs: pick([500, 1005, endMs / 2, endMs]) }),
      });
    }
  // Some also count exactly what today's traffic makes, by an id another one has too.
  if (seed % 7 === 0 && expectations.length)
    expectations.unshift({ ...expectations[0], metric: { node: "front", field: "processed" }, op: "==", value: 7 });
  const made: RandomTraffic = {
    diagram: {
      format: "diagrams/v2",
      title: `Random ${seed}`,
      planning: { revision: "p4-w3" },
      nodes,
      edges,
    } as DiagramFile,
    simulation: {
      id: "s",
      title: "Random",
      seed: 1 + Math.floor(next() * 1000),
      scale: 1,
      traffic,
      ...(timeline.length && { timeline }),
      ...(expectations.length && { expectations }),
      // To the last message, or cut off there.
      ...(chance(0.6) && { durationMs: endMs + pick([0, 0, 1000, 20_000]) }),
      multipliers: { traffic: pick([0.5, 1, 1, 2, 4]) },
    },
  };
  if (seed >= TAILED) return tail(made, random(seed * 104_729 + 7));
  return seed >= TWISTED ? twist(made, random(seed * 104_729 + 7)) : made;
}

/**
 * An outside API that fails by itself or takes a few requests a minute, reached in any way or in several; a batch that is
 * sent after a quiet time, or goes on after the end; and planning revisions back to the first.
 */
function twist({ diagram, simulation }: RandomTraffic, next: () => number): RandomTraffic {
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)];
  const { nodes, edges } = diagram;
  const quota = (amount: number, windowMs: number, burst: number) => ({
    quotas: [{ id: "few", unit: "requests", algorithm: "token-bucket", amount, windowMs, burst }],
  });
  const api = pick([
    { errorRate: 1 },
    { errorRate: 0.1 },
    quota(1, 60_000, 1),
    quota(5, 10_000, 3),
    quota(50, 1000, 20),
    {},
  ]);
  nodes.push(node("out", "generic.external-api", { latencyMs: pick([50, 400]), api }));
  const ways = [
    () => edges.push(edge("front", "out", "sync", next() < 0.5 ? { caller: { deadlineMs: pick([100, 1000]) } } : {})),
    () => edges.push(edge("front", "out", "async")),
    () => {
      nodes.push(node("in9", "client.browser"));
      edges.push(edge("in9", "out", pick(["sync", "async"])));
      // Or it's there and sends nothing.
      if (next() < 0.7)
        simulation.traffic.push({
          id: "t9",
          node: "in9",
          shape: { kind: "constant", ratePerSec: 2, durationMs: 4000 },
        });
    },
    () => {
      nodes.push(node("bus", pick(["azure.service-bus.queue", "kafka.topic"])));
      edges.push(edge("front", "bus", "async"), edge("bus", "out", "async", { group: "out" }));
      if (next() < 0.5) {
        nodes.push(node("other", "service.go", { replicas: 1, jitter: 0, latencyMs: 20, concurrency: 5 }));
        edges.push(edge("bus", "other", "async", { group: pick(["out", "other"]) }));
      }
    },
  ];
  const way = Math.floor(next() * ways.length);
  ways[way]();
  if (next() < 0.3) ways[(way + 1) % ways.length]();
  const inject = (at: string, atMs: number, count: number, spreadMs?: number) =>
    (simulation.timeline = [
      ...(simulation.timeline ?? []),
      { atMs, action: { do: "inject", node: at, count, ...(spreadMs && { spreadMs }) } },
    ]);
  const endMs = simulation.durationMs ?? 12_000;
  if (next() < 0.25) inject("out", pick([0, endMs]), pick([1, 20]));
  if (next() < 0.3) inject(pick(["in0", "front"]), pick([endMs / 2, endMs]), pick([5, 20]), pick([1000, 10_000]));
  // Sometimes that is all there is.
  if (simulation.timeline?.length && next() < 0.3) simulation.traffic = [];
  diagram.planning = { revision: pick(["p2", "p3-w1", "p4", "p4-w2", "p4-w3", "p4-w4"] as const) };
  return { diagram, simulation };
}

/** A service whose time varies, called with a deadline that is somewhere in that, for a short or a long time. */
function tail({ diagram, simulation }: RandomTraffic, next: () => number): RandomTraffic {
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)];
  diagram.nodes.push(
    node("slow", "service.go", { replicas: 1, jitter: 0.5, latencyMs: 100, concurrency: pick([2, 10, 100]) }),
  );
  const deadlineMs = pick([130, 150, 160, 165, 200]);
  diagram.edges.push(edge(pick(["in0", "front"]), "slow", "sync", { travelMs: 10, caller: { deadlineMs } }));
  if (next() < 0.5) {
    const longer = pick([3, 8]);
    for (const { shape } of simulation.traffic) if (shape.kind === "constant") shape.durationMs *= longer;
    if (simulation.durationMs) simulation.durationMs *= longer;
  }
  // The saved expectations don't ask about it.
  if (next() < 0.8) delete simulation.expectations;
  return { diagram, simulation };
}
