import { describe, expect, it } from "vitest";
import { applyOps } from "../ai";
import { describeDiagram } from "../ai/describe";
import { runChecks } from "../checks/run";
import { trafficOf } from "../cost/traffic";
import { logReadersFixture } from "../lab/deliveryPolicyFixture";
import type { DiagramFile, PlanningModel } from "../model/types";
import { deliveryUpgradeBrokers, upgradeDelivery } from "../planning/migration";
import { createEngine } from "./engine";
import { assertLedgerInvariants, assertOutcomeInvariants } from "./resourceInvariants";

// Kinesis, Event Hubs and Lambda's way of reading a log (planning p4-w4).

/** Orders of two types; "Broken" ones fail on every attempt, because the lookup they need refuses them. */
function design(
  stencil: string,
  reader: string,
  { props = {}, dlq = false, revision = "p4-w4" as PlanningModel["revision"], reads = {} } = {},
): DiagramFile {
  return {
    format: "diagrams/v2",
    title: "Logs",
    planning: { revision },
    nodes: [
      { id: "shop", stencil: "client.browser", label: "Shop", x: 0, y: 0 },
      { id: "log", stencil, label: "Orders", x: 300, y: 0, props: { partitions: 1, ...props } },
      {
        id: "reader",
        stencil: reader,
        label: "Reader",
        x: 600,
        y: 0,
        props: { latencyMs: 50, jitter: 0, ...reads },
      },
      {
        id: "lookup",
        stencil: "generic.service",
        label: "Lookup",
        x: 900,
        y: 0,
        props: { failureRate: 1, latencyMs: 10, jitter: 0 },
      },
      ...(dlq ? [{ id: "dlq", stencil: "generic.queue", label: "Orders DLQ", x: 600, y: 200 }] : []),
    ],
    edges: [
      { id: "in", from: "shop", to: "log" },
      { id: "out", from: "log", to: "reader" },
      { id: "look", from: "reader", to: "lookup", kind: "sync", props: { filter: ["Broken"] } },
      ...(dlq ? [{ id: "dead", from: "log", to: "dlq", props: { dlq: true } }] : []),
    ],
  };
}

/** One broken order, then nine good ones. */
function play(d: DiagramFile, ms = 20_000) {
  const sim = createEngine({
    seed: 3,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
  });
  sim.load(d);
  sim.inject("shop", 1, { type: "Broken" });
  sim.step(200);
  sim.inject("shop", 9, { type: "Good" });
  sim.step(ms);
  const { nodes, inSystem: left } = sim.snapshot();
  const { reader, log } = nodes;
  return { done: reader.processed, failed: reader.failed, skipped: log.dropped, dead: log.deadLettered, left };
}

describe("a record that always fails", () => {
  it.each([
    ["azure.event-hubs", "azure.functions"],
    ["azure.event-hubs", "service.dotnet"],
    ["aws.kinesis", "service.java"],
  ])("%s read by %s: skipped after one attempt, and the rest go on", (stencil, reader) => {
    expect(play(design(stencil, reader))).toEqual({ done: 9, failed: 1, skipped: 1, dead: 0, left: 0 });
  });

  it.each(["aws.kinesis", "kafka.topic", "aws.msk"])("%s read by Lambda: it holds up its partition", (stencil) => {
    const { done, failed, skipped, left } = play(design(stencil, "aws.lambda"));
    expect([done, skipped, left]).toEqual([0, 0, 10]);
    expect(failed).toBeGreaterThan(100);
  });

  it("only its own partition: the others go on", () => {
    const { done, left } = play(design("aws.kinesis", "aws.lambda", { props: { partitions: 3 } }));
    expect(done).toBeGreaterThanOrEqual(5);
    expect(done + left).toBe(10);
  });

  it("Kafka with a dead-letter route: Lambda gives up after ten retries. Kinesis only when the record expires", () => {
    expect(play(design("kafka.topic", "aws.lambda", { dlq: true }))).toMatchObject({ done: 9, failed: 11, dead: 1 });
    expect(play(design("aws.kinesis", "aws.lambda", { dlq: true }))).toMatchObject({ done: 0, dead: 0, left: 10 });
  });

  it("Max deliveries limits Lambda too", () => {
    const props = { maxDeliveryCount: 3 };
    expect(play(design("aws.kinesis", "aws.lambda", { props }))).toMatchObject({ done: 9, failed: 3, skipped: 1 });
    expect(play(design("aws.kinesis", "aws.lambda", { props, dlq: true }))).toMatchObject({ failed: 3, dead: 1 });
  });

  it("before p4-w4 nothing changes: three deliveries for Kinesis and Event Hubs, ten for Kafka", () => {
    const at = { revision: "p4-w3" as const };
    expect(play(design("aws.kinesis", "aws.lambda", at))).toMatchObject({ done: 9, failed: 3, skipped: 1 });
    expect(play(design("azure.event-hubs", "azure.functions", at))).toMatchObject({ done: 9, failed: 3, skipped: 1 });
    expect(play(design("kafka.topic", "aws.lambda", at))).toMatchObject({ done: 9, failed: 10, skipped: 1 });
  });
});

describe("what the app says about it", () => {
  const failing = { reads: { failureRate: 0.5 } };
  const finding = (d: DiagramFile) => runChecks(d).findings.find((f) => f.id === "dead-letter:log");

  it("the check: Lambda holds up the partition, and the fix limits deliveries and adds a dead-letter queue", () => {
    const f = finding(design("aws.kinesis", "aws.lambda", failing))!;
    expect(f.title).toBe("A failed record holds up its partition");
    expect(f.fix?.ops?.[0]).toMatchObject({ op: "update", target: "log", props: { maxDeliveryCount: 5 } });
    expect(f.fix?.ops).toHaveLength(4);
    // A drawn route doesn't help on Kinesis while nothing limits the deliveries; on Kafka it does.
    expect(finding(design("aws.kinesis", "aws.lambda", { ...failing, dlq: true }))?.fix?.ops).toHaveLength(1);
    expect(finding(design("kafka.topic", "aws.lambda", { ...failing, dlq: true }))).toBeUndefined();
    // A route that doesn't take these records: Lambda gives up on its eleventh delivery, any other reader on its tenth.
    for (const [reader, times] of [
      ["aws.lambda", 11],
      ["generic.service", 10],
    ] as const) {
      const d = design("kafka.topic", reader, { ...failing, dlq: true });
      d.edges.find((e) => e.id === "dead")!.props!.filter = ["Refund"];
      const skipped = finding(d)!;
      expect(skipped.message).toContain(`records that fail ${times} times are skipped`);
      expect(skipped.words).toMatchObject({ policy: "skip", deliveries: times });
    }
    const props = { maxDeliveryCount: 5 };
    expect(finding(design("aws.kinesis", "aws.lambda", { ...failing, dlq: true, props }))).toBeUndefined();
  });

  it.each(["aws.sqs", "gcp.pubsub"])("%s with a Lambda consumer redelivers without blocking a partition", (stencil) => {
    for (const revision of ["p4-w3", "p4-w4"] as const) {
      const f = finding(design(stencil, "aws.lambda", { ...failing, revision }))!;
      expect(f.words).toMatchObject({ policy: "redrive" });
      expect(f.fix?.words).toMatchObject({ kind: "add-dlq" });
    }
  });

  it("limiting Lambda deliveries also repairs a dead-letter filter that would skip the failed record", () => {
    const d = design("aws.kinesis", "aws.lambda", { reads: { failureRate: 1 }, dlq: true });
    d.nodes[0].props = { messageType: "Broken" };
    d.edges.find((e) => e.id === "dead")!.props!.filter = ["Refund"];
    const fix = finding(d)!.fix!;
    const fixed = applyOps(d, fix.ops!).diagram;
    expect(finding(fixed)).toBeUndefined();
    expect(play(fixed)).toMatchObject({ skipped: 0, dead: 10, failed: 50 });
    expect(fix.label).toContain("Send every failed message to Orders DLQ");
  });

  it("the check: an Event Hubs event that fails is skipped", () => {
    const f = finding(design("azure.event-hubs", "azure.functions", failing))!;
    expect(f.title).toBe("Failed records are skipped");
    expect(f.message).toContain("records that fail once are skipped");
  });

  it("an agent's description", () => {
    const delivery = (d: DiagramFile) => describeDiagram(d);
    expect(delivery(design("aws.kinesis", "aws.lambda"))).toContain('"lambdaDeliveries":"unlimited"');
    expect(delivery(design("kafka.topic", "aws.lambda", { dlq: true }))).toContain('"lambdaDeliveries":11');
    expect(delivery(design("aws.kinesis", "aws.lambda", { revision: "p4-w3" }))).not.toContain("lambdaDeliveries");
  });

  it("the monthly report: Lambda works on each message until it succeeds, others once", () => {
    const attempts = (stencil: string, reader: string) => {
      const d = design(stencil, reader, { reads: { failureRate: 0.5 } });
      d.nodes[0].props = { ratePerSec: 1, messageType: "Good" };
      return trafficOf(d, {
        id: "s",
        title: "s",
        traffic: [{ id: "t", node: "shop", shape: { kind: "constant", ratePerSec: 1, durationMs: 60_000 } }],
      }).deliveries.get("out");
    };
    expect(attempts("aws.kinesis", "aws.lambda")).toMatchObject({ deliveries: 1, attempts: 2, handled: 1 });
    expect(attempts("aws.kinesis", "service.java")).toMatchObject({ deliveries: 1, attempts: 1, handled: 0.5 });
  });

  it("the upgrade: a saved p4-w3 diagram plays as before until its author asks, and hears what changes", () => {
    const d = design("aws.kinesis", "aws.lambda", { revision: "p4-w3" });
    expect(deliveryUpgradeBrokers(d)).toEqual([
      expect.objectContaining({
        nodeId: "log",
        before: { deadLetter: "route", deliveries: 3, redeliveryMs: 0 },
        after: { deadLetter: "skip", deliveries: Infinity, redeliveryMs: 0 },
      }),
    ]);
    expect(upgradeDelivery(d).planning?.revision).toBe("p4-w4");
    // Kafka and a plain consumer: no change.
    expect(deliveryUpgradeBrokers(design("kafka.topic", "service.java", { revision: "p4-w3" }))).toEqual([]);
  });
});

it("the Lab's fixture plays", () => {
  const sim = createEngine({ seed: 1 });
  sim.load(logReadersFixture());
  sim.setTraffic(true);
  sim.step(20_000);
  const { nodes } = sim.snapshot();
  expect(nodes.kinesis.backlog).toBeGreaterThan(20);
  expect(nodes.hubs.dropped).toBeGreaterThan(0);
  expect(nodes.hubs.backlog).toBeLessThan(5);
});
