import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode, PlanningModel } from "../model/types";
import { DELIVERY_POLICIES, LESSON_DELIVERY, vendorDelivery } from "../model/deliveryPolicy";
import { DELIVERY_EVIDENCE } from "../model/deliveryEvidence";
import { validateDiagram } from "../interop/native";
import { createEngine } from "./engine";
import { resolveNodeProps } from "./defaults";
import { deliveryLimit } from "./retryPolicy";
import { runChecks } from "../checks/run";
import { deliveryPolicyFixture } from "../lab/deliveryPolicyFixture";
import type { SimEngine } from "./types";

const P4: PlanningModel = { revision: "p4" };
const OLD: PlanningModel = { revision: "p3-w3" };

function broker(stencil: string, planning: PlanningModel | undefined, props = {}, withDlq = false): DiagramFile {
  const nodes: DiagramNode[] = [
    { id: "b", stencil, label: "orders", x: 0, y: 0, props },
    {
      id: "c",
      stencil: "generic.service",
      label: "worker",
      x: 200,
      y: 0,
      props: { failureRate: 1, latencyMs: 20, jitter: 0 },
    },
    ...(withDlq ? [{ id: "dlq", stencil: "generic.database", label: "parking", x: 200, y: 200 }] : []),
  ];
  const edges: DiagramEdge[] = [
    { id: "b-c", from: "b", to: "c", props: { travelMs: 20 } },
    ...(withDlq ? [{ id: "b-dlq", from: "b", to: "dlq", props: { dlq: true, travelMs: 20 } }] : []),
  ];
  return { format: "diagrams/v2", ...(planning ? { planning } : {}), title: "Delivery", nodes, edges };
}
function engine(d: DiagramFile): SimEngine {
  const sim = createEngine({ seed: 7 });
  sim.load(d);
  return sim;
}
function run(sim: SimEngine, ms: number): void {
  for (let t = 0; t < ms; t += 10) sim.step(10);
}
const resolved = (d: DiagramFile) => resolveNodeProps(d, d.nodes[0]);

describe("P4 per-broker delivery policy: resolution", () => {
  it("documents before p4 keep the lesson policy for every broker, even with authored policy keys", () => {
    for (const stencil of ["azure.service-bus.queue", "aws.sqs", "generic.queue"])
      for (const planning of [undefined, OLD]) {
        const props = resolved(broker(stencil, planning, { deadLetter: "built-in", redeliveryMs: 5000 }));
        // No policy keys at all, so older resolutions (and the parity goldens built from them) stay identical.
        expect(props).not.toHaveProperty("deadLetter");
        expect(props).not.toHaveProperty("redeliveryMs");
        expect(props.maxDeliveryCount).toBe(3);
      }
  });

  it("p4 vendors start from their own defaults; other brokers keep the lesson", () => {
    expect(resolved(broker("azure.service-bus.queue", P4))).toMatchObject({
      deadLetter: "built-in",
      maxDeliveryCount: 10,
      redeliveryMs: 0,
    });
    expect(resolved(broker("aws.sqs", P4))).toMatchObject({
      deadLetter: "redrive",
      maxDeliveryCount: 5,
      redeliveryMs: 30_000,
    });
    expect(resolved(broker("generic.queue", P4))).toMatchObject(LESSON_DELIVERY);
    expect(vendorDelivery("generic.service", "processor", P4)).toBeUndefined();
    // Non-brokers never carry policy keys, even at p4.
    expect(resolveNodeProps(broker("aws.sqs", P4), broker("aws.sqs", P4).nodes[1])).not.toHaveProperty("deadLetter");
  });

  it("authored values win over vendor defaults at p4", () => {
    const props = resolved(broker("aws.sqs", P4, { deadLetter: "built-in", maxDeliveryCount: 2, redeliveryMs: 1000 }));
    expect(props).toMatchObject({ deadLetter: "built-in", maxDeliveryCount: 2, redeliveryMs: 1000 });
    expect(resolved(broker("aws.sqs", P4, { deadLetter: "bogus" })).deadLetter).toBe("redrive");
  });

  it("every vendor policy cites a checked source for each field", () => {
    expect(Object.keys(DELIVERY_EVIDENCE).sort()).toEqual(Object.keys(DELIVERY_POLICIES).sort());
    for (const [id, { policy, lambda }] of Object.entries(DELIVERY_POLICIES))
      expect(DELIVERY_EVIDENCE[id].map((s) => s.key).sort()).toEqual(
        [...Object.keys(policy), ...(lambda ? ["lambda"] : [])].sort(),
      );
  });

  it("the file format accepts p4 and the policy keys", () => {
    const d = broker("aws.sqs", P4, { deadLetter: "redrive", redeliveryMs: 30_000 });
    expect(() => validateDiagram(d)).not.toThrow();
  });

  it("redrive has no delivery limit until a dead-letter connection exists", () => {
    const props = { deadLetter: "redrive" as const, maxDeliveryCount: 5 };
    expect(deliveryLimit({ props })).toBe(Infinity);
    expect(deliveryLimit({ props, dlq: {} })).toBe(5);
    expect(deliveryLimit({ props: { deadLetter: "built-in", maxDeliveryCount: 10 } })).toBe(10);
  });
});

describe("P4 per-broker delivery policy: playback", () => {
  it("before p4 a Service Bus queue drops after 3 deliveries without a dead-letter connection", () => {
    const sim = engine(broker("azure.service-bus.queue", OLD));
    sim.inject("b", 1);
    run(sim, 5000);
    const n = sim.snapshot().nodes;
    expect(n.c.failed).toBe(3);
    expect(n.b.dropped).toBe(1);
    expect(n.b.deadLettered).toBe(0);
  });

  it("a p4 Service Bus queue keeps a poison message in its built-in dead-letter queue after 10 deliveries", () => {
    const sim = engine(broker("azure.service-bus.queue", P4));
    sim.inject("b", 1);
    run(sim, 5000);
    const snap = sim.snapshot();
    expect(snap.nodes.c.failed).toBe(10);
    expect(snap.nodes.b.deadLettered).toBe(1);
    expect(snap.nodes.b.dropped).toBe(0);
    expect(snap.inSystem).toBe(0);
  });

  it("a drawn dead-letter connection still receives Service Bus dead letters (forwarding)", () => {
    const sim = engine(broker("azure.service-bus.queue", P4, {}, true));
    sim.inject("b", 1);
    run(sim, 5000);
    const n = sim.snapshot().nodes;
    expect(n.b.deadLettered).toBe(1);
    expect(n.dlq.processed).toBe(1);
  });

  it("a p4 SQS queue without a redrive policy waits out the visibility timeout and keeps redelivering", () => {
    const sim = engine(broker("aws.sqs", P4));
    sim.inject("b", 1);
    run(sim, 1000);
    expect(sim.snapshot().nodes.c.failed).toBe(1);
    run(sim, 29_000);
    // Still invisible: the next receive happens only after 30 s.
    expect(sim.snapshot().nodes.c.failed).toBe(1);
    run(sim, 100_000);
    const n = sim.snapshot().nodes;
    expect(n.c.failed).toBe(5);
    expect(n.b.dropped).toBe(0);
    expect(n.b.deadLettered).toBe(0);
    expect(sim.snapshot().inSystem).toBe(1);
  });

  it("a p4 SQS queue with a dead-letter connection redrives after maxReceiveCount", () => {
    const sim = engine(broker("aws.sqs", P4, { redeliveryMs: 0 }, true));
    sim.inject("b", 1);
    run(sim, 5000);
    const n = sim.snapshot().nodes;
    expect(n.c.failed).toBe(5);
    expect(n.b.deadLettered).toBe(1);
    expect(n.dlq.processed).toBe(1);
  });
});

describe("P4 per-broker delivery policy: the dead-letter check", () => {
  const deadLetters = (d: DiagramFile) =>
    runChecks(d)
      .findings.filter((f) => f.rule === "dead-letter")
      .map((f) => `${f.severity} ${f.message}`);

  it("still warns for a broker that drops, with its own delivery count", () => {
    expect(deadLetters(broker("azure.service-bus.queue", OLD))).toEqual([
      expect.stringMatching(/^warning .*run out of deliveries \(3\) are lost\.$/),
    ]);
    expect(deadLetters(broker("generic.queue", P4, { maxDeliveryCount: 4 }))).toEqual([
      expect.stringMatching(/\(4\) are lost/),
    ]);
  });

  it("stays quiet for a p4 Service Bus queue (built-in); an SQS queue without a redrive route loses nothing but warns of redelivery", () => {
    expect(deadLetters(broker("azure.service-bus.queue", P4))).toEqual([]);
    expect(deadLetters(broker("aws.sqs", P4))).toEqual([expect.stringMatching(/received again every 30 s/)]);
  });

  it("warns for a p4 broker whose authored policy drops", () => {
    expect(deadLetters(broker("azure.service-bus.queue", P4, { deadLetter: "route" }))).toEqual([
      expect.stringMatching(/\(10\) are lost/),
    ]);
  });
});

describe("P4 Lab fixture", () => {
  it("shows four different outcomes for the same failing worker", () => {
    const d = deliveryPolicyFixture();
    expect(() => validateDiagram(d)).not.toThrow();
    const sim = engine(d);
    sim.setTraffic(true);
    run(sim, 120_000);
    const n = sim.snapshot().nodes;
    expect(n.generic.dropped).toBeGreaterThan(0);
    expect(n.generic.deadLettered).toBe(0);
    expect(n.sb.dropped).toBe(0);
    expect(n.sqs.dropped).toBe(0);
    expect(n.sqs.deadLettered).toBe(0);
    // SQS waits 30 s between receives, so its worker sees far fewer attempts than Service Bus's.
    expect(n["sqs-worker"].failed).toBeLessThan(n["sb-worker"].failed);
    // The Kafka consumer retries in place and skips: drops at the topic, never a dead letter.
    expect(n.kafka.dropped).toBeGreaterThan(0);
    expect(n.kafka.deadLettered).toBe(0);
  });
});

describe("P4 revision plumbing", () => {
  it("enabling caching never lowers a p4 document; the delivery upgrade raises older documents to p4-w6", async () => {
    const { withCacheRules } = await import("../model/cacheEdits");
    const { upgradeDelivery } = await import("../planning/migration");
    const d: DiagramFile = {
      format: "diagrams/v2",
      planning: P4,
      title: "Edge",
      nodes: [{ id: "cdn", stencil: "generic.cdn", label: "CDN", x: 0, y: 0 }],
      edges: [],
    };
    expect(withCacheRules(d, "cdn").planning?.revision).toBe("p4");
    expect(withCacheRules({ ...d, planning: { revision: "p3-w2" } }, "cdn").planning?.revision).toBe("p3-w3");
    const old = broker("aws.sqs", OLD);
    const next = upgradeDelivery(old);
    expect(next.planning?.revision).toBe("p4-w6");
    expect(old.planning?.revision).toBe("p3-w3");
    expect(resolved(next)).toMatchObject({ deadLetter: "redrive", redeliveryMs: 30_000 });
  });
});

describe("P4 review follow-ups", () => {
  it("upgrading an older planning document adopts vendor defaults and pins no delivery keys", async () => {
    const { upgradeDelivery, legacyExport } = await import("../planning/migration");
    const p3 = broker("azure.service-bus.queue", { revision: "p3" });
    const next = upgradeDelivery(p3);
    expect(next.planning?.revision).toBe("p4-w6");
    for (const node of next.nodes) {
      expect(node.props ?? {}).not.toHaveProperty("deadLetter");
      expect(node.props ?? {}).not.toHaveProperty("redeliveryMs");
    }
    expect(next.nodes[0].props ?? {}).not.toHaveProperty("maxDeliveryCount");
    expect(resolved(next)).toMatchObject({ deadLetter: "built-in", maxDeliveryCount: 10 });
    // An authored limit survives the upgrade.
    const authored = upgradeDelivery(broker("azure.service-bus.queue", { revision: "p3" }, { maxDeliveryCount: 4 }));
    expect(resolved(authored).maxDeliveryCount).toBe(4);

    const exported = legacyExport(broker("aws.sqs", P4, { deadLetter: "redrive", redeliveryMs: 1000 }));
    for (const node of exported.diagram.nodes) {
      expect(node.props ?? {}).not.toHaveProperty("deadLetter");
      expect(node.props ?? {}).not.toHaveProperty("redeliveryMs");
    }
    expect(exported.losses).toEqual(
      expect.arrayContaining(["b.props.deadLetter", "b.props.redeliveryMs", expect.stringMatching(/vendor's policy/)]),
    );
  });

  it("slow motion ends a built-in dead letter at the broker with a seekable row", async () => {
    const { traceOnce } = await import("../trace/headless");
    const { buildScript } = await import("../live/slowmo/script");
    const { unfinishedAt } = await import("../live/slowmo/record");
    const { buildJourney } = await import("../trace/journey");
    const { stencilRole } = await import("../stencils/roles");
    const d = broker("azure.service-bus.queue", P4);
    const trace = traceOnce(d, { from: "b", deadLetter: true })!;
    expect(trace.steps.at(-1)?.kind).toBe("deadletter");
    const byId = new Map(d.nodes.map((n) => [n.id, n.stencil]));
    const script = buildScript({ trace, diagram: d, roleOf: (id) => stencilRole(byId.get(id) ?? "") });
    const beat = script.beats.find((b) => b.caption?.startsWith("Dead-lettered after 10 deliveries"));
    expect(beat).toMatchObject({ node: "b", tone: "danger" });
    const row = buildJourney(trace, d).rows.find((r) => r.kind === "deadletter")!;
    expect(script.rowStart.get(row.key)).toBe(beat!.start);
    expect(script.summary).toMatch(/^Dead-lettered · /);
    // A copy that stayed in a built-in dead-letter queue is finished, so another copy's position wins.
    const copy = { ...trace, steps: [...trace.steps, { ...trace.steps[0], id: 99, kind: "send" as const, node: "c" }] };
    expect(unfinishedAt(copy).node).toBe("c");
  });

  it("describe_diagram reports each p4 broker's resolved policy, and nothing before p4", async () => {
    const { describeDiagram } = await import("../ai/describe");
    const node = (d: DiagramFile) => JSON.parse(describeDiagram(d, { format: "json" })).nodes[0];
    expect(node(broker("aws.sqs", P4)).delivery).toEqual({
      deadLetter: "redrive",
      deliveries: "unlimited",
      redeliveryMs: 30_000,
    });
    expect(node(broker("aws.sqs", P4, {}, true)).delivery.deliveries).toBe(5);
    expect(node(broker("azure.service-bus.queue", OLD)).delivery).toBeUndefined();
    expect(describeDiagram(broker("azure.service-bus.queue", P4), {})).toContain(
      'delivery={"deadLetter":"built-in","deliveries":10,"redeliveryMs":0}',
    );
  });

  it("a checkpoint taken during an SQS visibility timeout restores to the same run", () => {
    const straight = engine(broker("aws.sqs", P4));
    straight.inject("b", 1);
    run(straight, 100_000);
    const resumed = engine(broker("aws.sqs", P4));
    resumed.inject("b", 1);
    run(resumed, 15_000);
    const saved = resumed.checkpoint();
    // Wander past the redelivery, then come back to the middle of the visibility timeout.
    run(resumed, 40_000);
    resumed.restore(saved);
    run(resumed, 85_000);
    expect(resumed.snapshot().nodes.c.failed).toBe(straight.snapshot().nodes.c.failed);
    expect(resumed.snapshot().nodes.c.failed).toBe(4);
  });

  it("in-place retries stop at the delivery count even when redrive leaves deliveries unlimited", () => {
    const d = broker("aws.sqs", P4);
    d.nodes[1].props = { ...d.nodes[1].props, retry: "inplace" };
    const sim = engine(d);
    sim.inject("b", 1);
    run(sim, 5_000);
    // Five attempts in place, then the consumer hands it back and SQS hides it for 30 s.
    expect(sim.snapshot().nodes.c.failed).toBe(5);
    run(sim, 20_000);
    expect(sim.snapshot().nodes.c.failed).toBe(5);
    run(sim, 10_000);
    // The next receive gets a fresh in-place budget of five attempts.
    expect(sim.snapshot().nodes.c.failed).toBe(10);
  });
});
