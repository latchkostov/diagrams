import { expect, it } from "vitest";
import { validateDiagram } from "../interop/native";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { createEngine } from "../sim/engine";
import { mulberry32 } from "../sim/rng";
import { stencilRole } from "../stencils/roles";
import { trafficOf } from "./traffic";

// Monthly use against playback: what the report says flows along every connection, is tried and fails in every
// component and is given up by every broker, and what the simulation counts when the same diagram runs. The seeds are
// fixed, so a failure names a diagram to look at. What differs on purpose is in docs/COST.md and left out here.

const WARM_UP = 20;
const SECONDS = 100;
const REVISIONS = [undefined, "p2", "p3-w1", "p3-w2", "p4", "p4-w2"] as const;
const BROKERS = [
  "aws.sqs",
  "azure.service-bus.queue",
  "generic.queue",
  "aws.sns",
  "azure.service-bus.topic",
  "kafka.topic",
  "aws.kinesis",
];
const at = (revision: string | undefined, since: string) => !!revision && revision >= since;

function randomDiagram(seed: number): DiagramFile {
  const random = mulberry32(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const chance = (p: number) => random() < p;
  const revision = pick(REVISIONS);
  const waits = at(revision, "p3-w1");
  const routed = at(revision, "p3-w1") && chance(0.4);
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const add = (stencil: string, props: Record<string, unknown> = {}) => {
    const id = `n${nodes.length}`;
    nodes.push({ id, stencil, label: id, x: nodes.length * 200, y: 0, props: { jitter: 0, ...props } });
    return id;
  };
  const link = (from: string, to: string, kind: DiagramEdge["kind"], props: Record<string, unknown> = {}) =>
    edges.push({ id: `e${edges.length}`, from, to, kind, props: { travelMs: 10, ...props } });
  const filters = () => ({
    ...(chance(0.25) ? { filter: pick([["A"], ["B"], ["A", "B"]]) } : {}),
    ...(routed && chance(0.3) ? { requestFilter: { methods: pick([["GET"], ["POST"]]) } } : {}),
  });
  const errors = () => ({
    failureRate: pick([0, 0, 0.1, 0.3, 0.5]),
    ...(at(revision, "p3-w1") && chance(0.3) ? { api: { errorRate: pick([0, 0.2, 0.5, 1]) } } : {}),
  });
  // Quick and with room to spare: a component that falls behind is another question. Never 0 ms, because playback
  // then gets stuck on what a reader retries in place (docs/backlog/2026-12-24-in-place-retry-stuck.md).
  const worker = () =>
    add(pick(["service.node", "aws.lambda", "azure.functions"]), {
      latencyMs: pick([10, 20, 50]),
      concurrency: 200,
      replicas: 2,
      ...errors(),
      ...(chance(0.2) ? { retry: "inplace" } : {}),
      ...(chance(0.2) ? { emits: pick(["C", { A: "B" }]) } : {}),
    });
  const store = () =>
    add(pick(["aws.dynamodb", "aws.aurora", "aws.s3"]), {
      latencyMs: pick([10, 500]),
      ...(waits && chance(0.3) ? { api: { errorRate: pick([0.2, 1]) } } : {}),
    });
  const broker = () => {
    const stencil = pick(BROKERS);
    return add(stencil, {
      maxDeliveryCount: pick([1, 2, 3, 5]),
      partitions: 4,
      ...(at(revision, "p4") ? { redeliveryMs: stencilRole(stencil) === "queue" ? pick([0, 990]) : 0 } : {}),
    });
  };
  /** A rule that lets nothing through, now and then. */
  const denied = () => (chance(0.04) ? { deny: true } : {});
  const caller = (timeouts: readonly number[] = [30_000]) => ({
    ...(waits && chance(0.6)
      ? {
          caller: {
            ...(chance(0.4) ? { deadlineMs: pick(timeouts) } : {}),
            ...(at(revision, "p3-w2") && chance(0.6)
              ? {
                  retry: {
                    maxAttempts: pick([2, 3]),
                    backoffMs: 10,
                    strategy: "fixed",
                    retryOn: pick([["transient"], ["timeout"], ["transient", "timeout"]]),
                  },
                }
              : {}),
            ...(at(revision, "p3-w2") && chance(0.2) ? { fallback: { latencyMs: 10 } } : {}),
          },
        }
      : {}),
  });
  /** Well above or below a store's reply time, whether it answers with an error or not. */
  const STORE = [200, 30_000];
  const sources = ["A", "B"].slice(0, pick([1, 2])).map((messageType) =>
    add("client.browser", {
      ratePerSec: 20,
      messageType,
      ...(routed
        ? {
            trafficMix: {
              mode: "shares",
              // Playback deals routes out in a fixed order. Halves would give each of two readers one route only.
              entries: [
                { routeId: "get", share: 0.4 },
                { routeId: "post", share: 0.6 },
              ],
            },
          }
        : {}),
    }),
  );
  const workers: string[] = [];
  const brokers: string[] = [];
  for (let i = pick([1, 2, 3]); i > 0; i--) {
    const from = workers.length && chance(0.4) ? pick(workers) : pick(sources);
    if (chance(0.25)) {
      const direct = worker();
      link(from, direct, "sync", { ...filters(), ...caller() });
      workers.push(direct);
      continue;
    }
    const b = broker();
    brokers.push(b);
    link(from, b, "async", filters());
    const queue = stencilRole(nodes.at(-1)!.stencil) === "queue";
    for (let j = pick([1, 1, 2]); j > 0; j--) {
      const w = worker();
      link(b, w, "async", { ...(queue ? {} : filters()), ...denied() });
      workers.push(w);
    }
  }
  for (const w of [...workers])
    for (let i = pick([0, 1, 1, 2]); i > 0; i--) {
      const service = chance(0.3);
      const gatewayed = !service && chance(0.3);
      if (service) {
        const next = worker();
        link(w, next, "sync", { ...filters(), ...caller() });
        if (chance(0.5)) link(next, store(), "sync", caller(STORE));
      } else if (gatewayed) {
        const gateway = add("aws.api-gateway", { latencyMs: 10 });
        link(w, gateway, "sync", caller());
        link(gateway, worker(), "sync");
      } else link(w, store(), "sync", { ...filters(), ...caller(STORE), ...denied() });
    }
  for (const b of brokers) {
    if (!chance(0.7)) continue;
    if (chance(0.2)) {
      link(b, store(), "async", { dlq: true, ...filters() });
      continue;
    }
    const shared = brokers.filter((other) => other !== b);
    const dead = shared.length && chance(0.2) ? pick(shared) : broker();
    link(b, dead, "async", { dlq: true, ...filters(), ...denied() });
    if (shared.includes(dead)) continue;
    const reader = worker();
    link(dead, reader, "async");
    if (chance(0.3)) link(reader, b, "async");
  }
  // What the report leaves out on purpose (docs/COST.md): the first of several calls to fail ends the others' retries,
  // a call that some messages don't make gives retries an average chance to go by, and one that a filter keeps back
  // still counts in how long its caller takes, so in what times out.
  const filtered = (e: DiagramEdge) => !!(e.props!.filter || e.props!.requestFilter);
  for (const e of edges) {
    const policy = e.props!.caller as { deadlineMs?: number; retry?: unknown } | undefined;
    if (!policy) continue;
    const calls = edges.filter((other) => other !== e && other.kind === "sync");
    if (calls.some((other) => other.from === e.from || (other.from === e.to && filtered(other)))) delete policy.retry;
    if (filtered(e)) delete policy.deadlineMs;
  }
  return {
    format: revision ? "diagrams/v2" : "diagrams/v1",
    title: `Seed ${seed}`,
    nodes,
    edges,
    ...(revision
      ? {
          planning: {
            revision,
            ...(routed
              ? {
                  requestRoutes: [
                    { id: "get", address: { method: "GET", path: "/a" } },
                    { id: "post", address: { method: "POST", path: "/a" } },
                  ],
                }
              : {}),
          },
        }
      : {}),
  } as DiagramFile;
}

function play(diagram: DiagramFile, seed: number, warmUp: number, seconds: number) {
  const engine = createEngine({ seed, maxParticles: 0 });
  engine.load(diagram);
  engine.setTraffic(true);
  const run = (count: number) => {
    for (let i = 0; i < count; i++) engine.step(1000);
    return engine.snapshot();
  };
  return { before: run(warmUp), after: run(seconds) };
}

it.each([
  [1, 200],
  [201, 400],
  [401, 600],
])(
  "counts what playback counts, seeds %i to %i",
  (first, last) => {
    const problems: string[] = [];
    let compared = 0;
    const skipped = { endless: 0, loop: 0, uneven: 0, full: 0 };
    for (let seed = first; seed <= last; seed++) {
      // Checked like a file, because both sides leave out what isn't valid.
      const checked = validateDiagram(randomDiagram(seed));
      if (!checked.ok) throw new Error(`${seed}: ${checked.error}`);
      const d = checked.diagram;
      const { counted, deliveries, endless, failing } = trafficOf(d, { id: "", title: "", traffic: [] });
      const from = (id: string) => d.edges.filter((e) => e.from === id);

      // Failed messages come back forever, or a loop feeds itself: the report gives no number, and playback has none.
      const forever = [...deliveries].filter(([, r]) => r.deliveries === Infinity || r.attempts === Infinity);
      if (forever.length || endless.size) {
        skipped.endless++;
        const { before, after } = play(d, seed, 0, 20);
        for (const [id, r] of forever)
          if (r.rate > 1 && after.edges[id].delivered - before.edges[id].delivered < r.rate * 20 * 2)
            problems.push(`${seed}: ${id} is said to come back forever`);
        continue;
      }
      if (!counted.converged) {
        skipped.loop++;
        // It grows until something is full.
        const { before, after } = play(d, seed, 10, 10);
        const refused = d.nodes.some((n) => (after.nodes[n.id].rejected ?? 0) > 0);
        if (!refused && after.inSystem < before.inSystem * 1.5)
          problems.push(`${seed}: called a loop, but playback settles`);
        continue;
      }
      // A message that fails and comes back at once goes to the reader whose turn is next: with little traffic always
      // the other one. The report has any of them take it, which is what real queues do (docs/COST.md).
      const uneven = d.nodes.some((n) => {
        if (stencilRole(n.stencil) !== "queue" || n.props?.redeliveryMs) return false;
        const chances = from(n.id)
          .filter((e) => !e.props?.dlq)
          .map((e) => failing(e.to));
        return chances.some((c) => Math.abs(c - chances[0]) > 1e-9);
      });
      if (uneven) {
        skipped.uneven++;
        continue;
      }
      const { before, after } = play(d, seed, WARM_UP, SECONDS);
      const grew = (id: string, what: "processed" | "failed" | "deadLettered" | "dropped" | "rejected" | "backlog") =>
        (after.nodes[id][what] ?? 0) - (before.nodes[id][what] ?? 0);
      // A component that is full refuses work or leaves it waiting. The report counts the traffic it is asked to take
      // all the same, with a warning, so there is nothing to compare.
      if (d.nodes.some((n) => grew(n.id, "rejected") > 0 || grew(n.id, "backlog") > SECONDS)) {
        skipped.full++;
        continue;
      }
      const compare = (what: string, rate: number, count: number) => {
        compared++;
        const expected = rate * SECONDS;
        // Five standard deviations. A message that fails brings its repeats with it, and in a loop its rounds, so
        // counts vary more than by their root. A few more were under way at either end.
        const slack = 5 * Math.sqrt(Math.max(expected, 1) * Math.max(5, (2 * rate) / 20)) + 6;
        if (Math.abs(expected - count) > slack)
          problems.push(
            `${seed} ${d.planning?.revision}: ${what} ${expected.toFixed(0)} ≠ ${count} (±${slack.toFixed(0)})`,
          );
      };
      for (const e of d.edges) {
        const rate = (counted.connections[e.id] ?? 0) * (deliveries.get(e.id)?.deliveries ?? 1);
        const count = after.edges[e.id].delivered - before.edges[e.id].delivered;
        compare(`${e.id} ${e.from}→${e.to}${e.props?.dlq ? " dead letters" : ""}`, rate, count);
      }
      for (const n of d.nodes) {
        const role = stencilRole(n.stencil);
        const read = [...deliveries]
          .filter(([id]) => d.edges.some((e) => e.id === id && e.to === n.id))
          .map(([, r]) => r);
        if (role === "processor") {
          const attempts = counted.nodes[n.id].offered + read.reduce((sum, r) => sum + r.rate * (r.attempts - 1), 0);
          compare(`${n.id} attempts`, attempts, grew(n.id, "processed") + grew(n.id, "failed"));
          compare(`${n.id} failures`, attempts * failing(n.id), grew(n.id, "failed"));
        } else if (
          ["queue", "topic", "stream"].includes(role) &&
          !from(n.id).some((e) => e.props?.dlq && e.props.deny)
        ) {
          // (Playback counts what a deny rule stops on its way to the dead letters as blocked.)
          const lost = from(n.id).reduce((sum, e) => {
            const r = deliveries.get(e.id);
            return r ? sum + r.rate * (1 - r.handled) : sum;
          }, 0);
          compare(`${n.id} given up`, lost, grew(n.id, "deadLettered") + grew(n.id, "dropped"));
        }
      }
    }
    expect(problems).toEqual([]);
    // Most diagrams are compared, on every connection and in every component.
    const { uneven, full, loop, endless } = skipped;
    expect(uneven + full + loop + endless).toBeLessThan((last - first + 1) / 3);
    expect(full).toBeLessThan(5);
    expect(compared).toBeGreaterThan(2500);
  },
  120_000,
);
