import { beforeAll, describe, expect, it } from "vitest";
import data from "../examples/bad-release.json";
import type { DeployFault, Fault } from "../model/faults";
import { faultProblem, faultSchema } from "../model/faults";
import type { DiagramFile, Simulation, TimelineStep } from "../model/types";
import { createEngine } from "./engine";
import { loadScaling } from "./scalingBridge";
import { createSimulationRun } from "./simulation";
import type { LossProvenance } from "./types";
import { autoscalingFixture } from "../lab/autoscalingFixture";
import { design, engine as waiting, real } from "../test/waitingDesigns";

beforeAll(() => loadScaling());

const release = (checkout: Record<string, unknown> = {}): DiagramFile => {
  const d = structuredClone(data) as unknown as DiagramFile;
  Object.assign(d.nodes.find((n) => n.id === "checkout")!.props!, checkout);
  return d;
};
const deploy = (atMs: number, fault: Partial<DeployFault>): TimelineStep => ({
  atMs,
  action: {
    do: "fault",
    drill: "deployment",
    fault: { kind: "deploy", node: "checkout", strategy: "canary", ...fault },
  },
});
const sim = (timeline: TimelineStep[], durationMs = 30_000): Simulation => ({
  ...(data.simulations[0] as unknown as Simulation),
  durationMs,
  timeline,
});
/** Plays it tick by tick; `at` sees every tick. */
function play(
  diagram: DiagramFile,
  simulation: Simulation,
  at?: (run: ReturnType<typeof createSimulationRun>) => void,
  opts = {},
) {
  const run = createSimulationRun(diagram, simulation, opts);
  while (!run.state().done && run.state().time < 60_000) {
    run.step(10);
    at?.(run);
  }
  return run.state();
}

describe("a deployment's window", () => {
  it("counts what failed until the very moment it was undone, never the failures after it", () => {
    let atUndo: number | undefined;
    let before = 0;
    const { drills } = play(
      release({ failureRate: 0.2 }),
      sim([deploy(5000, { rate: 0.5, rollbackAt: 5, startMs: 2100, watchMs: 4000 })]),
      ({ engine, state }) => {
        const failed = engine.measure({ node: "checkout", field: "failed" }) ?? 0;
        if (state().time < 5000) before = failed;
        if (atUndo === undefined && engine.deployment("checkout")?.undoneAt !== undefined) atUndo = failed;
      },
    );
    const [window] = drills!;
    expect(window.endMs).toBe(window.deploy!.undoneMs);
    expect(atUndo! - before).toBeGreaterThan(20);
    // A request of the new version's still on its way when it was undone fails later, and met it all the same.
    expect(Math.abs(window.deploy!.failedAll - (atUndo! - before))).toBeLessThanOrEqual(2);
    expect(window.p95During).toBeGreaterThan(0);
  });

  it("closes when another version replaces it, with its own story and its own losses only", () => {
    const { drills } = play(
      release(),
      sim([deploy(2000, { strategy: "rolling", rate: 0.5 }), deploy(8200, { strategy: "canary", rate: 1, share: 50 })]),
    );
    const [first, second] = drills!;
    const alone = play(release(), sim([deploy(2000, { strategy: "rolling", rate: 0.5 })], 8200)).drills![0];
    expect(first.endMs).toBe(8200);
    expect(first.p95During).toBeGreaterThan(0);
    expect(first.deploy!.failedAll).toBeGreaterThan(0);
    expect(Math.abs(first.deploy!.failedAll - alone.deploy!.failedAll)).toBeLessThanOrEqual(4);
    expect(first.lost).toBeLessThanOrEqual(alone.lost + 4);
    expect(first.recoveredMs).toBeUndefined();
    expect(first.deploy!.replaced).toBe(true);
    expect(second.deploy!.replaced).toBeUndefined();
    expect(second.startMs).toBe(8200);
  });

  it("says where else messages were lost, and only when the component's failures don't explain them", () => {
    const { drills } = play(release(), sim([deploy(5000, { rate: 0.5, rollbackAt: 5 })]));
    expect(drills![0].deploy!.elsewhere).toBeUndefined();
    // Shoppers stop waiting for a version that only got slow: nothing fails at Checkout.
    const d = release();
    d.edges.find((e) => e.id === "place")!.props!.caller = { wait: "blocking", deadlineMs: 300 };
    const slow = play(d, sim([deploy(5000, { strategy: "all-at-once", factor: 10, startMs: 0 })])).drills![0];
    expect(slow.deploy!.elsewhere).toMatchObject([{ node: "shoppers", lost: expect.any(Number) }]);
  });
});

describe("a deployment's window, once over", () => {
  const healthy = (over: Partial<DeployFault> = {}): Partial<DeployFault> => ({
    strategy: "blue-green",
    startMs: 500,
    watchMs: 500,
    ...over,
  });
  const undo = (atMs: number): TimelineStep => ({
    atMs,
    action: { do: "fault", fault: { kind: "deploy", node: "checkout", strategy: "undo" } },
  });

  it("stays closed when a version that went well is rolled back right after", () => {
    const d = release({ failureRate: 0.2 });
    const alone = play(d, sim([deploy(3000, healthy())])).drills![0];
    const end = alone.endMs!;
    expect(alone.deploy!.outMs).toBe(end);
    const [window] = play(d, sim([deploy(3000, healthy()), undo(end + 500)])).drills!;
    expect(window.endMs).toBe(end);
    expect(window.deploy).toEqual(alone.deploy);
  });

  it("doesn't call the next deployment's losses its own", () => {
    const first = deploy(3000, healthy());
    const end = play(release(), sim([first])).drills![0].endMs!;
    const { drills } = play(release(), sim([first, deploy(end + 1000, { strategy: "all-at-once", rate: 1 })]));
    expect(drills![0].endMs).toBe(end);
    expect(drills![0].recoveredMs).not.toBeNull();
    expect(drills![0].lost).toBe(0);
    expect(drills![1].deploy!.failed).toBeGreaterThan(0);
  });
});

it("tells what a queue or a sender lost, which waits for no answer from the component", () => {
  const { drills } = play(
    {
      format: "diagrams/v2",
      title: "Emails",
      planning: { revision: "p3-w2" },
      nodes: [
        { id: "shoppers", stencil: "client.browser", label: "Web", x: 0, y: 0, props: { ratePerSec: 20 } },
        { id: "q", stencil: "aws.sqs", label: "Emails", x: 200, y: 0 },
        { id: "checkout", stencil: "generic.service", label: "Sender", x: 400, y: 0, props: { replicas: 4 } },
      ],
      edges: [
        { id: "a", from: "shoppers", to: "q" },
        { id: "b", from: "q", to: "checkout" },
      ],
    } as unknown as DiagramFile,
    sim([deploy(3000, { strategy: "all-at-once", startMs: 0, rate: 1 })]),
    undefined,
  );
  const { lost, deploy: outcome } = drills![0];
  expect(outcome!.failedAll).toBeGreaterThan(20);
  expect(lost).toBeGreaterThan(5);
  const elsewhere = outcome!.elsewhere?.reduce((sum, e) => sum + e.lost, 0) ?? 0;
  expect(Math.round(elsewhere + (lost - elsewhere))).toBe(Math.round(lost));
  expect(outcome!.elsewhere).toMatchObject([{ node: "q", lost: expect.any(Number) }]);
});

describe("a loss after a deployment", () => {
  it("is on purpose only when a version that fails requests handled it", () => {
    const losses: (LossProvenance & { phase?: string })[] = [];
    let phase: string | undefined;
    play(
      release({ failureRate: 0.25 }),
      sim([deploy(3000, { rate: 0.5, rollbackAt: 5 })]),
      ({ engine }) => (phase = engine.deployment("checkout")?.phase),
      {
        onLoss: (loss: LossProvenance) => {
          if (loss.node === "checkout" && loss.reason === "processing failed") losses.push({ ...loss, phase });
        },
      },
    );
    const undone = losses.filter((l) => l.phase === "undone");
    expect(undone.length).toBeGreaterThan(50);
    // One or two of the new version's may still be on their way when it is undone.
    expect(undone.slice(5).filter((l) => l.intentional)).toEqual([]);
    const canary = losses.filter((l) => l.phase === "canary");
    expect(canary.some((l) => l.intentional === "fails")).toBe(true);
    // The old version's own failures beside it are real ones.
    expect(canary.filter((l) => !l.intentional).length).toBeGreaterThan(canary.filter((l) => l.intentional).length);
  });
});

describe("what a deployment can be set on", () => {
  const started = () => {
    const engine = createEngine({ seed: 3 });
    engine.load(release());
    engine.setTraffic(true);
    engine.step(1000);
    return engine;
  };
  it("is only a component that runs your code", () => {
    const engine = started();
    for (const node of ["orders-db", "shoppers"]) {
      engine.setFault({ kind: "deploy", node, strategy: "all-at-once", rate: 0.5 });
      engine.step(100);
      expect(engine.deployment(node)).toBeUndefined();
      expect(engine.frame().nodes[node].status).toBe("up");
    }
    expect(engine.frame().faults).toBeUndefined();
  });
  it("can be rolled back after it went well, and an undo with nothing to undo does nothing", () => {
    const engine = started();
    engine.setFault({ kind: "deploy", node: "checkout", strategy: "undo" });
    expect(engine.deployment("checkout")).toBeUndefined();
    engine.setFault({ kind: "deploy", node: "checkout", strategy: "blue-green", startMs: 500, watchMs: 500 });
    engine.step(3000);
    expect(engine.deployment("checkout")).toMatchObject({ phase: "done", share: 1 });
    engine.setFault({ kind: "deploy", node: "checkout", strategy: "undo" });
    engine.step(20_000);
    expect(engine.deployment("checkout")).toMatchObject({ phase: "undone", share: 0 });
    expect(engine.frame().nodes.checkout.replicas).toBe(5);
  });
  it("takes no settings with Roll back now, in the check and the schema alike", () => {
    const undo = { kind: "deploy", node: "api", strategy: "undo" } as const;
    expect(faultProblem(undo)).toBeUndefined();
    expect(faultProblem({ ...undo, rate: 0.5 })).toBe("unexpected fault property");
    const branches = (
      faultSchema.oneOf as { properties: Record<string, { const?: string; enum?: string[] }> }[]
    ).filter((b) => b.properties.kind.const === "deploy");
    const forUndo = branches.filter((b) =>
      (b.properties.strategy.enum ?? [b.properties.strategy.const]).includes("undo"),
    );
    expect(forUndo).toHaveLength(1);
    expect(Object.keys(forUndo[0].properties).sort()).toEqual(["kind", "node", "strategy"]);
  });
});

it("gives a message a worker kept through the gap to the new version (before p3-w1)", () => {
  const d = {
    format: "diagrams/v1",
    title: "Emails",
    nodes: [
      { id: "web", stencil: "client.browser", label: "Web", x: 0, y: 0, props: { ratePerSec: 0 } },
      { id: "q", stencil: "aws.sqs", label: "Emails", x: 200, y: 0 },
      {
        id: "worker",
        stencil: "generic.service",
        label: "Sender",
        x: 400,
        y: 0,
        props: { replicas: 1, concurrency: 1, latencyMs: 1000, jitter: 0, retry: "inplace" },
      },
    ],
    edges: [
      { id: "a", from: "web", to: "q" },
      { id: "b", from: "q", to: "worker" },
    ],
  } as unknown as DiagramFile;
  const engine = createEngine({ seed: 3 });
  engine.load(d);
  engine.inject("web", 1);
  while (!engine.frame().nodes.worker.inFlight && engine.frame().time < 20_000) engine.step(10);
  engine.step(300);
  engine.setFault({ kind: "deploy", node: "worker", strategy: "all-at-once", rate: 1, startMs: 2000 } as Fault);
  engine.step(6000);
  expect(engine.frame().nodes.worker.processed).toBe(0);
  expect(engine.deployment("worker")!.failed).toBeGreaterThan(0);
});

it("ends with the number of instances asked for, when that changes during a rollout", () => {
  for (const strategy of ["rolling", "canary", "blue-green", "all-at-once"] as const) {
    const engine = createEngine({ seed: 3 });
    const d = release();
    engine.load(d);
    engine.setTraffic(true);
    engine.step(1000);
    engine.setFault({ kind: "deploy", node: "checkout", strategy, rollbackAt: 5, watchMs: 2000, startMs: 1000 });
    engine.step(1500);
    engine.setNodeProps("checkout", { replicas: 8 });
    engine.step(1500);
    engine.setNodeProps("checkout", { replicas: 3 });
    engine.step(40_000);
    expect(engine.deployment("checkout"), strategy).toMatchObject({ phase: "done", old: 0, fresh: 3, starting: 0 });
    expect(engine.frame().nodes.checkout.replicas).toBe(3);
  }
});

it("never has more instances than its surge allows, also when fewer are asked for half-way", () => {
  for (const [from, to] of [
    [10, 2],
    [20, 3],
    [8, 1],
    [12, 5],
  ])
    for (const at of [500, 1500, 2500, 3500, 5500, 7500])
      for (const undoing of [false, true]) {
        const engine = createEngine({ seed: 3 });
        engine.load(release({ replicas: from }));
        engine.setTraffic(true);
        engine.step(500);
        engine.setFault({ kind: "deploy", node: "checkout", strategy: "rolling", startMs: 1000, watchMs: 60_000 });
        engine.step(undoing ? 4000 : at);
        if (undoing) {
          engine.setFault({ kind: "deploy", node: "checkout", strategy: "undo" });
          engine.step(at);
        }
        engine.setNodeProps("checkout", { replicas: to });
        const most = to + Math.ceil(to / 4);
        for (let t = 0; t < 15_000; t += 10) {
          engine.step(10);
          const r = engine.deployment("checkout")!;
          if (r.endedAt !== undefined) break;
          expect(r.old + r.fresh + r.starting, `${from} to ${to} at ${at} ${undoing}`).toBeLessThanOrEqual(most);
        }
        expect(engine.deployment("checkout")!.phase).toBe(undoing ? "undone" : "done");
        engine.step(20);
        expect(engine.frame().nodes.checkout.replicas).toBe(to);
      }
});

it("leaves the autoscaler in charge of how many while a deployment decides which version", () => {
  for (const strategy of ["rolling", "canary", "blue-green", "all-at-once"] as const) {
    const engine = createEngine({ seed: 3 });
    engine.load(autoscalingFixture());
    engine.setTraffic(true);
    engine.step(2000);
    engine.setFault({ kind: "deploy", node: "worker", strategy, rollbackAt: 5, watchMs: 20_000 });
    let most = 0;
    for (let t = 0; t < 240_000; t += 1000) {
      engine.step(1000);
      const r = engine.deployment("worker")!;
      if (r.endedAt === undefined) most = Math.max(most, engine.frame().nodes.worker.fleet!.desired);
    }
    const { fleet, status } = engine.frame().nodes.worker;
    expect(most, strategy).toBeGreaterThan(1);
    expect(engine.deployment("worker"), strategy).toMatchObject({ phase: "done" });
    expect(status).toBe("up");
    expect(fleet!.ready, strategy).toBeGreaterThan(1);
  }
});

// Planning p4-w3: such a component splits a waiting delivery between real requests, and hands refused ones back.
it.each([1, 10])(
  "counts a managed component's deliveries once while they wait and are handed back (scale %i)",
  (scale) => {
    for (const strategy of ["canary", "blue-green", "all-at-once"] as const) {
      const engine = waiting(
        design(
          {
            client: ["client.browser", { ratePerSec: 20 * scale }],
            queue: ["aws.sqs"],
            target: ["aws.lambda", { concurrency: 4 * scale, scaling: "fixed" }],
          },
          [
            ["client", "queue"],
            ["queue", "target"],
          ],
        ),
        scale,
      );
      engine.setTraffic(true);
      engine.step(5000);
      const before = real(engine).target;
      engine.setFault({ kind: "deploy", node: "target", strategy, share: 50, rate: 0.5, watchMs: 60_000 });
      engine.step(20_000);
      const after = real(engine).target;
      const { served, failed, share } = after.rollout!;
      const handled = after.processed + after.failed - before.processed - before.failed;
      expect(failed / served, strategy).toBeGreaterThan(0.3);
      expect(failed / served, strategy).toBeLessThan(0.7);
      expect(served / handled, strategy).toBeGreaterThan(share - 0.15);
      expect(served, strategy).toBeLessThanOrEqual(handled);
    }
  },
);
