import { describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { buildJourney } from "../trace/journey";
import { buildSequence } from "../trace/sequence";
import { buildScript } from "../live/slowmo/script";
import { createEngine } from "./engine";
import { realSnapshot } from "./units";
import type { SimEngine } from "./types";

/** One order at a time from a queue to a worker that fails every attempt; an edge takes 200 ms. */
function design(redeliveryMs: number, worker: Record<string, unknown> = {}): DiagramFile {
  return {
    format: "diagrams/v2",
    title: "Redelivery",
    planning: { revision: "p4-w3" },
    nodes: [
      { id: "shop", stencil: "client.browser", label: "Shop", x: 0, y: 0 },
      { id: "orders", stencil: "aws.sqs", label: "Orders", x: 300, y: 0, props: { redeliveryMs } },
      {
        id: "worker",
        stencil: "generic.service",
        label: "Worker",
        x: 600,
        y: 0,
        props: { failureRate: 1, latencyMs: 100, jitter: 0, concurrency: 50, ...worker },
      },
    ],
    edges: [
      { id: "in", from: "shop", to: "orders", props: { travelMs: 100 } },
      { id: "out", from: "orders", to: "worker", props: { travelMs: 200 } },
    ],
  };
}
function start(d: DiagramFile, scale = 1): SimEngine {
  const sim = createEngine({ seed: 7, scale });
  sim.load(d);
  return sim;
}
const waiting = (sim: SimEngine) => sim.snapshot().nodes.orders.redelivering;
/** 100 ms to the queue, 200 to the worker, 100 of work: the failure is at 0.4 s, back at the queue at 0.6 s. */
const BACK = 620;

describe("a failed delivery waits at the queue", () => {
  it("travels back at the connection's own speed, then is counted there until its delay is over", () => {
    const sim = start(design(5000));
    sim.inject("shop", 3);
    sim.step(500);
    const [dot] = sim.frame().particles.filter((p) => p.kind === "retry");
    expect(dot.progress).toBeCloseTo(0.5, 1);
    expect(waiting(sim)).toBeUndefined();
    sim.step(BACK - 500);
    expect(sim.frame().particles).toEqual([]);
    expect(sim.snapshot().edges.out.active).toBe(0);
    expect(waiting(sim)).toBe(3);
    // Neither waiting to be read nor gone.
    expect(sim.snapshot().nodes.orders.backlog).toBe(0);
    expect(sim.snapshot().inSystem).toBe(3);
    sim.step(4900);
    expect(waiting(sim)).toBe(3);
    sim.step(200);
    expect(waiting(sim)).toBeUndefined();
    expect(sim.frame().particles.map((p) => p.kind)).toEqual(["message", "message", "message"]);
  });

  it("says nothing without a delay", () => {
    const sim = start(design(0));
    sim.inject("shop", 3);
    for (let i = 0; i < 300; i++) {
      sim.step(10);
      expect(waiting(sim)).toBeUndefined();
    }
  });

  it("is counted in real messages, and a change of scale meanwhile leaves nothing behind", () => {
    const sim = start(design(5000), 10);
    sim.inject("shop", 3);
    sim.step(BACK);
    expect(realSnapshot(sim.snapshot()).nodes.orders.redelivering).toBe(30);
    sim.setScale(5);
    expect(waiting(sim)).toBe(3);
    sim.step(5000);
    expect(waiting(sim)).toBeUndefined();
  });

  it("comes back with a checkpoint and is gone after a restart", () => {
    const sim = start(design(5000));
    sim.inject("shop", 2);
    sim.step(BACK);
    const checkpoint = sim.checkpoint();
    sim.step(6000);
    const later = sim.snapshot();
    sim.restore(checkpoint);
    expect(waiting(sim)).toBe(2);
    sim.step(6000);
    expect(sim.snapshot()).toEqual(later);
    sim.load(design(5000));
    expect(waiting(sim)).toBeUndefined();
  });
});

describe("what a followed message says", () => {
  const roleOf = (id: string) => (id === "shop" ? "source" : id === "orders" ? "queue" : "processor");
  function follow(ms: number) {
    const d = design(5000);
    const sim = start(d);
    sim.tracer.request({ next: "message" });
    sim.inject("shop", 1);
    sim.step(ms);
    const trace = sim.tracer.current()!;
    return { d, trace };
  }

  it("the trace: the failed attempt says how long and where it waits", () => {
    const { d, trace } = follow(1000);
    const row = buildJourney(trace, d).rows.find((r) => r.kind === "fail");
    expect(row?.retryWait).toEqual({ ms: 5000, node: "orders" });
    const back = trace.steps.find((s) => s.via === "retry")!;
    expect(back.until! - back.t).toBe(200);
  });

  it("the sequence diagram: the way back names the wait, and the gap explains it", () => {
    const { d, trace } = follow(7000);
    const items = buildSequence(trace, d).items;
    const texts = items.map((i) => (i.kind === "arrow" ? i.label : i.text));
    expect(texts).toContain("back to the broker after attempt 1, waits 5.00 s");
    expect(texts).toContain("5.00 s at Orders: waiting to be delivered again");
  });

  it.each([1000, 7000])("slow motion after %i ms: it waits at the queue, and the clock never runs back", (ms) => {
    const { d, trace } = follow(ms);
    const script = buildScript({ trace, diagram: d, roleOf });
    const wait = script.beats.find((b) => b.kind === "wait")!;
    expect(wait).toMatchObject({ node: "orders", caption: "Orders · waits 5.00 s, then it's delivered again" });
    expect(wait.realTo - wait.realFrom).toBe(5000);
    const travel = script.beats.find((b) => b.kind === "retry")!;
    expect(travel.realTo - travel.realFrom).toBe(200);
    for (let i = 1; i < script.beats.length; i++)
      expect(script.beats[i].realFrom).toBeGreaterThanOrEqual(script.beats[i - 1].realFrom);
    expect(script.realTotal).toBeGreaterThanOrEqual(wait.realTo);
  });
});
