import { describe, expect, it } from "vitest";
import { createLuck } from "../../checks/commonLuck";
import type { DiagramEdge, DiagramFile, DiagramNode, Expectation, Simulation } from "../../model/types";
import { createSimulationRun } from "../../sim/simulation";
import { STEP } from "../../sim/timing";
import { realSnapshot } from "../../sim/units";
import { COUNTED, OUTCOMES, RUNS, type Outcome } from "./plan";
import { playVersions, simulationFor } from "./play";
import { tableOf } from "./table";

// Every number in the table against what Live reads at the end of the same run: the engine's frame in real messages
// (src/sim/units.ts). On random designs, so that no number comes from an account of our own. Requests that succeeded are
// also held against the counters of the source's connections and of what it calls: a source can count more than it asked.

const DURATION_MS = 9_000;

/** A random number generator of its own (mulberry32), so that the designs are the same every time. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

const KINDS = ["service", "lambda", "queue", "cache", "store", "denied", "gateway", "monitoring", "topic"] as const;

const ROUTES = [
  { id: "read", label: "Read", address: { method: "GET", path: "/read" }, appearance: { paletteSlot: 0 } },
  { id: "write", label: "Write", address: { method: "POST", path: "/write" }, appearance: { paletteSlot: 1 } },
];

function design(seed: number): { diagram: DiagramFile; simulation: Simulation } {
  const next = random(seed);
  const pick = <T>(...of: T[]): T => of[Math.floor(next() * of.length)];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const add = (id: string, stencil: string, props: Record<string, unknown> = {}) => {
    nodes.push({ id, stencil, label: id, x: 0, y: 0, props });
    return id;
  };
  const connect = (from: string, to: string, kind: "sync" | "async", props?: object) =>
    edges.push({ id: `${from}-${to}`, from, to, kind, ...(props && { props }) } as DiagramEdge);
  const does = (more: Record<string, unknown> = {}) => ({
    latencyMs: pick(5, 40, 300, 3000),
    jitter: pick(0, 0.4),
    concurrency: pick(1, 5, 50),
    failureRate: pick(0, 0, 0.3, 1),
    ...(next() < 0.3 && { queue: { limit: pick(1, 4, 20) } }),
    ...more,
  });
  const caller = () => ({
    ...(next() < 0.5 && { deadlineMs: pick(100, 500, 2500) }),
    ...(next() < 0.5 && {
      retry: { maxAttempts: 3, backoffMs: 30, strategy: "fixed", retryOn: ["transient", "timeout"] },
    }),
    ...(next() < 0.5 && { fallback: { latencyMs: 5 } }),
    ...(next() < 0.3 && { breaker: { minimumCalls: 10, failurePercent: 50, windowMs: 2000, openMs: 1000 } }),
  });
  const call = (from: string, to: string, more: object = {}) => {
    const settings = caller();
    const props = { ...(Object.keys(settings).length && { caller: settings }), ...more };
    connect(from, to, "sync", Object.keys(props).length ? props : undefined);
  };
  /** What keeps some messages, or all, from a connection. */
  const narrow = () =>
    pick<object>(
      {},
      {},
      {},
      {},
      { filter: ["Other"] },
      { requestFilter: { methods: ["GET"] } },
      { share: 0.5 },
      { deny: true },
    );
  const sources = pick(["web"], ["web"], ["web", "app"]);
  for (const id of sources) {
    const entries = ROUTES.map((route) => ({ routeId: route.id, share: 0.5 }));
    add(id, "client.browser", next() < 0.7 ? { trafficMix: { mode: "shares", entries } } : {});
    if (next() < 0.2) call(id, add(`${id}-auth`, "generic.service", does()), narrow());
    if (next() < 0.8) call(id, add(`${id}-api`, "generic.service", does()), narrow());
    else connect(id, add(`${id}-api`, "generic.service", does()), "async");
    const branches = pick(1, 2, 3);
    for (let b = 0; b < branches; b++) {
      const from = `${id}-api`;
      const to = `${id}-${b}`;
      const kind = pick(...KINDS);
      if (kind === "service") call(from, add(to, "generic.service", does()));
      else if (kind === "lambda") {
        const limit = pick(1, 3, 20);
        add(
          to,
          "aws.lambda",
          does({ concurrency: limit, replicas: 1, scaling: { mode: "fixed" }, admission: { concurrency: { limit } } }),
        );
        if (next() < 0.5) call(from, to);
        else connect(from, to, "async");
      } else if (kind === "queue") {
        add(to, "generic.queue", { maxDeliveryCount: pick(1, 3), redeliveryMs: pick(0, 500) });
        connect(from, to, "async");
        connect(
          to,
          add(`${to}-worker`, "generic.service", does()),
          "async",
          pick(undefined, undefined, { filter: ["Other"] }),
        );
        call(`${to}-worker`, add(`${to}-db`, "postgres", { latencyMs: 5, concurrency: pick(2, 50) }));
        if (next() < 0.5) connect(to, add(`${to}-dead`, "generic.queue"), "async", { dlq: true });
      } else if (kind === "topic") {
        add(to, "kafka.topic", { partitions: pick(1, 4) });
        connect(from, to, "async");
        for (const [n, group] of [
          ["x", "one"],
          ["y", "one"],
          ["z", "two"],
        ])
          connect(to, add(`${to}-${n}`, "generic.service", does()), "async", {
            group,
            ...(n === "z" && pick({}, { filter: ["Other"] })),
          });
      } else if (kind === "cache") {
        add(to, "redis", { latencyMs: 2, hitRatio: 0.5 });
        call(from, to);
      } else if (kind === "gateway") {
        call(from, add(to, "haproxy", { latencyMs: 5, jitter: 0 }));
        for (const n of ["x", "y"]) connect(to, add(`${to}-${n}`, "generic.service", does()), "sync");
      } else if (kind === "denied")
        connect(from, add(to, "generic.service", does()), pick("sync", "async"), { deny: true });
      else connect(from, add(to, kind === "store" ? "postgres" : "datadog", { latencyMs: 5 }), pick("sync", "async"));
    }
  }
  const ratePerSec = pick(20, 20, 20, 60, 1500);
  // A busy source beside them makes the dots larger for all: larger in every other run.
  const busy = next() < 0.2;
  if (busy) connect(add("busy", "client.browser"), add("busy-log", "generic.service", { latencyMs: 1 }), "async");
  const expectations = ["processed", "failed"].map((field, i) => ({
    id: `e${i}`,
    label: field,
    metric: { node: "web-api", field },
    op: "<=",
    value: 100,
  })) as Expectation[];
  return {
    diagram: {
      format: "diagrams/v2",
      planning: { revision: "p4-w3", requestRoutes: ROUTES },
      title: "D",
      direction: "LR",
      nodes,
      edges,
    } as unknown as DiagramFile,
    simulation: {
      id: "s",
      title: "S",
      seed,
      durationMs: DURATION_MS,
      expectations,
      ...(next() < 0.2 && { timeline: outage("web") }),
      traffic: [...sources, ...(busy ? ["busy"] : [])].map((node) => ({
        id: node,
        node,
        shape: { kind: "constant" as const, ratePerSec: node === "busy" ? 3000 : ratePerSec, durationMs: 4000 },
      })),
    },
  };
}

/** Away for a second while it sends. */
const outage = (node: string): Simulation["timeline"] =>
  (["down", "up"] as const).map((status, i) => ({ atMs: 1000 * (i + 1), action: { do: "status", node, status } }));

/** One run as Live plays it, read after every step: the last frame, and the most that waited anywhere in any. */
function live(diagram: DiagramFile, simulation: Simulation) {
  const luck = createLuck(simulation.seed!);
  const run = createSimulationRun(diagram, simulation, { seed: simulation.seed, luck });
  let backlog = 0;
  const waits = new Set(
    diagram.nodes.filter((n) => !diagram.edges.some((e) => e.to === n.id && e.props?.dlq)).map((n) => n.id),
  );
  while (!run.state().done) {
    run.step(STEP);
    for (const id of waits) backlog = Math.max(backlog, run.engine.measure({ node: id, field: "backlog" }) ?? 0);
  }
  const frame = realSnapshot(run.engine.snapshot());
  const sent = (id: string) => luck.messages.filter((m) => JSON.parse(m.kind)[0] === id).length * simulation.scale!;
  return { ...frame, sent, backlog: backlog * simulation.scale!, met: run.state().expectations.map((e) => e.status) };
}

const DESIGNS = Array.from({ length: 60 }, (_, i) => i + 1);
const SEEN = new Map<string, number>();
const saw = (what: string) => SEEN.set(what, (SEEN.get(what) ?? 0) + 1);

describe("every number in the table is the one that Live shows", { timeout: 30_000 }, () => {
  it.each(DESIGNS)("in design %i", (seed) => {
    const { diagram, simulation } = design(seed);
    const versions = { older: diagram, newer: diagram };
    const all = playVersions(versions, simulation);
    let step = all.next();
    while (!step.done) step = all.next();
    if (step.value.end !== "complete") throw new Error(step.value.end);
    const { rows } = tableOf(step.value.pairs, simulation.expectations)!;
    for (const i of [0, 1]) {
      const { nodes, edges, backlog, met, sent } = live(diagram, simulationFor(versions, simulation, i));
      for (const row of rows) {
        saw(row.kind);
        if (row.kind === "expectation") {
          if (row.older === 0 || row.older === RUNS)
            expect(met[simulation.expectations!.findIndex((e) => e.label === row.label)]).toBe(
              row.older ? "pass" : "fail",
            );
          continue;
        }
        if (row.kind === "backlog") {
          expect(row.older.most[i], "backlog").toBeCloseTo(backlog, 5);
          continue;
        }
        const node = nodes[row.node];
        if (row.kind === "component") {
          const counters = { rejected: 0, blocked: 0, ...node, lost: node.dropped };
          for (const kind of COUNTED) {
            if (counters[kind]) saw(kind);
            expect(row.older![kind][i], `${kind} at ${row.node}`).toBeCloseTo(counters[kind], 5);
          }
          continue;
        }
        if (row.kind === "time") {
          expect(row.older.samples[i]).toBeCloseTo(node.latency?.samples ?? 0, 5);
          if (row.older.ms.length === RUNS) expect(row.older.ms[i]).toBe(node.latency![row.percentile]);
          continue;
        }
        // Every request once, and each as the engine counts it.
        const of = (kind: Outcome) => row.older[kind][i];
        for (const kind of OUTCOMES) if (of(kind)) saw(kind);
        const all = sent(row.node);
        expect(row.older.sent[i]).toBeCloseTo(all, 5);
        expect(
          OUTCOMES.reduce((sum, kind) => sum + of(kind), 0),
          `all of ${row.node}`,
        ).toBeCloseTo(all, 5);
        expect(of("answered") + of("fallback")).toBeCloseTo(node.processed, 5);
        expect(of("fallback")).toBeCloseTo(node.degraded ?? 0, 5);
        expect(of("failed")).toBeCloseTo(node.failed, 5);
        // What fails at a source is dropped there, too.
        expect(of("failed") + of("lost")).toBeCloseTo(node.dropped, 5);
        expect(of("lost")).toBeLessThanOrEqual((node.outageDropped ?? 0) + 1e-5);
        const over = diagram.edges.filter((e) => e.from === row.node);
        // What a source waits for is told at its connections: under way, for a place in the pool, or for another try. Of
        // several, one or more can be open for the same request, and for one that has failed on another.
        const open = over.map((e) => {
          const call = edges[e.id].calls!;
          return call.inFlight + call.held + (call.backingOff ?? 0);
        });
        if (open.length === 1) expect(of("waiting"), `waiting at ${row.node}`).toBeCloseTo(open[0], 5);
        else {
          expect(of("waiting")).toBeGreaterThanOrEqual(Math.max(...open) - node.failed - 1e-5);
          expect(of("waiting")).toBeLessThanOrEqual(open.reduce((a, b) => a + b) + 1e-5);
        }
        for (const edge of over) {
          const calls = edges[edge.id].calls!;
          // Succeeded is counted there when the source has rules for its calls. Else each failure is for good.
          const got = calls.succeeded === undefined ? all - calls.failed : calls.succeeded + (calls.fallback ?? 0);
          expect(node.processed, `got over ${edge.id}`).toBeLessThanOrEqual(got + 1e-5);
          // No more than the other end did, but for a fallback's.
          expect(of("answered"), `done at ${edge.to}`).toBeLessThanOrEqual(nodes[edge.to].processed + 1e-5);
        }
      }
    }
  });

  it("and the designs have all there is to show", () => {
    for (const what of ["requests", "time", "component", "backlog", "expectation", ...COUNTED, ...OUTCOMES])
      expect(SEEN.get(what), what).toBeGreaterThan(2);
  });
});
