import { describe, expect, it } from "vitest";
import type { DeployFault } from "../model/faults";
import type { DiagramFile } from "../model/types";
import { createEngine } from "./engine";
import "./scalingRuntime";

/** Orders from a queue that waits `redeliveryMs` to four workers of one component. */
const design = (redeliveryMs: number): DiagramFile => ({
  format: "diagrams/v2",
  title: "A new version while orders wait",
  planning: { revision: "p4-w4" },
  nodes: [
    { id: "shop", stencil: "client.browser", label: "Shop", x: 0, y: 0, props: { ratePerSec: 20 } },
    { id: "orders", stencil: "aws.sqs", label: "Orders", x: 300, y: 0, props: { redeliveryMs } },
    {
      id: "worker",
      stencil: "generic.service",
      label: "Worker",
      x: 600,
      y: 0,
      props: { latencyMs: 100, jitter: 0, replicas: 4, concurrency: 10 },
    },
  ],
  edges: [
    { id: "in", from: "shop", to: "orders" },
    { id: "out", from: "orders", to: "worker" },
  ],
});
type Sim = ReturnType<typeof createEngine>;
const waits = (sim: Sim) => sim.snapshot().nodes.orders.redelivering ?? 0;
const deploy = (sim: Sim, fault: Partial<DeployFault>) =>
  sim.setFault({ kind: "deploy", node: "worker", strategy: "rolling", ...fault } as DeployFault);
/** Orders that failed a moment ago and now wait at the queue; the worker is fine again. */
function withWaiting(redeliveryMs: number, maxParticles = 1500): Sim {
  const sim = createEngine({ seed: 3, maxParticles });
  sim.load(design(redeliveryMs));
  sim.setFault({ kind: "fail", node: "worker", rate: 0.5 });
  sim.inject("shop", 40);
  sim.step(1500);
  sim.setFault({ kind: "fail", node: "worker", rate: 0 });
  expect(waits(sim)).toBeGreaterThan(10);
  return sim;
}
/** Nothing is lost on the way: every order is packed once. */
function allPacked(sim: Sim, orders: number) {
  const { nodes, inSystem } = sim.snapshot();
  expect(inSystem).toBe(0);
  expect(nodes.worker.processed).toBe(orders);
  expect(nodes.orders).toMatchObject({ backlog: 0, dropped: 0, deadLettered: 0 });
  expect(waits(sim)).toBe(0);
}

describe("a new version goes out while messages wait for redelivery", () => {
  it.each([1500, 0])("rolling: they wait as long as they would have, and are packed (%i dots)", (dots) => {
    const plain = withWaiting(5000, dots),
      rolled = withWaiting(5000, dots);
    deploy(rolled, { strategy: "rolling", startMs: 1000 });
    for (let i = 0; i < 80; i++) {
      for (const sim of [plain, rolled]) sim.step(100);
      expect(waits(rolled)).toBe(waits(plain));
    }
    expect(rolled.deployment("worker")).toMatchObject({ phase: "done", failed: 0 });
    allPacked(plain, 40);
    allPacked(rolled, 40);
  });

  it("all at once: those whose wait ends in the gap queue up until the new version runs", () => {
    const sim = withWaiting(3000);
    const waiting = waits(sim);
    deploy(sim, { strategy: "all-at-once", startMs: 6000 });
    sim.step(1000);
    expect(sim.snapshot().nodes.worker.status).toBe("down");
    expect(waits(sim)).toBe(waiting);
    sim.step(3500);
    // Not lost, not failed again: nobody asks for them.
    expect(waits(sim)).toBe(0);
    expect(sim.snapshot().nodes.orders.backlog).toBe(waiting);
    const failed = sim.snapshot().nodes.worker.failed;
    sim.step(5000);
    expect(sim.snapshot().nodes.worker.failed).toBe(failed);
    expect(sim.deployment("worker")).toMatchObject({ phase: "done", served: waiting, failed: 0 });
    allPacked(sim, 40);
  });

  it("all at once: work cut short by the gap goes back and waits there", () => {
    const sim = createEngine({ seed: 3 });
    const d = design(2000);
    d.nodes[2].props!.latencyMs = 1000;
    sim.load(d);
    sim.inject("shop", 30);
    while (sim.snapshot().nodes.worker.inFlight < 30) sim.step(10);
    deploy(sim, { strategy: "all-at-once", startMs: 1000 });
    sim.step(1000);
    expect(waits(sim)).toBe(30);
    sim.step(8000);
    allPacked(sim, 30);
  });

  it.each(["rolling", "canary", "all-at-once"] as const)(
    "%s, rolled back: what the bad version failed waits, then the old one packs it",
    (strategy) => {
      const sim = createEngine({ seed: 3 });
      sim.load(design(4000));
      sim.setTraffic(true);
      sim.step(2000);
      deploy(sim, { strategy, rate: 1, rollbackAt: 5, startMs: 500, watchMs: 2000, share: 25 });
      let most = 0;
      for (let i = 0; i < 100; i++) {
        sim.step(100);
        most = Math.max(most, waits(sim));
        // A checkpoint in the middle holds both: who waits, and how far the rollout is.
        if (i === 30) {
          const middle = sim.checkpoint();
          sim.step(3000);
          sim.restore(middle);
        }
      }
      const { failed, undoneAt, phase } = sim.deployment("worker")!;
      expect(phase).toBe("undone");
      expect(undoneAt).toBeGreaterThan(0);
      expect(failed).toBeGreaterThan(0);
      expect(most).toBeGreaterThan(5);
      sim.setTraffic(false);
      sim.step(10_000);
      allPacked(sim, sim.snapshot().nodes.shop.processed);
    },
  );
});
