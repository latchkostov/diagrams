import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { design, engine, quota, real } from "../test/waitingDesigns";
import { propertyRuns, propertyTimeout } from "../test/fastCheck";

vi.setConfig({ testTimeout: propertyTimeout(60_000) });

// Rate budgets count real requests, however many of them a dot stands for: what one request can't pay is never let in,
// and a dot is only ever cut between requests (planning p4-w3).

const tokens = (burst: number, amount = burst) => quota(amount, { id: "tok", unit: "tokens", burst });
const QUICK = { redeliveryMs: 200, maxDeliveryCount: 2 };

describe("a request that costs more than a full budget", () => {
  it.each([1, 10])("never gets in beside one that fits, at scale %i", (scale) => {
    const d = design(
      {
        log: ["kafka.topic", { ...QUICK, partitions: 2 }],
        api: [
          "openai",
          {
            latencyMs: 80,
            api: { maxInFlight: 3, quotas: [tokens(50)] },
            endpoints: [
              { id: "bad", method: "POST", path: "/bad", behaviour: { costPerRequest: { tokens: 100 } } },
              { id: "ok", method: "POST", path: "/ok", behaviour: { costPerRequest: { tokens: 10 }, maxInFlight: 2 } },
            ],
          },
        ],
      },
      [
        ["log", "api", { endpointId: "bad", group: "g1" }],
        ["log", "api", { endpointId: "ok", group: "g2" }],
      ],
    );
    d.edges.forEach((e, i) => (e.id = `e${i}`));
    const sim = engine(d, scale);
    sim.inject("log", 20 / scale);
    sim.step(200);
    sim.setNodeStatus("api", "paused");
    sim.step(200);
    sim.setNodeStatus("api", "up");
    sim.step(60_000);
    const { api, log } = real(sim);
    expect(api.processed).toBeCloseTo(20, 6);
    expect(log.dropped).toBeCloseTo(20, 6);
    expect(sim.snapshot().inSystem).toBe(0);
  });

  it("isn't let in as a part of a dot smaller than one request", () => {
    const d = design(
      {
        q: ["generic.queue", QUICK],
        api: ["openai", { latencyMs: 80, api: { quotas: [tokens(50)], costPerRequest: { tokens: 100 } } }],
      },
      [["q", "api"]],
    );
    const sim = engine(d, 1, 0.4);
    sim.inject("q", 5);
    sim.step(30_000);
    expect(real(sim).api.processed).toBe(0);
    expect(real(sim).q.dropped).toBeCloseTo(2, 6);
  });
});

it("cuts dots between requests only, and every one of them is worked on, given up on or still here", () => {
  const arb = fc.record({
    broker: fc.constantFrom("aws.sqs", "generic.queue", "azure.service-bus.queue", "kafka.topic"),
    target: fc.constantFrom("generic.external-api", "openai", "aws.lambda", "aws.api-gateway"),
    scale: fc.constantFrom(1, 2, 3, 7, 10, 50),
    dots: fc.integer({ min: 1, max: 12 }),
    /** What each of two endpoints asks of one budget. */
    costs: fc.tuple(fc.constantFrom(1, 3, 7, 10, 33, 100, 101), fc.constantFrom(1, 3, 7, 10, 33, 100, 101)),
    burst: fc.constantFrom(1, 5, 10, 50, 100),
    refill: fc.constantFrom(0.3, 1, 2.5),
    calls: fc.constantFrom(1, 2, 3, 40),
    pause: fc.boolean(),
    seed: fc.integer({ min: 1, max: 1000 }),
  });
  fc.assert(
    fc.property(arb, (c) => {
      const d = design(
        {
          a: [c.broker, QUICK],
          b: [c.broker, QUICK],
          api: [
            c.target,
            {
              latencyMs: 60,
              ...(c.target === "aws.lambda" ? { scaling: "fixed", concurrency: c.calls } : {}),
              api: { maxInFlight: c.calls, quotas: [tokens(c.burst, c.burst * c.refill)] },
              endpoints: c.costs.map((cost, i) => ({
                id: `e${i}`,
                method: "POST",
                path: `/${i}`,
                behaviour: { costPerRequest: { tokens: cost } },
              })),
            },
          ],
        },
        [
          ["a", "api", { endpointId: "e0" }],
          ["b", "api", { endpointId: "e1" }],
        ],
      );
      const sim = engine(d, c.scale, undefined, c.seed);
      sim.inject("a", c.dots);
      sim.inject("b", c.dots);
      const sent = c.dots * c.scale;
      const whole = (n: number, what: string) => expect(Math.abs(n - Math.round(n)), what).toBeLessThan(1e-6);
      const check = () => {
        const nodes = real(sim);
        for (const n of [nodes.api, nodes.a, nodes.b]) {
          whole(n.processed, "processed");
          whole(n.dropped, "dropped");
          whole(n.rejected ?? 0, "rejected");
        }
        const cost = (i: number) => c.costs[i];
        const fits = [0, 1].filter((i) => cost(i) <= c.burst).length;
        expect(nodes.api.processed).toBeLessThanOrEqual(fits * sent + 1e-6);
        return nodes;
      };
      for (let s = 0; s < 6; s++) {
        sim.step(150);
        if (c.pause && s === 1) sim.setNodeStatus("api", "paused");
        if (c.pause && s === 3) sim.setNodeStatus("api", "up");
        check();
      }
      sim.step(30_000);
      check();
      // SQS without a dead-letter queue delivers a refused message until it's kept no longer: a larger budget takes
      // whatever still waits, so all that came in is counted.
      sim.setNodeProps("api", { ...d.nodes[2].props, api: { maxInFlight: 40, quotas: [tokens(200)] } });
      for (let i = 0; i < 40 && sim.snapshot().inSystem; i++) sim.step(30_000);
      const { api, a, b } = real(sim);
      expect(sim.snapshot().inSystem).toBe(0);
      expect(api.processed + a.dropped + b.dropped + a.deadLettered + b.deadLettered).toBeCloseTo(2 * sent, 5);
    }),
    { numRuns: propertyRuns(60) },
  );
});
