import { describe, expect, it } from "vitest";
import { emptyInputs, freePlaySimulation } from "../live/capacityModel";
import { capacityView } from "../live/capacityView";
import type { DiagramFile, PlanningModel } from "../model/types";
import { analyzeCapacity } from "../sim/capacity";
import { resolveNodeProps } from "../sim/defaults";
import { design, engine, quota, real, type Props } from "../test/waitingDesigns";
import { runChecks } from "./index";

// What a design can do is said in four places: the analysis, Show capacity, Checks and the playback. Here they agree on
// every kind of limit a managed component behind a queue or log can have (planning p4-w3).

type Nodes = Parameters<typeof design>[0];
type Edges = Parameters<typeof design>[1];
interface Case {
  nodes: Nodes;
  edges: Edges;
  shared?: Partial<PlanningModel>;
  /** The part to change, named by the analysis, Show capacity and Checks alike. */
  limit: string;
  /** What it has no room for: waits in front of it, or is refused. */
  beyond: "waits" | "refused";
}
const src = (ratePerSec: number): [string, Props] => ["client.browser", { ratePerSec }];
const QUICK = { redeliveryMs: 200, maxDeliveryCount: 3 };
const FOUR = { scaling: "fixed", concurrency: 4, latencyMs: 250 };
const endpoint = (id: string, behaviour?: Props) => ({ id, method: "POST", path: `/${id}`, behaviour });
const through = (
  rate: number,
  broker: Nodes[string],
  target: Nodes[string],
  edge: Props = {},
): Pick<Case, "nodes" | "edges"> => ({
  nodes: { src: src(rate), q: broker, api: target },
  edges: [
    ["src", "q"],
    ["q", "api", edge],
  ],
});
/** Two of the same, each with its own queue and traffic. */
const twice = (
  rate: number,
  broker: Nodes[string],
  target: Nodes[string],
  rate2 = rate,
): Pick<Case, "nodes" | "edges"> => ({
  nodes: { src: src(rate), q: broker, api: target, src2: src(rate2), q2: broker, api2: target },
  edges: [
    ["src", "q"],
    ["q", "api"],
    ["src2", "q2"],
    ["q2", "api2"],
  ],
});
const ACCOUNT = { sharedAllocations: [{ id: "acct", maxInFlight: 4 }] };
const BUDGET = { sharedQuotas: [quota(10, { id: "sq" })] };
const budgeted = { latencyMs: 50, api: { maxInFlight: 10, quotas: [quota(10, { sharedGroup: "sq" })] } };

const CASES: Record<string, Case> = {
  "a function's concurrency": { ...through(20, ["aws.sqs"], ["aws.lambda", FOUR]), limit: "api", beyond: "waits" },
  "an API's calls": {
    ...through(20, ["aws.sqs"], ["generic.external-api", { latencyMs: 250, api: { maxInFlight: 2 } }]),
    limit: "api",
    beyond: "waits",
  },
  "an endpoint's calls, below a higher rate limit": {
    ...through(
      20,
      ["aws.sqs"],
      [
        "generic.external-api",
        {
          latencyMs: 250,
          api: { maxInFlight: 50, quotas: [quota(100)] },
          endpoints: [endpoint("ep", { maxInFlight: 2 })],
        },
      ],
      { endpointId: "ep" },
    ),
    limit: "api",
    beyond: "waits",
  },
  "an account's calls, below a higher rate limit": {
    ...through(
      20,
      ["aws.sqs"],
      ["generic.external-api", { latencyMs: 250, api: { sharedConcurrency: "acct", quotas: [quota(100)] } }],
    ),
    shared: { sharedAllocations: [{ id: "acct", maxInFlight: 2 }] },
    limit: "api",
    beyond: "waits",
  },
  "an account's calls, shared by two functions": {
    ...twice(12, ["aws.sqs"], ["aws.lambda", { scaling: "auto", latencyMs: 250, api: { sharedConcurrency: "acct" } }]),
    shared: ACCOUNT,
    limit: "api",
    beyond: "waits",
  },
  "an account's calls, shared by two functions that read logs": {
    ...twice(
      12,
      ["kafka.topic", { partitions: 6 }],
      ["aws.lambda", { scaling: "auto", latencyMs: 250, api: { sharedConcurrency: "acct" } }],
    ),
    shared: ACCOUNT,
    limit: "api",
    beyond: "waits",
  },
  "an account's calls, one function busier than the other": {
    ...twice(
      24,
      ["aws.sqs"],
      ["aws.lambda", { scaling: "auto", latencyMs: 250, api: { sharedConcurrency: "acct" } }],
      3,
    ),
    shared: ACCOUNT,
    limit: "api",
    beyond: "waits",
  },
  "a rate limit shared by two APIs behind logs, one busier than the other": {
    ...twice(20, ["kafka.topic", { partitions: 2 }], ["generic.external-api", budgeted], 3),
    shared: BUDGET,
    limit: "api",
    beyond: "waits",
  },
  "a rate limit shared by two APIs behind queues, one busier than the other": {
    ...twice(20, ["aws.sqs", QUICK], ["generic.external-api", budgeted], 4),
    shared: BUDGET,
    limit: "api",
    beyond: "refused",
  },
  "an API's rate limit": {
    ...through(20, ["aws.sqs", QUICK], ["generic.external-api", { latencyMs: 50, api: { quotas: [quota(10)] } }]),
    limit: "api",
    beyond: "refused",
  },
  "a rate limit shared by two APIs behind queues": {
    ...twice(10, ["aws.sqs", QUICK], ["generic.external-api", budgeted]),
    shared: BUDGET,
    limit: "api",
    beyond: "refused",
  },
  "a rate limit shared by two APIs behind logs": {
    ...twice(10, ["kafka.topic", { partitions: 2 }], ["generic.external-api", budgeted]),
    shared: BUDGET,
    limit: "api",
    beyond: "waits",
  },
  "the rate limit of an endpoint quicker than its function": {
    ...through(
      30,
      ["aws.sqs", QUICK],
      ["aws.lambda", { ...FOUR, endpoints: [endpoint("fast", { latencyMs: 50, quotas: [quota(20)] })] }],
      { endpointId: "fast" },
    ),
    limit: "api",
    beyond: "refused",
  },
  "a function's concurrency, below a higher rate limit": {
    ...through(30, ["aws.sqs", QUICK], ["aws.lambda", { ...FOUR, api: { quotas: [quota(20)] } }]),
    limit: "api",
    beyond: "waits",
  },
  "a log's partitions": {
    ...through(20, ["kafka.topic", { partitions: 2 }], ["aws.lambda", { ...FOUR, concurrency: 40 }]),
    limit: "q",
    beyond: "waits",
  },
  "a log's partitions, at a quicker endpoint": {
    ...through(
      80,
      ["kafka.topic", { partitions: 3 }],
      ["generic.external-api", { latencyMs: 250, api: {}, endpoints: [endpoint("fast", { latencyMs: 50 })] }],
      { endpointId: "fast" },
    ),
    limit: "q",
    beyond: "waits",
  },
  "the rate limit of a log's reader": {
    ...through(20, ["kafka.topic"], ["openai", { latencyMs: 50, api: { maxInFlight: 10, quotas: [quota(10)] } }]),
    limit: "api",
    beyond: "waits",
  },
  "a request that costs more than the whole budget": {
    ...through(
      5,
      ["kafka.topic", QUICK],
      ["openai", { latencyMs: 50, api: { quotas: [quota(50, { unit: "tokens" })], costPerRequest: { tokens: 100 } } }],
    ),
    limit: "api",
    beyond: "refused",
  },
  "an endpoint that isn't there": {
    ...through(
      10,
      ["aws.sqs", QUICK],
      ["generic.external-api", { api: { maxInFlight: 10 }, endpoints: [endpoint("real")] }],
      { endpointId: "gone" },
    ),
    limit: "api",
    beyond: "refused",
  },
  "an endpoint that isn't there, read from a log": {
    ...through(
      10,
      ["kafka.topic", QUICK],
      ["generic.external-api", { api: { maxInFlight: 10 }, endpoints: [endpoint("real")] }],
      { endpointId: "gone" },
    ),
    limit: "api",
    beyond: "refused",
  },
};

const WARM = 10_000;
const TIME = 30_000;
/** Each component's figures a second, once the first burst is over. */
function play(d: DiagramFile) {
  const sim = engine(d);
  sim.setTraffic(true);
  sim.step(WARM);
  const before = real(sim);
  sim.step(TIME);
  const after = real(sim);
  return (id: string) => {
    const each = (what: "processed" | "rejected" | "backlog") =>
      (((after[id][what] ?? 0) - (before[id][what] ?? 0)) * 1000) / TIME;
    return { processed: each("processed"), rejected: each("rejected"), backlog: each("backlog") };
  };
}

describe("the analysis, Show capacity, Checks and playback agree about", () => {
  it.each(Object.entries(CASES))("%s", (_, { nodes, edges, shared, limit, beyond }) => {
    const d = design(nodes, edges, shared);
    const analysis = analyzeCapacity(d);
    const played = play(d);
    for (const [from, to] of edges.filter(([id]) => id.startsWith("q"))) {
      const api = analysis.nodes[to];
      const queue = analysis.nodes[from];
      const { processed, rejected } = played(to);
      // As much gets through as the analysis says, and what doesn't waits or is refused as it says.
      const most = Math.min(api.offered, api.capacity, queue.capacity);
      expect(processed, `${to} processed`).toBeGreaterThan(most * 0.93 - 0.05);
      expect(processed, `${to} processed`).toBeLessThan(most * 1.07 + 0.05);
      if (Math.max(api.utilization, queue.utilization) <= 1) {
        // Quiet enough for its share, whatever the other one is sent.
        expect(processed, `${to} keeps up`).toBeGreaterThan(api.offered * 0.93);
        expect(queue.utilization, `${from} keeps up`).toBeLessThanOrEqual(1);
        continue;
      }
      expect(rejected > 0.2, `${to} refuses`).toBe(beyond === "refused");
      expect(!!api.queued, `${to} queued`).toBe(beyond === "waits");
      if (beyond === "waits") {
        expect(played(from).backlog, `${from} falls behind`).toBeGreaterThan((queue.offered - most) * 0.8);
        expect(queue.capacity, `${from} capacity`).toBeCloseTo(most, 6);
      } else expect(queue.utilization, `${from} keeps up`).toBeLessThanOrEqual(1);
    }
    expect(analysis.bottleneck?.id).toBe(limit);
    const view = capacityView(d, freePlaySimulation(d, emptyInputs()));
    expect(view.top?.id).toBe(limit);
    if (limit === "api") {
      const advice = Number.isFinite(view.top!.utilization) ? /Increase allocation|Reduce calls/ : /.*/;
      expect(view.detail).toMatch(advice);
      expect(view.detail.includes("Increase allocation")).toBe(beyond === "waits");
    }
    const finding = runChecks(d).findings.find((f) => f.rule === "capacity")!;
    expect(finding.target).toBe(limit);
    expect(finding.message.includes("may be rejected")).toBe(beyond === "refused");
  });
});

// "0 queued" beside hundreds that come back looks like a contradiction, so the two counts must keep to their side: what
// waits for room is queued, and what was refused waits for its next try.
describe("what waits for its next try is what the analysis says is refused:", () => {
  it.each(Object.entries(CASES))("%s", (_, { nodes, edges, shared }) => {
    const d = design(nodes, edges, shared);
    const analysis = analyzeCapacity(d);
    const sim = engine(d);
    sim.setTraffic(true);
    sim.step(20_000);
    const before = real(sim);
    let waiting = 0;
    for (let i = 0; i < 100; i++) {
      sim.step(100);
      for (const [from] of edges.filter(([id]) => id.startsWith("q")))
        waiting += (real(sim)[from].redelivering ?? 0) / 100;
    }
    const after = real(sim);
    let expected = 0;
    for (const [from, to] of edges.filter(([id]) => id.startsWith("q"))) {
      const refused = ((after[to].rejected ?? 0) - (before[to].rejected ?? 0)) / 10;
      const node = d.nodes.find((n) => n.id === from)!;
      const { deadLetter, redeliveryMs } = resolveNodeProps(d, node);
      // Each refusal but a message's last one sends it back to wait out its delay. A log's reader keeps it in hand.
      if (analysis.nodes[to].queued) expect(refused, `${to} refuses`).toBeLessThan(0.2);
      if (deadLetter !== "skip") expected += (refused * redeliveryMs!) / 1000;
    }
    if (!expected) expect(waiting).toBe(0);
    else {
      expect(waiting).toBeGreaterThan(expected * 0.5);
      expect(waiting).toBeLessThan(expected * 1.1);
    }
  });
});

it("names the component, not its queue, whatever the numbers round to", () => {
  for (let i = 1; i < 60; i++) {
    const api = { latencyMs: 37 + i * 13, api: { sharedConcurrency: "acct" } };
    const d = design(
      ...(Object.values(twice(30 + i / 7, ["aws.sqs"], ["generic.external-api", api])) as [Nodes, Edges]),
      { sharedAllocations: [{ id: "acct", maxInFlight: 1 + (i % 3) }] },
    );
    const analysis = analyzeCapacity(d);
    if (analysis.nodes.api.utilization < 1) continue;
    expect(analysis.nodes.q.utilization).toBe(analysis.nodes.api.utilization);
    expect(analysis.bottleneck?.id).toBe("api");
  }
});
