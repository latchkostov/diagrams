import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode } from "../model/types";
import { mulberry32 } from "../sim/rng";
import { stencilRole } from "../stencils/roles";
import { costReport, termValue, type CostReport } from "./usage";

// The rules behind every row, on small diagrams nobody drew: a number is what its working multiplies to, and what
// isn't a number says why.

const READERS = ["aws.lambda", "azure.functions", "service.node", "gcp.cloud-run"];
const BROKERS = [
  "aws.sqs",
  "azure.service-bus.queue",
  "azure.storage-queue",
  "aws.sns",
  "azure.service-bus.topic",
  "gcp.pubsub",
  "aws.kinesis",
  "azure.event-hubs",
];
const ENDS = ["aws.dynamodb", "aws.s3", "aws.aurora", "aws.api-gateway", "generic.cdn", ...BROKERS, ...READERS];
const REVISIONS = [undefined, "p2", "p3-w1", "p3-w2", "p4"] as const;

function randomDiagram(seed: number, { linear = false } = {}): DiagramFile {
  const random = mulberry32(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const add = (stencil: string, props: Record<string, unknown> = {}) => {
    const id = `n${nodes.length}`;
    nodes.push({ id, stencil, label: id, x: nodes.length * 200, y: 0, props });
    return id;
  };
  const link = (from: string, to: string, kind: DiagramEdge["kind"], props: Record<string, unknown> = {}) =>
    edges.push({ id: `e${edges.length}`, from, to, kind, props });
  const component = (stencil: string) => {
    const role = stencilRole(stencil);
    if (role === "processor")
      return add(linear && stencil === "azure.functions" ? "aws.lambda" : stencil, {
        latencyMs: pick([0, 1, 5, 40, 250]),
        failureRate: pick([0, 0, 0.1, 0.5, 1]),
        // A reader that is full leaves more to the others.
        ...(linear ? { concurrency: 1_000_000 } : {}),
        costInputs: {
          ...(random() < 0.8 ? { memoryMB: pick([1, 128, 1024]) } : {}),
          ...(random() < 0.6 ? { batch: pick([1, 3, 10, 500]) } : {}),
        },
      });
    if (role === "store") return add(stencil, { costInputs: { writePercent: pick([undefined, 0, 30, 100]) } });
    return add(stencil, {
      maxDeliveryCount: pick([1, 2, 3, 5]),
      partitions: pick([1, 4]),
      messageKB: pick([undefined, 0.5, 64, 70, 900]),
      ingestUnits: pick([undefined, 2]),
    });
  };
  const revision = pick(REVISIONS);
  const retry = { maxAttempts: 3, backoffMs: 10, strategy: "fixed", retryOn: ["transient"] };
  const source = add("client.browser", { ratePerSec: pick([0.01, 1, 10, 300]) });
  const brokers: string[] = [];
  for (let i = 1 + Math.floor(random() * 3); i > 0; i--) {
    const broker = component(pick(BROKERS));
    brokers.push(broker);
    link(
      pick([source, ...nodes.filter((n) => stencilRole(n.stencil) === "processor").map((n) => n.id)]),
      broker,
      "async",
    );
    for (let j = 1 + Math.floor(random() * 2); j > 0; j--) link(broker, component(pick(READERS)), "async");
  }
  const workers = () => nodes.filter((n) => stencilRole(n.stencil) === "processor").map((n) => n.id);
  // Dead letters go anywhere: to a store, a function, another queue, or back to one there already is.
  for (const broker of brokers)
    if (random() < 0.7) {
      const end = random() < 0.3 ? pick(brokers) : component(pick(ENDS));
      if (end !== broker) link(broker, end, "async", { dlq: true });
      if (brokers.includes(end) || !BROKERS.includes(nodes.find((n) => n.id === end)!.stencil)) continue;
      const reader = component(pick(READERS));
      link(end, reader, "async");
      if (random() < 0.4) link(reader, broker, "async");
    }
  for (let i = Math.floor(random() * 4); i > 0; i--)
    link(pick([source, ...workers()]), component(pick(ENDS)), "sync", random() < 0.5 ? { caller: { retry } } : {});
  return {
    format: revision ? "diagrams/v2" : "diagrams/v1",
    title: `Seed ${seed}`,
    nodes,
    edges,
    ...(revision ? { planning: { revision } } : {}),
  };
}

const lines = (r: CostReport) => r.rows.flatMap((row) => row.lines.map((line) => ({ row, line })));
const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);
/** Paid by the hour, whatever arrives. */
const STANDING = new Set([
  "instanceHours",
  "vcpuSeconds",
  "gibSeconds",
  "vcpuHours",
  "gbHours",
  "shardHours",
  "unitHours",
]);

describe("on random diagrams", () => {
  it("every quantity is what its working multiplies to, or says why there's none", () => {
    let dead = 0;
    let unknown = 0;
    for (const seed of SEEDS)
      for (const { row, line } of lines(costReport(randomDiagram(seed)))) {
        const at = `seed ${seed}, ${row.id} (${row.stencil}), ${line.driver}`;
        if (line.quantity === undefined) {
          unknown++;
          expect(line.unknown, at).toBeDefined();
          expect(line.terms, at).toEqual([]);
          continue;
        }
        expect(line.unknown, at).toBeUndefined();
        expect(Number.isFinite(line.quantity), at).toBe(true);
        expect(line.terms.length, at).toBeGreaterThan(0);
        const worked = line.terms.reduce((sum, term) => sum + termValue(term), 0);
        expect(Math.abs(worked - line.quantity), at).toBeLessThanOrEqual(line.quantity * 1e-9);
        // The only true zeros show their reason: a share of nothing ("× 0%"), or work that takes no time ("× 0 ms").
        if (line.quantity === 0) {
          const reasons = line.terms[0].steps.filter((s) => !s.value).map((s) => s.kind);
          expect([["share"], ["duration"]], at).toContainEqual(reasons);
        }
        if (line.terms.some((term) => term.kind === "deadLettered")) {
          dead++;
          expect(row.notes, at).toContain("deadLetters");
        }
      }
    // The generator reaches what it's for.
    expect(dead).toBeGreaterThan(100);
    expect(unknown).toBeGreaterThan(100);
  });

  it("twice the traffic is twice every line that traffic makes", () => {
    let compared = 0;
    for (const seed of SEEDS) {
      const d = randomDiagram(seed, { linear: true });
      const once = costReport(d);
      d.nodes[0].props = { ratePerSec: (d.nodes[0].props!.ratePerSec as number) * 2 };
      const twice = lines(costReport(d));
      lines(once).forEach(({ row, line }, i) => {
        const at = `seed ${seed}, ${row.id} (${row.stencil}), ${line.driver}`;
        expect(twice[i].line.unknown, at).toBe(line.unknown);
        if (!line.quantity) return;
        compared++;
        const times = twice[i].line.quantity! / line.quantity;
        expect(Math.abs(times - (STANDING.has(line.driver) ? 1 : 2)), at).toBeLessThan(1e-4);
      });
    }
    expect(compared).toBeGreaterThan(1000);
  });
});
