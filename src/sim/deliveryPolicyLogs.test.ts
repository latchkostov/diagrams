import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode, PlanningModel } from "../model/types";
import { DELIVERY_POLICIES, LESSON_DELIVERY } from "../model/deliveryPolicy";
import { DELIVERY_EVIDENCE } from "../model/deliveryEvidence";
import { createEngine } from "./engine";
import { resolveNodeProps } from "./defaults";
import { runChecks } from "../checks/run";
import type { SimEngine } from "./types";

// P4b (p4-w2): Kafka-style logs retry in place and skip; RabbitMQ, Storage Queue and Pub/Sub get vendor defaults.
const W2: PlanningModel = { revision: "p4-w2" };
const P4: PlanningModel = { revision: "p4" };

function broker(
  stencil: string,
  planning: PlanningModel | undefined,
  props: Record<string, unknown> = {},
  options: { withDlq?: boolean; travelMs?: number; failureRate?: number } = {},
): DiagramFile {
  const { withDlq = false, travelMs = 20, failureRate = 1 } = options;
  const nodes: DiagramNode[] = [
    { id: "src", stencil: "client.browser", label: "shoppers", x: -200, y: 0, props: { ratePerSec: 1 } },
    { id: "b", stencil, label: "orders", x: 0, y: 0, props },
    {
      id: "c",
      stencil: "generic.service",
      label: "worker",
      x: 200,
      y: 0,
      props: { failureRate, latencyMs: 20, jitter: 0 },
    },
    ...(withDlq ? [{ id: "dlq", stencil: "generic.database", label: "parking", x: 200, y: 200 }] : []),
  ];
  const edges: DiagramEdge[] = [
    { id: "src-b", from: "src", to: "b", kind: "async", props: { travelMs: 20 } },
    { id: "b-c", from: "b", to: "c", kind: "async", props: { travelMs } },
    ...(withDlq
      ? [{ id: "b-dlq", from: "b", to: "dlq", kind: "async" as const, props: { dlq: true, travelMs: 20 } }]
      : []),
  ];
  return { format: "diagrams/v2", ...(planning ? { planning } : {}), title: "Delivery", nodes, edges };
}
function engine(d: DiagramFile): SimEngine {
  const sim = createEngine({ seed: 7 });
  sim.load(d);
  sim.setTraffic(true);
  return sim;
}
function run(sim: SimEngine, ms: number): void {
  for (let t = 0; t < ms; t += 10) sim.step(10);
}
const resolved = (d: DiagramFile) =>
  resolveNodeProps(
    d,
    d.nodes.find((n) => n.id === "b")!,
  );

describe("P4b vendor defaults", () => {
  it("p4 documents keep the lesson policy for the families p4-w2 adds", () => {
    for (const stencil of ["kafka.topic", "aws.msk", "rabbitmq.queue", "azure.storage-queue", "gcp.pubsub"])
      expect(resolved(broker(stencil, P4))).toMatchObject(LESSON_DELIVERY);
    // p4's own vendors are unchanged.
    expect(resolved(broker("aws.sqs", P4))).toMatchObject({ deadLetter: "redrive", maxDeliveryCount: 5 });
  });

  it("p4-w2 resolves each new family's vendor defaults", () => {
    for (const stencil of ["kafka.topic", "confluent.cloud", "aws.msk"])
      expect(resolved(broker(stencil, W2))).toMatchObject({
        deadLetter: "skip",
        maxDeliveryCount: 10,
        redeliveryMs: 0,
      });
    expect(resolved(broker("rabbitmq.queue", W2))).toMatchObject({ deadLetter: "route", maxDeliveryCount: 20 });
    expect(resolved(broker("azure.storage-queue", W2))).toMatchObject({ deadLetter: "built-in", maxDeliveryCount: 5 });
    expect(resolved(broker("gcp.pubsub", W2))).toMatchObject({ deadLetter: "redrive", maxDeliveryCount: 5 });
  });

  it("every vendor entry cites a source for each of its values", () => {
    for (const id of Object.keys(DELIVERY_POLICIES)) {
      const sources = DELIVERY_EVIDENCE[id];
      const keys = new Set(sources.map((s) => s.key).filter((key) => key !== "lambda"));
      expect([...keys].sort(), id).toEqual(["deadLetter", "maxDeliveryCount", "redeliveryMs"]);
      for (const s of sources) expect(s.url, id).toMatch(/^https:\/\//);
    }
  });
});

describe("P4b playback", () => {
  it("a Kafka consumer retries in place: no return trip, so a record is skipped long before a requeue would be", () => {
    // A slow hop makes every broker round trip costly; in-place retries never take it.
    const skip = engine(broker("kafka.topic", W2, {}, { travelMs: 500 }));
    const requeue = engine(broker("kafka.topic", W2, { deadLetter: "route" }, { travelMs: 500 }));
    run(skip, 3000);
    run(requeue, 3000);
    expect(skip.snapshot().nodes.b.dropped).toBeGreaterThan(0);
    expect(requeue.snapshot().nodes.b.dropped).toBe(0);
  });

  it("a skipped record runs ten attempts and is dropped at the topic with its reason; a dead-letter topic keeps it", () => {
    const sim = engine(broker("kafka.topic", W2));
    run(sim, 20_000);
    const n = sim.snapshot().nodes;
    expect(n.b.dropped).toBeGreaterThan(0);
    expect(n.b.deadLettered).toBe(0);
    // Ten attempts per skipped record, give or take the record still retrying.
    expect(n.c.failed).toBeGreaterThanOrEqual(10 * n.b.dropped);
    expect(n.c.failed).toBeLessThan(10 * (n.b.dropped + 2));
    const drops = sim.snapshot().events.filter((e) => e.kind === "drop" && e.nodeId === "b");
    expect(drops.length).toBeGreaterThan(0);
    expect(drops[0].text).toContain("skipped after 10 deliveries");

    const routed = engine(broker("kafka.topic", W2, {}, { withDlq: true }));
    run(routed, 20_000);
    const r = routed.snapshot().nodes;
    expect(r.b.deadLettered).toBeGreaterThan(0);
    expect(r.b.dropped).toBe(0);
  });

  it("a Kafka consumer that is down hands records back as lag instead of burning its attempts", () => {
    const d = broker("kafka.topic", W2, {}, { failureRate: 0 });
    // Busy enough that records are mid-processing when the consumer goes down.
    d.nodes[0].props = { ratePerSec: 20 };
    d.nodes[2].props = { ...d.nodes[2].props, latencyMs: 500 };
    const sim = engine(d);
    run(sim, 2000);
    sim.setNodeStatus("c", "down");
    run(sim, 5000);
    sim.setNodeStatus("c", "up");
    run(sim, 5000);
    const n = sim.snapshot().nodes;
    expect(n.b.dropped).toBe(0);
    expect(n.b.deadLettered).toBe(0);
  });

  it("a Kafka consumer that goes down mid back-off hands the record back at once, keeping no slot while down", () => {
    // Every attempt fails and waits 5 s; the consumer goes down during the first wait.
    const sim = engine(broker("kafka.topic", W2, { redeliveryMs: 5000 }));
    run(sim, 1300);
    expect(sim.snapshot().nodes.c.inFlight).toBeGreaterThan(0);
    sim.setNodeStatus("c", "down");
    run(sim, 200);
    expect(sim.snapshot().nodes.c.inFlight).toBe(0);
    run(sim, 3000);
    const n = sim.snapshot().nodes;
    expect(n.c.inFlight).toBe(0);
    expect(n.b.dropped).toBe(0);
  });

  it("an authored skip doesn't run in a p4 document", () => {
    expect(resolved(broker("kafka.topic", P4, { deadLetter: "skip" })).deadLetter).toBe("route");
    expect(resolved(broker("kafka.topic", W2, { deadLetter: "skip" })).deadLetter).toBe("skip");
  });

  it("Storage Queue keeps poison messages after 5; RabbitMQ drops after 20; Pub/Sub keeps redelivering", () => {
    const storage = engine(broker("azure.storage-queue", W2));
    const rabbit = engine(broker("rabbitmq.queue", W2));
    const pubsub = engine(broker("gcp.pubsub", W2));
    for (const sim of [storage, rabbit, pubsub]) run(sim, 20_000);
    const s = storage.snapshot().nodes,
      r = rabbit.snapshot().nodes,
      p = pubsub.snapshot().nodes;
    expect(s.b.deadLettered).toBeGreaterThan(0);
    expect(s.b.dropped).toBe(0);
    expect(r.b.dropped).toBeGreaterThan(0);
    expect(r.c.failed).toBeGreaterThanOrEqual(20 * r.b.dropped);
    expect(p.b.dropped).toBe(0);
    expect(p.b.deadLettered).toBe(0);
  });
});

describe("P4b checks", () => {
  const finding = (d: DiagramFile) => runChecks(d).findings.find((f) => f.rule === "dead-letter");

  it("a Kafka topic without a dead-letter topic: records are skipped, not lost", () => {
    const f = finding(broker("kafka.topic", W2));
    expect(f?.severity).toBe("warning");
    expect(f?.message).toContain("skipped and never processed");
    expect(f?.message).toContain("10 times");
  });

  it("a redrive broker without a dead-letter queue warns that poison messages come back until they expire", () => {
    for (const stencil of ["aws.sqs", "gcp.pubsub"]) {
      const f = finding(broker(stencil, W2));
      expect(f?.severity, stencil).toBe("warning");
      expect(f?.title).toBe("Failed messages come back until they expire");
      expect(f?.fix?.label).toBe("Add dead-letter queue");
    }
    expect(finding(broker("aws.sqs", W2))?.message).toContain("every 30 s");
    // A consumer that can't fail: nothing to warn about.
    expect(finding(broker("aws.sqs", W2, {}, { failureRate: 0 }))).toBeUndefined();
    // Built-in dead-letter queues lose nothing.
    expect(finding(broker("azure.storage-queue", W2))).toBeUndefined();
  });
});

describe("P4b upgrade", () => {
  it("upgrades p4 to p4-w4 and lists only brokers whose policy changes", async () => {
    const { upgradeDelivery, deliveryUpgradeBrokers } = await import("../planning/migration");
    expect(upgradeDelivery(broker("kafka.topic", P4)).planning?.revision).toBe("p4-w4");
    const d = broker("kafka.topic", { revision: "p3-w3" });
    d.nodes.push(
      { id: "sb", stencil: "azure.service-bus.queue", label: "billing", x: 0, y: 300 },
      { id: "g", stencil: "generic.queue", label: "plain", x: 0, y: 600 },
      { id: "s", stencil: "aws.sqs", label: "emails", x: 0, y: 900 },
    );
    const rows = deliveryUpgradeBrokers(d);
    expect(rows.map((r) => r.nodeId)).toEqual(["b", "sb", "s"]);
    expect(rows[0]).toMatchObject({
      before: { deadLetter: "route", deliveries: 3 },
      after: { deadLetter: "skip", deliveries: 10 },
    });
    expect(rows[2].after).toEqual({ deadLetter: "redrive", deliveries: Infinity, redeliveryMs: 30_000 });
  });

  it("previews a routed redrive broker by what changes: SQS's delay shows, an unchanged Pub/Sub topic doesn't", async () => {
    const { deliveryUpgradeBrokers } = await import("../planning/migration");
    const sqs = broker("aws.sqs", { revision: "p3-w3" }, { maxDeliveryCount: 5 }, { withDlq: true });
    expect(deliveryUpgradeBrokers(sqs)).toEqual([
      expect.objectContaining({
        before: { deadLetter: "route", deliveries: 5, redeliveryMs: 0 },
        after: { deadLetter: "route", deliveries: 5, redeliveryMs: 30_000 },
      }),
    ]);
    const pubsub = broker("gcp.pubsub", P4, { maxDeliveryCount: 5 }, { withDlq: true });
    expect(deliveryUpgradeBrokers(pubsub)).toEqual([]);
  });

  it("a dependency drawn to a dead-letter queue doesn't count as its route", async () => {
    const { deliveryUpgradeBrokers } = await import("../planning/migration");
    const d = broker("aws.sqs", { revision: "p3-w3" });
    d.nodes.push({ id: "dlq", stencil: "aws.sqs", label: "orders-dlq", x: 200, y: 200 });
    d.edges.push({ id: "dep", from: "b", to: "dlq", kind: "async", relation: "depends" });
    expect(deliveryUpgradeBrokers(d)[0].after.deliveries).toBe(Infinity);
  });
});
