import { expect, it } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import zone from "../examples/zone-outage-drill.json";
import serverless from "../examples/aws-serverless-orders.json";
import { LiveController } from "./controller";
import { runEndResult } from "./runEndResult";
import busy from "../examples/scale-on-busy-threads.json";
import payment from "../examples/slow-payment-provider.json";
import storm from "../examples/retry-storm.json";
import { cacheFixture } from "../lab/cacheFixture";
import { fallbackFixture } from "../lab/fallbackFixture";

it("distinguishes traffic-weighted hot recovery from a complete deploy refill", () => {
  const diagram = cacheFixture();
  const state = {
    run: { done: true, expectations: [] },
    configuration: {},
    snapshot: {
      nodes: {
        cache: {
          cacheDetails: {
            purge: {
              peakFetchRate: 250,
              edge: diagram.edges[1].id,
              hard: true,
              tailItems: 20000,
              refillMs: 200000,
              recoveredAfterMs: 1500,
            },
          },
        },
        origin: { backlog: 0 },
      },
      edges: {},
    },
  } as unknown as import("./controller").LiveState;
  const result = runEndResult(state, diagram);
  expect(result).toContain("After the purge or deploy");
  expect(result).toContain("frequently requested items recovered");
  expect(result).toContain("This does not mean every item has been refilled.");
});

it.each([
  { status: "up", requests: 0, succeeded: 0 },
  { status: "down", requests: 100, succeeded: 100 },
  { status: "up", requests: 100, succeeded: 0 },
])("never certifies recovery from absent or unhealthy traffic: %j", ({ status, requests, succeeded }) => {
  const state = {
    run: { done: true, expectations: [] },
    configuration: {},
    snapshot: {
      nodes: { payments: { status, backlog: 0, dropped: 0 } },
      edges: {
        pay: {
          breaker: { state: "closed" },
          calls: { shortCircuited: 100, windowRequests: requests, windowSucceeded: succeeded },
        },
      },
    },
  } as unknown as import("./controller").LiveState;
  expect(runEndResult(state, storm as DiagramFile)).not.toContain("recovered");
});

it.each(["three-quick-retries", "circuit-breaker"])("the retry storm ends with its measured lesson: %s", (id) => {
  const diagram = storm as DiagramFile;
  const c = new LiveController(diagram);
  try {
    c.selectSimulation(diagram.simulations!.find((s) => s.id === id)!);
    c.seek(60000);
    expect(runEndResult(c.getState(), diagram)).toContain(id === "circuit-breaker" ? "recovered" : "stayed overloaded");
  } finally {
    c.dispose();
  }
});

it("uses the caller stencil's default wait in a pool run result", () => {
  const diagram = structuredClone(payment) as DiagramFile;
  diagram.nodes.find((n) => n.id === "checkout")!.stencil = "azure.logic-apps";
  const simulation = diagram.simulations!.find((s) => s.id === "pool-40")!;
  delete simulation.setup!.edges!.pay.caller!.wait;
  const c = new LiveController(diagram);
  try {
    c.selectSimulation(simulation);
    c.seek(30000);
    expect(runEndResult(c.getState(), diagram)).toContain("those that wait hold no thread");
  } finally {
    c.dispose();
  }
});

it.each(["fixed fleet", "source input"])("keeps a %s out of the scaling summary", (kind) => {
  const diagram = busy as DiagramFile;
  const c = new LiveController(diagram);
  try {
    c.selectSimulation(diagram.simulations![0]);
    c.seek(50000);
    const state = c.getState();
    expect(runEndResult(state, diagram)).toContain("scaled on CPU");
    const fixed = {
      ...state,
      configuration: {
        ...state.configuration,
        caller: { ...state.configuration.caller, autoscaling: { mode: "off" } },
      },
    };
    const source = {
      ...diagram,
      nodes: diagram.nodes.map((n) => (n.id === "applications" ? { ...n, stencil: "client.user" } : n)),
    };
    expect(runEndResult(kind === "fixed fleet" ? fixed : state, kind === "source input" ? source : diagram)).toBe(
      "No messages lost; other expectations failed",
    );
  } finally {
    c.dispose();
  }
});

it("names the largest real loss and does not celebrate a failed zero-loss goal", () => {
  const diagram = zone as DiagramFile;
  const controller = new LiveController(diagram);
  try {
    for (const simulation of diagram.simulations!) {
      controller.selectSimulation(simulation);
      expect(runEndResult(controller.getState(), diagram)).toBeUndefined();
      controller.seek(9000);
      expect(runEndResult(controller.getState(), diagram)).toBe(
        simulation.id === "health-checks" ? "No messages lost" : "Lost 26 messages at Checkout API b",
      );
    }
    const state = controller.getState();
    const nodes = structuredClone(state.snapshot.nodes);
    nodes["api-a"].dropped = 40;
    expect(runEndResult({ ...state, snapshot: { ...state.snapshot, nodes } }, diagram)).toBe(
      "Lost 40 messages at Checkout API a",
    );
    for (const node of Object.values(nodes)) {
      node.dropped = 0;
      node.deadLettered = 0;
    }
    expect(runEndResult({ ...state, snapshot: { ...state.snapshot, nodes } }, diagram)).toBe(
      "No messages lost; other expectations failed",
    );
    const unnamed = { ...diagram, nodes: diagram.nodes.map((node) => ({ ...node, label: "" })) };
    expect(runEndResult(state, unnamed)).toBe("Lost 26 messages at the system");
  } finally {
    controller.dispose();
  }
});

it("does not report recovered dead letters as lost in the 3PL outage and DLQ redrive run", () => {
  const diagram = serverless as DiagramFile;
  const controller = new LiveController(diagram);
  try {
    controller.selectSimulation(diagram.simulations!.find((s) => s.id === "three-pl-outage")!);
    controller.seek(60000);
    const state = controller.getState();
    expect(state.run?.done).toBe(true);
    expect(state.run?.expectations.every((e) => e.status === "pass")).toBe(true);
    const nodes = Object.values(state.snapshot.nodes);
    expect(nodes.reduce((n, node) => n + node.deadLettered, 0)).toBeGreaterThan(0);
    expect(nodes.reduce((n, node) => n + node.dropped, 0)).toBe(0);
    expect(state.snapshot.nodes.dlq.backlog).toBe(0);
    expect(runEndResult(state, diagram)).toBe("No messages lost");
  } finally {
    controller.dispose();
  }
});

it("the budget comparison reports recovery at its request edge without an inferred incident loss count", () => {
  const diagram = storm as DiagramFile;
  const c = new LiveController(diagram);
  try {
    c.selectSimulation(diagram.simulations!.find((s) => s.id === "retry-budget")!);
    c.seek(60000);
    const state = c.getState();
    expect(state.snapshot.nodes.payments.backlog).toBe(3);
    expect(state.snapshot.nodes.checkout.throughput).toBeCloseTo(300);
    expect(state.snapshot.nodes.shop.dropped).toBe(9738);
    expect(runEndResult(state, diagram)?.replace(/[\u2068\u2069]/g, "")).toBe(
      "Payments recovered: successful requests returned to 270.3/s and the queue drained.",
    );
  } finally {
    c.dispose();
  }
});

it("budget recovery never infers request losses from multiple upstream sources or their edge order", () => {
  const diagram = structuredClone(storm) as DiagramFile;
  const c = new LiveController(diagram);
  try {
    c.selectSimulation(diagram.simulations!.find((s) => s.id === "retry-budget")!);
    c.seek(60000);
    const state = c.getState();
    // These aggregate losses include other traffic: even their sum is not an attributed request total.
    state.snapshot.nodes.shop.dropped = 3;
    state.snapshot.nodes.checkout.dropped = 999;
    state.snapshot.nodes.checkout.throughput = 999;
    state.snapshot.nodes.other = { ...state.snapshot.nodes.shop, id: "other", dropped: 7 };
    diagram.nodes.push({ ...diagram.nodes[0], id: "other" });
    const upstream = diagram.edges.find((e) => e.to === "checkout")!;
    diagram.edges = [
      { ...upstream, kind: "sync" },
      { ...upstream, id: "other-input", from: "other", kind: "sync" },
      ...diagram.edges.filter((e) => e !== upstream),
    ];
    const expected = "Payments recovered: successful requests returned to 270.3/s and the queue drained.";
    for (const edges of [diagram.edges, [...diagram.edges].reverse()])
      expect(runEndResult(state, { ...diagram, edges })?.replace(/[\u2068\u2069]/g, "")).toBe(expected);
  } finally {
    c.dispose();
  }
});

it("reports unanswered shed messages as lost without adding them to processing drops", () => {
  const d: DiagramFile = {
    format: "diagrams/v2",
    title: "Shed messages",
    nodes: [{ id: "worker", stencil: "generic.service", label: "Worker", x: 0, y: 0 }],
    edges: [],
  };
  const state = {
    run: { done: true, expectations: [] },
    configuration: {},
    snapshot: { nodes: { worker: { dropped: 0, shedLost: 9 } }, edges: {} },
  } as unknown as import("./controller").LiveState;
  expect(runEndResult(state, d)).toContain("9");
  expect(runEndResult(state, d)).toBe("Lost 9 messages at Worker");
});

it("a fallback's result agrees with what was lost, and never hides an expectation", () => {
  const simulation = (node: string): Simulation => ({
    id: "s",
    title: "s",
    seed: 7,
    durationMs: 3000,
    traffic: [{ id: "t", node, shape: { kind: "constant", ratePerSec: 20, durationMs: 1500 } }],
    timeline: [{ atMs: 0, action: { do: "fault", fault: { kind: "node", node: "reviews", down: true } } }],
  });
  const finish = (edit: (d: DiagramFile, s: Simulation) => void) => {
    const diagram = fallbackFixture();
    const s = simulation("source");
    edit(diagram, s);
    diagram.simulations = [s];
    const controller = new LiveController(diagram);
    try {
      controller.selectSimulation(s);
      controller.seek(30_000);
      const state = controller.getState();
      return { result: runEndResult(state, diagram), lost: state.run!.drills![0].lost, state };
    } finally {
      controller.dispose();
    }
  };
  expect(finish(() => {})).toMatchObject({ result: "Every request was answered, 30 from a fallback", lost: 0 });
  // Traffic straight to the service that is down has nobody to answer for it.
  const direct = finish((d) => {
    d.nodes.push({ ...structuredClone(d.nodes[0]), id: "robot", label: "Robot" });
    d.edges.push({ id: "direct", from: "robot", to: "reviews", kind: "sync", props: { travelMs: 10 } });
    d.simulations = undefined;
  });
  expect(direct.lost).toBe(0);
  const both = finish((d, s) => {
    d.edges.push({ id: "direct", from: "source", to: "reviews", kind: "sync", props: { travelMs: 10 } });
    s.id = "both";
  });
  expect(both.result).toBe("Lost 30 messages at Visitors");
  expect(both.lost).toBe(60);
  // A page fed by a queue: no source node, and nothing lost.
  const queued = finish((d) => {
    d.nodes[0].stencil = "generic.queue";
    d.edges[0] = { id: "visit", from: "source", to: "page", props: { travelMs: 10 } };
  });
  expect(queued).toMatchObject({ result: "No messages lost", lost: 0 });
  // A goal that failed, or was never read, is said before the good news.
  const goal = (value: number, atMs?: number) =>
    finish((_, s) => {
      s.expectations = [
        {
          id: "g",
          label: "g",
          metric: { node: "page", field: "degraded" },
          op: "<=",
          value,
          ...(atMs ? { at: atMs } : {}),
        },
      ] as unknown as Simulation["expectations"];
    }).result;
  expect(goal(5)).toBe("No messages lost; other expectations failed");
  expect(goal(50)).toBe("Every request was answered, 30 from a fallback");
});

it("names where a cache fetches from, not what it only depends on", () => {
  const diagram = cacheFixture();
  diagram.nodes.push({ id: "vault", stencil: "azure.key-vault", label: "Vault", x: 640, y: 300 });
  diagram.edges.unshift({ id: "reads", from: "cache", to: "vault", kind: "sync", relation: "secret" });
  const state = {
    run: { done: true, expectations: [] },
    configuration: {},
    snapshot: {
      time: 1000,
      nodes: { cache: { cache: { hits: 90, hitRatio: 0.9, fetches: 10, requests: 100 } }, origin: { backlog: 0 } },
      edges: {},
    },
  } as unknown as import("./controller").LiveState;
  const result = runEndResult(state, diagram);
  expect(result).toContain("Origin");
  expect(result).not.toContain("Vault");
});

it("says what a run measured in the diagram's own names, on a diagram that is not the lesson", () => {
  const finish = (d: DiagramFile, id: string, edit: (d: DiagramFile, s: Simulation) => void = () => {}) => {
    const diagram = structuredClone(d);
    const names: Record<string, string> = {
      checkout: "Tickets",
      pay: "Seat map",
      payments: "Seat map",
      caller: "Renderer",
    };
    for (const [i, n] of diagram.nodes.entries()) n.label = names[n.id] ?? `Part ${i}`;
    const simulation = diagram.simulations!.find((s) => s.id === id)!;
    edit(diagram, simulation);
    const c = new LiveController(diagram);
    try {
      c.selectSimulation(simulation);
      c.seek(simulation.durationMs!);
      const state = c.getState();
      return { text: runEndResult(state, diagram)!, state };
    } finally {
      c.dispose();
    }
  };
  for (const id of ["no-timeouts", "timeout-600", "pool-40", "blocking-pool"]) {
    const { text } = finish(payment as DiagramFile, id);
    expect(text).toContain("Tickets");
    expect(text).not.toMatch(/payment|order|checkout|ran out/i);
  }
  const timeout = finish(payment as DiagramFile, "timeout-600");
  const { timedOut } = timeout.state.snapshot.edges.pay.calls!;
  expect(timeout.text).toContain(`${Math.round(timedOut).toLocaleString("en")} calls from Tickets to`);
  const { slots, working, waiting } = timeout.state.snapshot.nodes.checkout.threads!;
  expect(timeout.text).toContain(`${Math.round(slots - working - waiting)} of ${slots} threads free`);
  expect(finish(busy as DiagramFile, "busy-threads").text).toMatch(/^Renderer scaled on busy threads and reached 10/);
  // A scaler that reads memory is not one that reads the CPU.
  const memory = finish(busy as DiagramFile, "blocking", (d) => {
    const a = d.nodes.find((n) => n.id === "caller")!.props!.autoscaling as {
      controller: { settings: { metrics: { source: unknown }[] } };
    };
    a.controller.settings.metrics[0].source = { kind: "resource", resource: "memory" };
  });
  expect(memory.text).toMatch(/^Renderer scaled by itself/);
});
