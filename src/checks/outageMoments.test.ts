import { describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { drillSource, replayOf } from "../test/drillSource";
import { lossy, neverBack, quiet, quota } from "../test/drillCases";
import { edge, fast, node } from "../test/outages";
import { buildContext } from "./context";
import type { Account } from "./outageDamage";
import { queuesOf } from "./outageMoments";
import type { OutageOutcome } from "./outagePlan";
import { sweepOutages } from "./outageSweep";

const file = (nodes: DiagramFile["nodes"], edges: DiagramFile["edges"], over: Partial<DiagramFile> = {}) =>
  ({ format: "diagrams/v1", title: "T", planning: { revision: "p3-w2" }, nodes, edges, ...over }) as DiagramFile;

/** 20 a second, all the way to a store. */
const calls = file(
  [node("web", "client.browser", { ratePerSec: 20 }), node("api", "service.node", fast), node("db", "postgres")],
  [edge("web", "api"), edge("api", "db")],
);
/** 10 a second into a queue, and a worker that can handle 40. */
const jobs = file(
  [
    node("web", "client.browser", { ratePerSec: 10 }),
    node("queue", "aws.sqs"),
    node("worker", "service.node", { latencyMs: 50, concurrency: 2, replicas: 1 }),
    node("db", "postgres"),
  ],
  [edge("web", "queue", "async"), edge("queue", "worker", "async"), edge("worker", "db", "async")],
);

describe("the moments of an outage", () => {
  it("has the ranking's own numbers, for a component, a boundary and a connection", () => {
    const d = {
      ...calls,
      groups: [{ id: "g", label: "Ours", x: 0, y: 0, width: 9, height: 9 }],
      nodes: [
        ...calls.nodes.map((n) => (n.id === "web" ? n : { ...n, group: "g" })),
        node("other", "service.node", fast),
      ],
      edges: [...calls.edges, edge("web", "other", "async")],
    };
    const ranked = new Map<string, OutageOutcome>();
    for (const step of sweepOutages(d)) if (step.kind === "outcome") ranked.set(step.outcome.node, step.outcome);
    for (const only of [
      { kind: "component", id: "db" },
      { kind: "boundary", id: "g" },
      { kind: "connection", id: "api-db" },
    ] as const)
      expect(replayOf(d, only).outcome, only.kind).toEqual(ranked.get(only.id));
    expect(ranked.size).toBeGreaterThanOrEqual(3);
  });

  it("isn't worked out unless one outage asks for it", () => {
    for (const opts of [{}, { moments: true }, { only: { kind: "component", id: "db" } }] as const)
      for (const step of sweepOutages(calls, opts)) expect(step).not.toHaveProperty("moments");
  });

  it("says who notices, and when: whoever waits, and whoever waits for them", () => {
    const { moments } = replayOf(calls, { kind: "component", id: "db" });
    expect(moments.noticed.map((n) => n.node).sort()).toEqual(["api", "web"]);
    for (const { fromMs } of moments.noticed) expect(fromMs).toBeLessThanOrEqual(1000);
    expect(moments.queues).toEqual([]);
  });

  it("says where work piles up, how much, and when that is over", () => {
    const { moments, outcome } = replayOf(jobs, { kind: "component", id: "worker" });
    const queue = moments.queues.find((q) => q.node === "queue")!;
    // 10 a second for 10 s, which it then works off at 30 a second more than arrive.
    expect(queue.most).toBeGreaterThanOrEqual(90);
    expect(queue.most).toBeLessThanOrEqual(110);
    expect(queue.usual).toBeLessThanOrEqual(3);
    expect(queue.mostMs).toBeGreaterThanOrEqual(9_500);
    expect(queue.mostMs).toBeLessThanOrEqual(10_500);
    expect(queue.left).toBe(false);
    expect(outcome.recoveredMs).toBeGreaterThanOrEqual(2_000);
    expect(outcome.recoveredMs).toBeLessThanOrEqual(5_000);
  });

  it("doesn't blame the far end of a cut, which hears nothing of it", () => {
    const { moments } = replayOf(calls, { kind: "connection", id: "api-db" });
    expect(moments.noticed.map((n) => n.node)).not.toContain("db");
  });

  it("calls being turned away by a limit trouble, for whoever turns away, and recovery waits for it", () => {
    const { moments, outcome } = replayOf(quota, { kind: "component", id: "worker" });
    expect(outcome.refused).toBe(45);
    expect(moments.noticed).toEqual([{ node: "mail", fromMs: 10_600 }]);
    // The last that is turned away.
    expect([moments.lastMs, outcome.recoveredMs]).toEqual([10_700, 700]);
  });

  it("names only callers whose own messages met it, here and in the ranking", () => {
    const { moments, outcome } = replayOf(quiet, { kind: "component", id: "api" }, "s");
    expect(moments.noticed.map((n) => n.node)).toEqual(["busy"]);
    expect(outcome.callers).toEqual(["busy"]);
  });

  it("is back to normal only once every queue is", () => {
    const { moments, outcome } = replayOf(lossy, { kind: "component", id: "worker" }, "s");
    expect(moments.noticed).toEqual([]);
    expect(moments.queues.map(({ node, left }) => [node, left])).toContainEqual(["queue", false]);
    expect(outcome.recoveredMs).toBeGreaterThan(0);
  });

  it("says what still waits more than usual at the end", () => {
    const { moments, outcome } = replayOf(neverBack, { kind: "component", id: "worker" });
    expect(moments.queues.find((q) => q.node === "queue")!.left).toBe(true);
    expect(outcome.recoveredMs).toBeNull();
  });

  it("counts real messages when one stands for several", () => {
    const d = file(
      jobs.nodes.map((n) =>
        n.id === "web"
          ? node("web", "client.browser", { ratePerSec: 1000 })
          : n.id === "worker"
            ? node("worker", "service.node", { latencyMs: 10, concurrency: 20, replicas: 2 })
            : n,
      ),
      jobs.edges,
    );
    const { moments } = drillSource(d, { kind: "component", id: "worker" });
    expect(moments.scale).toBeGreaterThan(1);
    const queue = moments.queues.find((q) => q.node === "queue")!;
    expect(queue.most).toBeGreaterThan(8_500);
    expect(queue.most).toBeLessThan(11_500);
  });
});

it("leaves out a queue under a tenth of the longest, unless it's still there at the end", () => {
  const ctx = buildContext(jobs);
  /** From the start of the outage: how many wait at the queue and the worker in each of three steps. */
  const waits = (queue: number[], worker: number[]) =>
    ({
      waiting: new Map([
        ["queue", Float64Array.from([0, ...queue])],
        ["worker", Float64Array.from([0, ...worker])],
      ]),
    }) as unknown as Account;
  const none = waits([0, 0, 0], [0, 0, 0]);
  const named = (worker: number[]) =>
    queuesOf(ctx, 0, none, waits([50, 100, 0], worker), (n) => n).map((q) => [q.node, q.most, q.mostMs, q.left]);
  const queue = ["queue", 100, 100, false];
  expect(named([9, 0, 0])).toEqual([queue]);
  expect(named([10, 0, 0])).toEqual([queue, ["worker", 10, 100, false]]);
  expect(named([0, 9, 9])).toEqual([queue, ["worker", 9, 100, true]]);
});
