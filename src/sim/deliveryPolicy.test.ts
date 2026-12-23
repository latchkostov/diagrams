import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, DiagramNode, PlanningModel } from "../model/types";
import { DELIVERY_POLICIES, LESSON_DELIVERY, vendorDelivery } from "../model/deliveryPolicy";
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
        expect(props).toMatchObject({ deadLetter: "route", redeliveryMs: 0, maxDeliveryCount: 3 });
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
  });

  it("authored values win over vendor defaults at p4", () => {
    const props = resolved(broker("aws.sqs", P4, { deadLetter: "built-in", maxDeliveryCount: 2, redeliveryMs: 1000 }));
    expect(props).toMatchObject({ deadLetter: "built-in", maxDeliveryCount: 2, redeliveryMs: 1000 });
    expect(resolved(broker("aws.sqs", P4, { deadLetter: "bogus" })).deadLetter).toBe("redrive");
  });

  it("every vendor policy cites a checked source for each field", () => {
    for (const { policy, sources } of Object.values(DELIVERY_POLICIES))
      expect(sources.map((s) => s.key).sort()).toEqual(Object.keys(policy).sort());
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

  it("stays quiet for a p4 Service Bus queue (built-in) and an SQS queue without a redrive route", () => {
    expect(deadLetters(broker("azure.service-bus.queue", P4))).toEqual([]);
    expect(deadLetters(broker("aws.sqs", P4))).toEqual([]);
  });

  it("warns for a p4 broker whose authored policy drops", () => {
    expect(deadLetters(broker("azure.service-bus.queue", P4, { deadLetter: "route" }))).toEqual([
      expect.stringMatching(/\(10\) are lost/),
    ]);
  });
});

describe("P4 Lab fixture", () => {
  it("shows three different outcomes for the same failing worker", () => {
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
  });
});

describe("P4 revision plumbing", () => {
  it("enabling caching never lowers a p4 document; the delivery upgrade raises older documents to p4", async () => {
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
    expect(next.planning?.revision).toBe("p4");
    expect(old.planning?.revision).toBe("p3-w3");
    expect(resolved(next)).toMatchObject({ deadLetter: "redrive", redeliveryMs: 30_000 });
  });
});
