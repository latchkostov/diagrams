import { describe, expect, it } from "vitest";
import { createLuck } from "../../checks/commonLuck";
import type { DiagramEdge, DiagramFile, DiagramNode, Expectation, Simulation } from "../../model/types";
import { createSimulationRun } from "../../sim/simulation";
import { STEP } from "../../sim/timing";
import { realSnapshot } from "../../sim/units";
import { judge } from "./judge";
import { playVersions, simulationFor } from "./play";

// Every number in the table against what Live reads at the end of the same run: the engine's frame in real messages
// (src/sim/units.ts). On random designs, so that no number comes from an account of our own.

const DURATION_MS = 9_000;

/** A random number generator of its own (mulberry32), so that the designs are the same every time. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

const KINDS = ["service", "lambda", "queue", "cache", "store", "denied", "gateway", "monitoring"] as const;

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
    latencyMs: pick(5, 40, 300),
    jitter: pick(0, 0.4),
    concurrency: pick(1, 5, 50),
    failureRate: pick(0, 0, 0.3, 1),
    ...more,
  });
  const caller = () => ({
    ...(next() < 0.5 && { deadlineMs: pick(100, 500, 2500) }),
    ...(next() < 0.5 && {
      retry: { maxAttempts: 3, backoffMs: 30, strategy: "fixed", retryOn: ["transient", "timeout"] },
    }),
    ...(next() < 0.3 && { fallback: { latencyMs: 5 } }),
    ...(next() < 0.3 && { breaker: { minimumCalls: 10, failurePercent: 50, windowMs: 2000, openMs: 1000 } }),
  });
  const call = (from: string, to: string) => {
    const props = { caller: caller() };
    connect(from, to, "sync", Object.keys(props.caller).length ? props : undefined);
  };
  const sources = pick(["web"], ["web"], ["web", "app"]);
  for (const id of sources) {
    add(id, "client.browser");
    if (next() < 0.75) call(id, add(`${id}-api`, "generic.service", does()));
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
        connect(to, add(`${to}-worker`, "generic.service", does()), "async");
        call(`${to}-worker`, add(`${to}-db`, "postgres", { latencyMs: 5, concurrency: pick(2, 50) }));
        if (next() < 0.5) connect(to, add(`${to}-dead`, "generic.queue"), "async", { dlq: true });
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
      planning: { revision: "p4-w3" },
      title: "D",
      direction: "LR",
      nodes,
      edges,
    } as DiagramFile,
    simulation: {
      id: "s",
      title: "S",
      seed,
      durationMs: DURATION_MS,
      expectations,
      traffic: sources.map((node) => ({
        id: node,
        node,
        shape: { kind: "constant" as const, ratePerSec, durationMs: 4000 },
      })),
    },
  };
}

/** One run as Live plays it, read after every step: the last frame, and the most that waited anywhere in any. */
function live(diagram: DiagramFile, simulation: Simulation) {
  const run = createSimulationRun(diagram, simulation, { seed: simulation.seed, luck: createLuck(simulation.seed!) });
  let backlog = 0;
  const waits = new Set(
    diagram.nodes.filter((n) => !diagram.edges.some((e) => e.to === n.id && e.props?.dlq)).map((n) => n.id),
  );
  while (!run.state().done) {
    run.step(STEP);
    for (const id of waits) backlog = Math.max(backlog, run.engine.measure({ node: id, field: "backlog" }) ?? 0);
  }
  const frame = realSnapshot(run.engine.snapshot());
  return { ...frame, backlog: backlog * simulation.scale!, met: run.state().expectations.map((e) => e.status) };
}

const DESIGNS = Array.from({ length: 40 }, (_, i) => i + 1);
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
    const { rows } = judge(step.value.pairs, simulation.expectations)!;
    // The even and the odd runs have dots of different sizes.
    for (const i of [0, 1]) {
      const same = simulationFor(versions, simulation, i);
      const { nodes, edges, backlog, met } = live(diagram, same);
      for (const row of rows) {
        saw(row.kind);
        if (row.kind === "expectation") {
          expect(met[simulation.expectations!.findIndex((e) => e.label === row.label)]).toBe(
            row.older ? "pass" : "fail",
          );
          continue;
        }
        const shown = row.older[i];
        if (row.kind === "backlog") {
          expect(shown, "backlog").toBeCloseTo(backlog, 5);
          continue;
        }
        const node = nodes[row.node];
        if (row.kind === "time") expect(shown).toBe(node.latency![row.percentile]);
        else if (row.kind === "pace") expect(shown).toBeCloseTo(node.processed / 4, 5);
        else {
          expect(shown, `processed at ${row.node}`).toBeCloseTo(node.processed, 5);
          // What a source waits for is told at its one connection: under way, for a place in the pool, or for another try.
          const call = edges[diagram.edges.find((e) => e.from === row.node && e.kind === "sync")?.id ?? ""]?.calls;
          const counters = {
            ...node,
            fallback: node.degraded,
            waiting: call && call.inFlight + call.held + (call.backingOff ?? 0),
          };
          for (const [kind, values] of Object.entries(row.parts.older)) {
            saw(kind);
            expect(values[i], `${kind} at ${row.node}`).toBeCloseTo(
              (counters[kind as keyof typeof counters] as number | undefined) ?? 0,
              5,
            );
          }
        }
        // The caller's own count over its connection, where that is told apart: a second source for the same number.
        const [only, ...others] = diagram.edges.filter((e) => e.from === row.node);
        const own = edges[only?.id]?.calls;
        if (row.kind === "requests" && same.scale === 1 && !others.length && own?.requests !== undefined) {
          saw("checked twice");
          expect(shown).toBeCloseTo(own.succeeded! + (own.fallback ?? 0), 5);
        }
      }
    }
  });

  it("and the designs have all there is to show", () => {
    for (const what of ["requests", "pace", "time", "work", "backlog", "expectation", "checked twice"])
      expect(SEEN.get(what), what).toBeGreaterThan(5);
    for (const what of ["failed", "waiting", "fallback", "rejected"]) expect(SEEN.get(what), what).toBeGreaterThan(2);
  });
});
