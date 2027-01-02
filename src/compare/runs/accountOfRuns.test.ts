import { describe, expect, it } from "vitest";
import { arrivalsOf } from "../../checks/arrivals";
import { buildContext } from "../../checks/context";
import { watch } from "../../checks/outageDamage";
import type { DiagramEdge, DiagramFile, DiagramNode, Simulation } from "../../model/types";
import { STEP } from "../../sim/timing";
import { judge, type RunRow } from "./judge";
import { playVersions, simulationFor } from "./play";

// What the table says arrived, against what the engine's own counters say was processed where each branch of a design
// ends. The expected numbers come from how the design was put together here, never from the graph of arrivals.

const DURATION_MS = 12_000;

/** A random number generator of its own (mulberry32), so that the designs are the same every time. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

/** Where a message that takes this branch can end: one of these. */
type Branch = string[];

interface Design {
  diagram: DiagramFile;
  simulation: Simulation;
  /** For each source, which all send as much: its branches, which each get a copy of every message. */
  sources: Branch[][];
  /** Messages can go round, so a place where they end can see one more than once. */
  loops: boolean;
}

const KINDS = ["plain", "limited", "monitoring", "queue", "dead letters", "read dead letters", "loop"] as const;
type Kind = (typeof KINDS)[number];

/** `only`: with one branch, of this kind, and as many messages that a dot stands for several. */
function design(seed: number, only?: Kind): Design {
  const next = random(seed);
  const pick = <T>(...of: T[]): T => of[Math.floor(next() * of.length)];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const add = (id: string, stencil: string, props: Record<string, unknown> = {}) => {
    nodes.push({ id, stencil, label: id, x: 0, y: 0, props });
    return id;
  };
  const send = (from: string, to: string, props?: object) =>
    edges.push({ id: `${from}-${to}`, from, to, kind: "async", ...(props && { props }) } as DiagramEdge);
  const service = (id: string, more: Record<string, unknown> = {}) =>
    add(id, "generic.service", {
      latencyMs: pick(5, 40, 200),
      jitter: 0,
      concurrency: pick(1, 5, 50),
      failureRate: pick(0, 0, 0.3, 1),
      ...more,
    });
  add("web", "client.browser");
  service("api", { failureRate: 0, concurrency: 100 });
  send("web", "api");
  const branches: Branch[] = [];
  let loops = false;
  const count = only ? 1 : pick(1, 1, 2, 3);
  for (let b = 0; b < count; b++) {
    const id = `b${b}`;
    const kind = only ?? pick(...KINDS);
    if (kind === "monitoring") {
      add(id, "datadog", { latencyMs: 10, concurrency: 50 });
      send("api", id);
      branches.push([id]);
    } else if (kind === "limited") {
      const limit = pick(1, 3, 10);
      add(id, "aws.lambda", {
        latencyMs: 10,
        jitter: 0,
        replicas: 1,
        concurrency: limit,
        scaling: { mode: "fixed" },
        admission: { concurrency: { limit } },
      });
      send("api", id);
      branches.push([id]);
    } else if (kind === "plain" || kind === "loop") {
      service(id);
      send("api", id);
      service(`${id}-end`);
      send(id, `${id}-end`);
      if (kind === "loop") {
        loops = true;
        send(id, "api", { share: 0.2 });
      }
      branches.push([`${id}-end`]);
    } else {
      add(id, "generic.queue", { maxDeliveryCount: pick(1, 3) });
      send("api", id);
      service(`${id}-worker`);
      send(id, `${id}-worker`);
      const ends = [`${id}-worker`];
      if (kind !== "queue") {
        add(`${id}-dead`, "generic.queue");
        send(id, `${id}-dead`, { dlq: true });
      }
      if (kind === "read dead letters") {
        ends.push(add(`${id}-store`, "postgres", { latencyMs: 5 }));
        send(`${id}-dead`, `${id}-store`);
      }
      branches.push(ends);
    }
  }
  // One more source, all of which goes to monitoring.
  const watched = !only && next() < 0.25;
  if (watched) {
    add("probe", "client.browser");
    add("probes", "datadog", { latencyMs: 10, concurrency: 50 });
    send("probe", "probes");
  }
  const shape = { kind: "constant" as const, ratePerSec: only ? 6000 : pick(10, 40, 40, 1500), durationMs: 6000 };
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
      traffic: ["web", ...(watched ? ["probe"] : [])].map((node) => ({ id: node, node, shape })),
    },
    sources: [branches, ...(watched ? [[["probes"]]] : [])],
    loops,
  };
}

/** What each component processed in each run, by the engine's own counters, in messages. */
function processedIn(diagram: DiagramFile, simulation: Simulation, runs: number): ((id: string) => number)[] {
  return Array.from({ length: runs }, (_, i) => {
    const same = simulationFor({ older: diagram, newer: diagram }, simulation, i);
    const ctx = buildContext(diagram);
    const { run } = watch(ctx, arrivalsOf(ctx, same), same);
    while (!run.state().done) run.step(STEP);
    return (id) => (run.engine.measure({ node: id, field: "processed" }) ?? 0) * same.scale!;
  });
}

const DESIGNS: [name: string, seed: number, only?: Kind][] = [
  ...Array.from({ length: 48 }, (_, i): [string, number] => [`random ${i + 1}`, i + 1]),
  ...KINDS.filter((kind) => kind !== "loop").map((kind): [string, number, Kind] => [`scaled, ${kind}`, 1, kind]),
];
const SHOWN: string[] = [];

describe("the account of a run agrees with the engine's counters", () => {
  it.each(DESIGNS)("in design: %s", (name, seed, only) => {
    const { diagram, simulation, sources, loops } = design(seed, only);
    const all = playVersions({ older: diagram, newer: diagram }, simulation);
    let step = all.next();
    while (!step.done) step = all.next();
    if (step.value.end !== "complete") throw new Error(step.value.end);
    const { pairs } = step.value;
    const { rows } = judge(pairs)!;
    const processed = processedIn(diagram, simulation, pairs.length);
    const arrived = rows.find((r): r is RunRow & { kind: "arrived" } => r.kind === "arrived")?.older;
    if (arrived) SHOWN.push(name);
    pairs.forEach(({ older }, i) => {
      const sent = (older.sent * older.scale) / sources.length;
      const total = (of: (ended: number[]) => number) => ended.reduce((sum, source) => sum + of(source), 0);
      const ended = sources.map((branches) =>
        branches.map((ends) => ends.reduce((sum, id) => sum + processed[i](id), 0)),
      );
      if (arrived) {
        // All of a message has arrived once every branch is done with it, and not before.
        expect(arrived[i], "no more than each branch processed").toBeLessThanOrEqual(
          total((n) => Math.min(...n)) + 1e-6,
        );
        if (!loops) {
          const least = total((all) => Math.max(0, sent - all.reduce((missed, n) => missed + (sent - n), 0)));
          expect(arrived[i], "no fewer than got to all ends").toBeGreaterThanOrEqual(least - 1e-6);
        }
      }
      if (older.harmed === false && !older.left && !loops)
        for (const n of ended.flat()) expect(n, "everything, when nothing was lost").toBeCloseTo(sent, 5);
    });
  });

  it("and is shown for enough of them to matter", () => {
    expect(SHOWN.length).toBeGreaterThan(DESIGNS.length / 4);
    expect(SHOWN.length).toBeLessThan(DESIGNS.length);
  });
});
