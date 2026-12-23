import { describe, expect, it } from "vitest";
import type { DiagramEdge, DiagramFile, SimRole } from "../model/types";
import { latencyHops } from "./latencyHops";
import type { NodeSimState } from "./types";

function nodeState(
  id: string,
  role: SimRole,
  latency?: { samples: number; waitMs: number; workMs: number; travelMs?: number },
): NodeSimState {
  return {
    id,
    role,
    status: "up",
    backlog: 0,
    lag: {},
    inFlight: 0,
    processed: latency?.samples ?? 0,
    failed: 0,
    deadLettered: 0,
    dropped: 0,
    throughput: 0,
    ...(latency
      ? {
          latency: {
            samples: latency.samples,
            p50: (latency.waitMs + latency.workMs) / Math.max(1, latency.samples),
            p95: (latency.waitMs + latency.workMs) / Math.max(1, latency.samples),
            p99: (latency.waitMs + latency.workMs) / Math.max(1, latency.samples),
            waitMs: latency.waitMs,
            workMs: latency.workMs,
            travelMs: latency.travelMs ?? 9999,
            byType: {},
          },
        }
      : {}),
  };
}

const diagram = (edges: DiagramEdge[]): Pick<DiagramFile, "edges"> => ({ edges });

describe("latencyHops", () => {
  it("attributes each hop along a chain, ignoring travelMs and sorting descending", () => {
    const d = diagram([
      { id: "e1", from: "gw", to: "svc", kind: "async" },
      { id: "e2", from: "svc", to: "db", kind: "async" },
    ]);
    const nodes: Record<string, NodeSimState> = {
      gw: nodeState("gw", "gateway", { samples: 10, waitMs: 100, workMs: 300, travelMs: 5000 }), // mean 40
      svc: nodeState("svc", "processor", { samples: 10, waitMs: 1600, workMs: 1000, travelMs: 8000 }), // mean 260 (+220)
      db: nodeState("db", "store", { samples: 10, waitMs: 1600, workMs: 1400, travelMs: 12000 }), // mean 300 (+40)
    };
    expect(latencyHops(d, nodes, "db")).toEqual({
      meanMs: 300,
      hops: [
        { node: "svc", addedMs: 220 },
        { node: "db", addedMs: 40 },
        { node: "gw", addedMs: 40 },
      ],
    });
  });

  it("picks the busier predecessor on a branch and ignores sync and dependency edges", () => {
    const d = diagram([
      { id: "quiet", from: "fast", to: "sink", kind: "async" },
      { id: "busy", from: "slow", to: "sink", kind: "async" },
      { id: "sync", from: "caller", to: "sink", kind: "sync" },
      { id: "dep", from: "config", to: "sink", relation: "config" },
    ]);
    const nodes: Record<string, NodeSimState> = {
      fast: nodeState("fast", "processor", { samples: 5, waitMs: 0, workMs: 50 }), // mean 10
      slow: nodeState("slow", "processor", { samples: 50, waitMs: 5000, workMs: 5000 }), // mean 200
      caller: nodeState("caller", "processor", { samples: 500, waitMs: 0, workMs: 500 }),
      config: nodeState("config", "processor", { samples: 500, waitMs: 0, workMs: 500 }),
      sink: nodeState("sink", "sink", { samples: 55, waitMs: 5500, workMs: 8250 }), // mean 250
    };
    expect(latencyHops(d, nodes, "sink")).toEqual({
      meanMs: 250,
      hops: [
        { node: "slow", addedMs: 200 },
        { node: "sink", addedMs: 50 },
      ],
    });
  });

  it("stops cleanly on a cycle without looping", () => {
    const d = diagram([
      { id: "e1", from: "a", to: "b", kind: "async" },
      { id: "e2", from: "b", to: "a", kind: "async" },
    ]);
    const nodes: Record<string, NodeSimState> = {
      a: nodeState("a", "processor", { samples: 10, waitMs: 0, workMs: 1000 }), // mean 100
      b: nodeState("b", "processor", { samples: 10, waitMs: 0, workMs: 2500 }), // mean 250
    };
    expect(latencyHops(d, nodes, "b")).toEqual({
      meanMs: 250,
      hops: [
        { node: "b", addedMs: 150 },
        { node: "a", addedMs: 100 },
      ],
    });
  });

  it("returns undefined when the target has no latency samples", () => {
    const d = diagram([{ id: "e1", from: "a", to: "b", kind: "async" }]);
    const nodes: Record<string, NodeSimState> = {
      a: nodeState("a", "processor", { samples: 10, waitMs: 0, workMs: 500 }),
      b: nodeState("b", "processor"),
      c: nodeState("c", "processor", { samples: 0, waitMs: 0, workMs: 0 }),
    };
    expect(latencyHops(d, nodes, "b")).toBeUndefined();
    expect(latencyHops(d, nodes, "c")).toBeUndefined();
    expect(latencyHops(d, nodes, "missing")).toBeUndefined();
  });

  it("returns undefined for a source target that only records round-trip latency", () => {
    const d = diagram([{ id: "e1", from: "client", to: "api", kind: "sync" }]);
    const nodes: Record<string, NodeSimState> = {
      client: nodeState("client", "source", { samples: 20, waitMs: 200, workMs: 1800 }),
      api: nodeState("api", "processor"),
    };
    expect(latencyHops(d, nodes, "client")).toBeUndefined();
  });
});
