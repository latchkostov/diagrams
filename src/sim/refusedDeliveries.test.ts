import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import type { Quota } from "../model/admission";
import { newPlanningProps } from "../model/planning";
import type { DiagramFile, PlanningModel } from "../model/types";
import { stencilRole } from "../stencils/roles";
import { propertyRuns, propertyTimeout } from "../test/fastCheck";
import { analyzeCapacity } from "./capacity";
import { createEngine } from "./engine";
import { assertLedgerInvariants, assertOutcomeInvariants, assertResourceInvariants } from "./resourceInvariants";
import type { ResourceState } from "./resourceInvariants";
import type { RealNodeMetrics, SimEngine } from "./types";
import { realSnapshot } from "./units";

vi.setConfig({ testTimeout: propertyTimeout(60_000) });

// What a broker does with work a managed component has no room for (planning p4-w3).
// The vendors' behaviour and its sources: docs/research/queue-to-managed.md.

type Revision = PlanningModel["revision"];
type Props = Record<string, unknown>;
interface Case {
  broker?: string;
  target?: string;
  brokerProps?: Props;
  targetProps?: Props;
  dlq?: boolean;
  rate?: number;
  revision?: Revision;
}
const FOUR = { concurrency: 4, scaling: "fixed" };
const perSecond = (amount: number, burst = amount): Quota => ({
  id: "rate",
  unit: "requests",
  amount,
  burst,
  windowMs: 1000,
  algorithm: "token-bucket",
});

/** A client, a broker and a component, with what the library gives each of them. */
function design({
  broker = "aws.sqs",
  target = "aws.lambda",
  brokerProps,
  targetProps,
  dlq,
  rate = 20,
  revision = "p4-w3",
}: Case): DiagramFile {
  const planning: PlanningModel = { revision };
  const node = (id: string, stencil: string, props: Props = {}) => ({
    id,
    stencil,
    label: id,
    x: 0,
    y: 0,
    props: { ...newPlanningProps(stencilRole(stencil), planning, stencil), ...props } as Props,
  });
  return {
    format: "diagrams/v2",
    title: "Refused deliveries",
    planning,
    nodes: [
      node("client", "client.browser", { ratePerSec: rate }),
      node("broker", broker, brokerProps),
      node("target", target, { jitter: 0, ...targetProps }),
      ...(dlq ? [node("dlq", broker)] : []),
    ],
    edges: [
      { id: "in", from: "client", to: "broker" },
      { id: "out", from: "broker", to: "target" },
      ...(dlq ? [{ id: "dead", from: "broker", to: "dlq", props: { dlq: true } }] : []),
    ],
  };
}

function engine(
  d: DiagramFile,
  scale = 1,
  onState?: (s: ResourceState) => void,
  seed = 7,
  injectRepresented?: number,
): SimEngine {
  const sim = createEngine({
    injectRepresented,
    seed,
    scale,
    maxParticles: 0,
    verifyLedger: assertLedgerInvariants,
    verifyOutcomes: assertOutcomeInvariants,
    verifyResources(s) {
      assertResourceInvariants(s);
      onState?.(s);
    },
  });
  sim.load(d);
  return sim;
}

/** Traffic for a while, then what each component did, in real messages. */
function play(c: Case, ms = 30_000, scale = 1) {
  const sim = engine(design(c), scale);
  sim.setTraffic(true);
  sim.step(ms);
  const { nodes } = realSnapshot(sim.snapshot());
  return { sim, target: nodes.target, broker: nodes.broker, dlq: nodes.dlq as RealNodeMetrics | undefined };
}

describe("a queue or topic in front of a component with a concurrency limit", () => {
  // Twenty a second for four calls of 250 ms (sixteen a second): it falls behind by four a second.
  it.each<[string, Case]>([
    ["SQS to Lambda", { targetProps: FOUR }],
    ["SQS to Lambda with a dead-letter queue", { targetProps: FOUR, dlq: true }],
    ["SQS to Lambda, allocated concurrency", { targetProps: { maxConcurrency: 4 } }],
    ["Service Bus to Azure Functions", { broker: "azure.service-bus.queue", target: "azure.functions" }],
    ["Storage Queue to Azure Functions", { broker: "azure.storage-queue", target: "azure.functions" }],
    ["Pub/Sub to Cloud Functions", { broker: "gcp.pubsub", target: "gcp.cloud-functions" }],
    ["Pub/Sub to Cloud Run", { broker: "gcp.pubsub", target: "gcp.cloud-run" }],
    ["SNS to Lambda", { broker: "aws.sns", targetProps: FOUR }],
    ["EventBridge to Lambda", { broker: "aws.eventbridge", targetProps: FOUR }],
  ])("%s: the work it has no room for waits, and none is lost", (_, c) => {
    const { target, broker, dlq } = play(c);
    expect(target.rejected ?? 0).toBe(0);
    expect(broker.dropped + broker.deadLettered + (dlq?.backlog ?? 0)).toBe(0);
    expect(target.processed).toBeGreaterThan(440);
    expect(target.processed).toBeLessThanOrEqual(480);
    expect(broker.backlog).toBeGreaterThan(100);
  });

  it("lost the same work before p4-w3, and saved diagrams still play that way", () => {
    const { target, broker } = play({ targetProps: FOUR, revision: "p4-w2" });
    expect(target.rejectionReasons).toEqual({ concurrency: target.rejected });
    expect(target.rejected).toBeGreaterThan(150);
    expect(broker.backlog + broker.deadLettered + broker.dropped).toBe(0);
  });

  it("works through what waited once the traffic stops", () => {
    const { sim } = play({ targetProps: FOUR });
    sim.setTraffic(false);
    sim.step(30_000);
    const { nodes } = sim.snapshot();
    expect(nodes.target.processed).toBe(600);
    expect(sim.snapshot().inSystem).toBe(0);
  });

  it("still refuses requests sent straight to it, and lets the queue wait", () => {
    const d = design({ targetProps: FOUR });
    d.edges.push({ id: "direct", from: "client", to: "target" });
    const sim = engine(d);
    sim.setTraffic(true);
    sim.step(20_000);
    const { target, broker } = sim.snapshot().nodes;
    expect(target.rejected).toBeGreaterThan(50);
    expect(broker.backlog).toBeGreaterThan(50);
    expect(broker.dropped + broker.deadLettered).toBe(0);
    sim.setTraffic(false);
    sim.step(60_000);
    // Every direct request was answered or refused, and every queued one was worked on.
    const after = sim.snapshot().nodes.target;
    expect(after.processed + after.rejected!).toBe(800);
    expect(sim.snapshot().inSystem).toBe(0);
  });

  it("shares an account's concurrency: two functions wait for the same calls", () => {
    const d = design({ targetProps: { scaling: "auto" }, rate: 40 });
    d.planning!.sharedAllocations = [{ id: "lambda-account-region", maxInFlight: 5 }];
    d.nodes.push({ ...structuredClone(d.nodes[2]), id: "other", label: "other" });
    d.nodes.push({ ...structuredClone(d.nodes[1]), id: "queue2", label: "queue2" });
    d.edges.push({ id: "in2", from: "client", to: "queue2" }, { id: "out2", from: "queue2", to: "other" });
    let most = 0;
    const sim = engine(d, 1, (s) => {
      for (const [key, busy] of s.admission!.inFlight) if (key.includes("shared")) most = Math.max(most, busy);
    });
    sim.setTraffic(true);
    sim.step(20_000);
    const { target, other, broker, queue2 } = sim.snapshot().nodes;
    expect(most).toBe(5);
    expect((target.rejected ?? 0) + (other.rejected ?? 0)).toBe(0);
    expect(target.processed + other.processed).toBeGreaterThan(350);
    expect(target.processed).toBeGreaterThan(50);
    expect(other.processed).toBeGreaterThan(50);
    expect(broker.backlog + queue2.backlog).toBeGreaterThan(1000);
  });
});

describe("a log in front of a function", () => {
  it.each(["aws.kinesis", "kafka.topic"])("%s: one call for each partition, in order, and none refused", (broker) => {
    for (const targetProps of [{}, FOUR]) {
      let busiest = 0;
      const sim = engine(design({ broker, targetProps, rate: 40 }), 1, (s) => {
        for (const n of s.nodes) if (n.id === "target") busiest = Math.max(busiest, [...n.working].length);
      });
      sim.setTraffic(true);
      sim.step(20_000);
      const { target, broker: log } = sim.snapshot().nodes;
      expect(busiest).toBe(3);
      expect(target.rejected).toBe(0);
      expect(target.processed).toBeGreaterThan(220);
      expect(log.backlog).toBeGreaterThan(400);
    }
  });

  it("a function with fewer calls than partitions keeps to its own limit", () => {
    const { target } = play({ broker: "kafka.topic", targetProps: { ...FOUR, concurrency: 2 } }, 20_000);
    expect(target.rejected).toBe(0);
    expect(target.processed).toBeGreaterThan(145);
    expect(target.processed).toBeLessThanOrEqual(160);
  });

  it("waits for a rate limit too, instead of spending its attempts and skipping records", () => {
    const { target, broker } = play({
      broker: "kafka.topic",
      target: "generic.external-api",
      targetProps: { latencyMs: 20, api: { quotas: [perSecond(10)] } },
    });
    expect(target.rejected).toBe(0);
    expect(broker.dropped).toBe(0);
    expect(target.processed).toBeGreaterThan(280);
    expect(target.processed).toBeLessThanOrEqual(311);
    expect(broker.backlog).toBeGreaterThan(200);
  });
});

describe("a queue in front of an API with a rate limit", () => {
  const api = { api: { quotas: [perSecond(10)] } };
  it("RabbitMQ delivers a refused message again, and gives up after its last delivery", () => {
    const { target, broker } = play({ broker: "rabbitmq.queue", target: "generic.external-api", targetProps: api });
    expect(target.processed).toBeGreaterThan(290);
    // Every refusal is a delivery: far more calls than messages.
    expect(target.rejected!).toBeGreaterThan(1000);
    expect(target.rejectionReasons).toEqual({ "rate: requests": target.rejected });
    expect(broker.dropped).toBeGreaterThan(50);
  });

  it("moves it to the dead-letter queue once it has been delivered as often as allowed", () => {
    const sim = engine(
      design({
        target: "generic.external-api",
        targetProps: { api: { quotas: [perSecond(1)] } },
        brokerProps: { maxDeliveryCount: 3, redeliveryMs: 100 },
        dlq: true,
      }),
    );
    sim.inject("broker", 10);
    sim.step(20_000);
    const { target, broker, dlq } = sim.snapshot().nodes;
    expect(target.processed + broker.deadLettered).toBe(10);
    expect(dlq.backlog).toBe(broker.deadLettered);
    expect(broker.deadLettered).toBeGreaterThan(0);
    expect(broker.dropped).toBe(0);
    // Three deliveries each for the ones it gave up on, and fewer for the ones that got through in the end.
    expect(target.rejected).toBeGreaterThanOrEqual(3 * broker.deadLettered);
  });

  it("hides a refused SQS message for its visibility timeout, then delivers it", () => {
    const sim = engine(design({ target: "generic.external-api", targetProps: { api: { quotas: [perSecond(1)] } } }));
    sim.inject("broker", 2);
    sim.step(20_000);
    expect(sim.snapshot().nodes.target).toMatchObject({ processed: 1, rejected: 1 });
    sim.step(20_000);
    expect(sim.snapshot().nodes.target).toMatchObject({ processed: 2, rejected: 1 });
  });

  it("tells one journey of it: refused, delivered again, done", () => {
    const sim = createEngine({ seed: 7, traceHistory: 10 });
    sim.load(
      design({
        target: "generic.external-api",
        brokerProps: { redeliveryMs: 1000 },
        targetProps: { api: { quotas: [perSecond(1)] } },
      }),
    );
    sim.inject("broker", 2);
    sim.step(20_000);
    const traces = sim.tracer.recent().map(({ rootId }) => sim.tracer.get(rootId)!);
    const refused = traces.find((x) => x.steps.some((s) => s.kind === "reject"))!;
    expect(refused.steps.filter((s) => ["reject", "retry", "end"].includes(s.kind)).map((s) => s.kind)).toEqual([
      "reject",
      "retry",
      "end",
    ]);
    expect(refused.steps.find((s) => s.kind === "reject")).toMatchObject({ returned: true, reason: "rate: requests" });
    const summary = sim.tracer.recent().find((s) => s.rootId === refused.rootId)!;
    expect(summary).toMatchObject({ retries: 1, dropped: false, done: true });
    expect(summary.rejected).toBeUndefined();
  });
});

describe("the same at any sampling scale", () => {
  it.each([1, 2, 10, 50])("%i real messages in a dot: four calls at most, and nothing lost", (scale) => {
    let most = 0;
    const d = design({ targetProps: FOUR, rate: 200 });
    const sim = engine(d, scale, (s) => {
      for (const [key, busy] of s.admission!.inFlight) if (key.includes("slots")) most = Math.max(most, busy);
    });
    sim.setTraffic(true);
    sim.step(10_000);
    const { target, broker } = realSnapshot(sim.snapshot()).nodes;
    expect(most).toBeCloseTo(4, 6);
    expect(target.rejected).toBe(0);
    expect(broker.dropped + broker.deadLettered).toBe(0);
    expect(target.processed).toBeGreaterThan(140);
    expect(target.processed).toBeLessThanOrEqual(160);
  });

  it.each([1, 10])("a log keeps to one call for each partition at scale %i", (scale) => {
    const { target } = play({ broker: "aws.kinesis", targetProps: FOUR, rate: 100 }, 20_000, scale);
    expect(target.rejected).toBe(0);
    expect(target.processed).toBeGreaterThan(215);
    expect(target.processed).toBeLessThanOrEqual(240);
  });

  it("an API takes what its rate budget covers of a dot, and the rest is delivered again", () => {
    for (const scale of [1, 20]) {
      const sim = engine(
        design({
          broker: "azure.service-bus.queue",
          brokerProps: { maxDeliveryCount: 1000, redeliveryMs: 500 },
          target: "generic.external-api",
          targetProps: { api: { quotas: [perSecond(5)] } },
        }),
        scale,
      );
      sim.inject("broker", 100 / scale);
      sim.step(60_000);
      const { nodes } = realSnapshot(sim.snapshot());
      expect(nodes.target.processed).toBeCloseTo(100, 6);
      expect(sim.snapshot().inSystem).toBe(0);
    }
  });
});

describe("the same through faults, edits and checkpoints", () => {
  const arbCase = fc.record({
    broker: fc.constantFrom("aws.sqs", "generic.queue", "azure.service-bus.queue", "gcp.pubsub", "kafka.topic"),
    target: fc.constantFrom("aws.lambda", "azure.functions", "generic.external-api", "openai", "aws.api-gateway"),
    calls: fc.constantFrom(1, 2, 5, 40),
    rate: fc.option(fc.constantFrom(1, 5, 30), { nil: undefined }),
    failureRate: fc.constantFrom(0, 0.3),
    retry: fc.constantFrom("requeue", "inplace"),
    dlq: fc.boolean(),
    scale: fc.constantFrom(1, 3, 10),
    dots: fc.integer({ min: 1, max: 40 }),
    /** Its dots stand for the same messages whatever the scale becomes; a whole one otherwise follows it. */
    sized: fc.boolean(),
    seed: fc.integer({ min: 1, max: 1000 }),
    events: fc.array(
      fc.record({
        after: fc.integer({ min: 10, max: 1500 }),
        what: fc.constantFrom("pause", "down", "up", "more", "fewer", "checkpoint", "scale", "partitions"),
      }),
      { maxLength: 6 },
    ),
  });
  type RunCase = typeof arbCase extends fc.Arbitrary<infer T> ? T : never;
  const FAILS = { failureRate: 0.3 } as const;
  it("every message is worked on, dead-lettered or dropped by its broker", () => {
    fc.assert(
      fc.property(arbCase, (c) => {
        const sink = stencilRole(c.target) !== "processor";
        const api = { maxInFlight: c.calls, ...(c.rate ? { quotas: [perSecond(c.rate, Math.max(c.rate, 1))] } : {}) };
        const d = design({
          ...c,
          brokerProps: { redeliveryMs: 200, maxDeliveryCount: 4 },
          targetProps: {
            latencyMs: 100,
            failureRate: c.failureRate,
            retry: c.retry,
            retryBackoffMs: 50,
            api,
            ...(sink ? {} : { concurrency: c.calls, scaling: "fixed" }),
          },
        });
        let parked: ResourceState | undefined;
        const sim = engine(d, c.scale, (state) => (parked = state), c.seed, c.sized ? c.scale : undefined);
        sim.inject("broker", c.dots);
        const sent = c.dots * c.scale;
        let scale = c.scale;
        // Counted in dots of the scale of the moment, so each stretch at one scale is added up on its own.
        let ended = 0;
        let counted = 0;
        const count = () => {
          const { target, broker } = sim.snapshot().nodes;
          const dots = target.processed + target.dropped + broker.dropped + broker.deadLettered;
          ended += (dots - counted) * scale;
          counted = dots;
        };
        for (const { after, what } of c.events) {
          sim.step(after);
          if (what === "pause") sim.setNodeStatus("target", "paused");
          if (what === "down") sim.setNodeStatus("target", "down");
          if (what === "up") sim.setNodeStatus("target", "up");
          if (what === "more" || what === "fewer") {
            const calls = what === "more" ? c.calls + 3 : 1;
            sim.setNodeProps("target", {
              api: { ...api, maxInFlight: calls },
              ...(sink ? {} : { concurrency: calls }),
            });
          }
          if (what === "partitions") sim.setNodeProps("broker", { partitions: 1 });
          if (what === "checkpoint") sim.restore(sim.checkpoint());
          if (what === "scale") {
            count();
            sim.setScale((scale = scale === 1 ? 10 : 1));
          }
        }
        sim.setNodeStatus("target", "up");
        // Whatever happened, all of it ends, and all of it is accounted for: only dead letters stay.
        const over = () => {
          const dead = [...(parked?.nodes ?? [])].find((node) => node.id === "dlq");
          return sim.snapshot().inSystem === [...(dead?.queue ?? [])].length;
        };
        // One message a second at the slowest, and each up to four times.
        for (let s = 0; s < 4 * 10 * c.dots + 60 && !over(); s += 10) sim.step(10_000);
        expect(over()).toBe(true);
        count();
        if (c.sized || !c.events.some((e) => e.what === "scale")) expect(ended).toBeCloseTo(sent, 5);
        const { target } = realSnapshot(sim.snapshot()).nodes;
        // With no rate limit nothing is ever refused, and with no failures either nothing is given up on.
        if (!c.rate) expect(target.rejected).toBe(0);
        if (!c.rate && !c.failureRate && !c.events.length) expect(target.processed).toBeCloseTo(sent, 6);
      }),
      {
        numRuns: propertyRuns(60),
        examples: (
          [
            // The scale changes while a dot waits, is retried in place or is split.
            [{ target: "aws.lambda", retry: "inplace", scale: 10 }, [10, "scale"], [280, "down"], [20, "pause"]],
            [
              { target: "openai", retry: "inplace", scale: 3 },
              [310, "scale"],
              [100, "pause"],
              [10, "down"],
              [65, "pause"],
              [445, "pause"],
            ],
            [{ target: "azure.functions", scale: 3, dots: 5 }, [10, "more"], [800, "scale"]],
            // It arrives while the function is paused.
            [{ target: "aws.lambda", scale: 10 }, [144, "pause"]],
            // Retries in place and work that has its call wait for each other's call or thread, once the limit is lower.
            [{ target: "openai", retry: "inplace", ...FAILS, seed: 433 }, [10, "more"], [300, "fewer"], [10, "down"]],
            [
              { broker: "kafka.topic", target: "azure.functions", calls: 40, ...FAILS, scale: 3, dots: 8 },
              [56, "up"],
              [1354, "pause"],
              [10, "fewer"],
            ],
            [
              {
                broker: "generic.queue",
                target: "azure.functions",
                calls: 2,
                rate: 30,
                retry: "inplace",
                ...FAILS,
                scale: 3,
                dots: 18,
                seed: 7,
              },
              [217, "checkpoint"],
              [1354, "more"],
              [185, "pause"],
              [1195, "fewer"],
              [1001, "down"],
            ],
            // Split time and again by a rate limit, down to its last request.
            [{ target: "aws.api-gateway", calls: 5, rate: 1, scale: 3, dots: 32 }],
          ] as [Partial<RunCase>, ...[number, RunCase["events"][number]["what"]][]][]
        ).map(([given, ...events]) => [
          {
            broker: "aws.sqs",
            target: "aws.lambda",
            calls: 1,
            rate: undefined,
            failureRate: 0,
            retry: "requeue",
            dlq: false,
            scale: 1,
            dots: 1,
            sized: true,
            seed: 1,
            ...given,
            events: events.map(([after, what]) => ({ after, what })),
          },
        ]),
      },
    );
  });

  it("before p4-w3, a component without a broker in front plays exactly the same", () => {
    const run = (revision: Revision) => {
      const d = design({ targetProps: FOUR, revision });
      d.edges = [{ id: "direct", from: "client", to: "target" }];
      const sim = createEngine({ seed: 3 });
      sim.load(d);
      sim.setTraffic(true);
      sim.step(10_000);
      return sim.snapshot();
    };
    expect(run("p4-w3")).toEqual(run("p4-w2"));
  });
});

describe("Show capacity", () => {
  it("sizes a log's readers by its partitions", () => {
    const { nodes } = analyzeCapacity(design({ broker: "aws.kinesis", targetProps: FOUR }));
    expect(nodes.broker.capacity).toBeCloseTo(12, 6);
  });
});
