import { beforeAll, describe, expect, it } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import type { DeployFault } from "../model/faults";
import { createEngine } from "./engine";
import { createSimulationRun } from "./simulation";
import { resourceLesson } from "../model/autoscalingLessons";
import { loadScaling } from "./scalingBridge";
import type { RolloutReadout } from "./rollout";

beforeAll(() => loadScaling());

const shop = (props: Record<string, unknown> = {}, stencil = "generic.service"): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "Shop",
    planning: { revision: "p3-w2" },
    nodes: [
      { id: "web", stencil: "client.browser", label: "Shoppers", x: 0, y: 0, props: { ratePerSec: 40 } },
      {
        id: "api",
        stencil,
        label: "Checkout",
        x: 300,
        y: 0,
        props: { replicas: 4, concurrency: 4, latencyMs: 50, ...props },
      },
    ],
    edges: [{ id: "e", from: "web", to: "api", kind: "sync", props: { travelMs: 100 } }],
  }) as unknown as DiagramFile;

/** Plays a deployment on the made-up shop, and reads its state every 100 ms. */
function play(fault: Partial<DeployFault>, diagram = shop(), ms = 40_000, node = "api") {
  const engine = createEngine({ seed: 3 });
  engine.load(diagram);
  engine.setTraffic(true);
  engine.step(1000);
  engine.setFault({ kind: "deploy", node, strategy: "rolling", ...fault });
  const seen: (RolloutReadout & { time: number; replicas: number; status: string })[] = [];
  for (let t = 0; t < ms; t += 100) {
    engine.step(100);
    const frame = engine.frame();
    const n = frame.nodes[node];
    seen.push({ ...n.rollout!, time: frame.time, replicas: n.replicas!, status: n.status });
  }
  return { engine, seen, last: seen.at(-1)!, state: engine.frame().nodes[node], faults: engine.frame().faults };
}
const phases = (seen: readonly { phase: string }[]) => seen.map((s) => s.phase).filter((p, i, all) => p !== all[i - 1]);

describe("a rolling deployment", () => {
  it("never has fewer ready than desired minus unavailable, nor more than desired plus surge", () => {
    const { seen, last, faults } = play({ rollbackAt: 5 });
    expect(phases(seen)).toEqual(["rolling", "watching", "done"]);
    for (const s of seen) {
      expect(s.replicas).toBeGreaterThanOrEqual(3);
      expect(s.old + s.fresh + s.starting).toBeLessThanOrEqual(5);
      expect(s.status).toBe("up");
    }
    expect(last).toMatchObject({ share: 1, failed: 0, replicas: 4 });
    // A good version that is out is no fault any more.
    expect(faults).toBeUndefined();
  });
  it("starts the new instance first when there is only one", () => {
    const { seen } = play({}, shop({ replicas: 1 }));
    expect(Math.min(...seen.map((s) => s.replicas))).toBe(1);
    expect(seen.every((s) => s.status === "up")).toBe(true);
  });
  it("takes one away first when there may be no more", () => {
    const { seen } = play({ surge: 0, unavailable: 0 }, shop({ replicas: 1 }));
    expect(seen.some((s) => s.status === "down")).toBe(true);
    expect(seen.at(-1)).toMatchObject({ status: "up", phase: "done", replicas: 1 });
  });
  it("rolls back a version that fails too much, the way it came", () => {
    const { seen, last, state, faults } = play({ rate: 0.5, rollbackAt: 5 });
    expect(phases(seen)).toEqual(["rolling", "watching", "undoing", "undone"]);
    expect(last.noticedAt! - last.startedAt).toBeGreaterThanOrEqual(5000);
    expect(last.undoneAt!).toBeGreaterThan(last.noticedAt!);
    expect(last.failed).toBeGreaterThan(0);
    expect(last.failed / last.served).toBeCloseTo(0.5, 0);
    expect(state.failed).toBe(last.failed);
    expect(faults).toBeUndefined();
  });
  it("keeps a bad version nobody limits", () => {
    const { last, faults } = play({ rate: 0.1 });
    expect(last).toMatchObject({ phase: "done", bad: true, share: 1 });
    expect(faults).toMatchObject([{ kind: "deploy", node: "api" }]);
  });
});

describe("a canary", () => {
  it("gets its exact share beside the full old set, and is undone at once", () => {
    const { seen, last } = play({ strategy: "canary", rate: 1, rollbackAt: 5 });
    expect(phases(seen)).toEqual(["canary", "undone"]);
    expect(Math.min(...seen.map((s) => s.replicas))).toBe(4);
    expect(Math.max(...seen.map((s) => s.replicas))).toBe(5);
    expect(last.undoneAt).toBe(last.noticedAt);
    // 40 requests a second for five seconds, a tenth of them.
    expect(last.served).toBeGreaterThanOrEqual(18);
    expect(last.served).toBeLessThanOrEqual(22);
    expect(last.replicas).toBe(4);
  });
  it("lets the rest follow when it is fine", () => {
    const { seen, last } = play({ strategy: "canary", rollbackAt: 5 });
    expect(phases(seen)).toEqual(["canary", "rolling", "watching", "done"]);
    expect(last.replicas).toBe(4);
  });
});

describe("blue-green", () => {
  it("switches everything at once with no change in capacity, and back", () => {
    const { seen, last } = play({ strategy: "blue-green", rate: 0.5, rollbackAt: 5 });
    expect(phases(seen)).toEqual(["standby", "watching", "undone"]);
    expect(new Set(seen.map((s) => s.share))).toEqual(new Set([0, 1]));
    expect(new Set(seen.map((s) => s.replicas))).toEqual(new Set([4]));
    expect(last.undoneAt).toBe(last.noticedAt);
  });
});

describe("all at once", () => {
  it("is down until the new instances have started, twice when it is undone", () => {
    const { seen } = play({ strategy: "all-at-once", rate: 1, rollbackAt: 5 });
    const down = seen.map((s) => s.status).filter((s, i, all) => s !== all[i - 1]);
    expect(down).toEqual(["down", "up", "down", "up"]);
    expect(seen.at(-1)).toMatchObject({ phase: "undone", replicas: 4 });
    const gap = seen.filter((s) => s.status === "down").length * 100;
    expect(gap).toBeGreaterThanOrEqual(5800);
    expect(gap).toBeLessThanOrEqual(6200);
  });
});

describe("a function", () => {
  it("moves traffic only: no gap, whatever the strategy", () => {
    for (const strategy of ["all-at-once", "rolling", "blue-green", "canary"] as const) {
      const { seen, last } = play({ strategy }, shop({}, "aws.lambda"), 15_000);
      expect(seen.every((s) => s.status === "up")).toBe(true);
      expect(last).toMatchObject({ phase: "done", old: 0, fresh: 0, share: 1 });
    }
  });
});

const fleet = (extra: Record<string, unknown> = {}) =>
  shop({
    resources: { ...resourceLesson(), cpuMsPerMessage: 20, startup: { delayMs: 2000, jitterFraction: 0 } },
    ...extra,
  });

describe("a component with compute resources", () => {
  it("uses its own start time and ends with its own number of instances", () => {
    const { seen, engine } = play({ strategy: "all-at-once" }, fleet());
    const gap = seen.filter((s) => s.status === "down").length * 100;
    expect(gap).toBeGreaterThanOrEqual(1900);
    expect(gap).toBeLessThanOrEqual(2100);
    expect(engine.fleet("api")).toMatchObject({ desired: 4, ready: 4, starting: 0 });
  });
  it("takes longer on a slower version, in CPU too", () => {
    const slow = play({ factor: 5 }, fleet());
    const same = play({}, fleet());
    const cpu = (r: typeof slow) => r.state.resources!.executedCpuMs;
    expect(cpu(slow)).toBeGreaterThan(cpu(same) * 3);
  });
});

it("plays the same after a seek, in every phase", () => {
  for (const [strategy, diagram] of [
    ["rolling", shop()],
    ["canary", fleet()],
    ["blue-green", shop()],
    ["all-at-once", fleet()],
  ] as const) {
    const engine = createEngine({ seed: 5 });
    engine.load(diagram);
    engine.setTraffic(true);
    engine.setFault({ kind: "deploy", node: "api", strategy, rate: 0.5, factor: 2, rollbackAt: 5 });
    const saved = [];
    for (let i = 0; i < 20; i++) {
      saved.push(engine.checkpoint());
      engine.step(1000);
    }
    const end = JSON.stringify(engine.snapshot());
    for (const [i, checkpoint] of saved.entries()) {
      engine.restore(checkpoint);
      engine.step((20 - i) * 1000);
      expect(JSON.stringify(engine.snapshot())).toBe(end);
    }
  }
});

it("draws no random number of its own", () => {
  const plain = createEngine({ seed: 5 });
  const rolling = createEngine({ seed: 5 });
  for (const e of [plain, rolling]) {
    e.load(shop({ failureRate: 0.2, jitter: 0 }));
    e.setTraffic(true);
  }
  rolling.setFault({ kind: "deploy", node: "api", strategy: "blue-green" });
  for (const e of [plain, rolling]) e.step(20_000);
  const { rollout, ...rest } = rolling.frame().nodes.api;
  expect(rollout!.phase).toBe("done");
  expect(rest).toEqual(plain.frame().nodes.api);
});

it("forgets the deployment on a restart, and comes back up", () => {
  const { engine } = play({ strategy: "all-at-once" }, shop(), 1000);
  expect(engine.frame().nodes.api.status).toBe("down");
  engine.reset();
  expect(engine.frame().nodes.api).toMatchObject({ status: "up", replicas: 4 });
  expect(engine.frame().nodes.api.rollout).toBeUndefined();
  expect(engine.frame().faults).toBeUndefined();
});

it("waits while the component is down for another reason", () => {
  const engine = createEngine({ seed: 5 });
  engine.load(shop());
  engine.setFault({ kind: "deploy", node: "api", strategy: "rolling" });
  engine.setFault({ kind: "node", node: "api", down: true });
  engine.step(30_000);
  expect(engine.frame().nodes.api.rollout).toMatchObject({ phase: "rolling", fresh: 0 });
  engine.setFault({ kind: "node", node: "api", down: false });
  engine.step(30_000);
  expect(engine.frame().nodes.api.rollout!.phase).toBe("done");
});

it("rolls back by hand, also after a bad version was out", () => {
  const { engine } = play({ rate: 0.5 }, shop(), 20_000);
  expect(engine.frame().nodes.api.rollout!.bad).toBe(true);
  engine.setFault({ kind: "deploy", node: "api", strategy: "undo" });
  engine.step(20_000);
  const { rollout, replicas } = engine.frame().nodes.api;
  expect(rollout).toMatchObject({ phase: "undone", share: 0 });
  expect(replicas).toBe(4);
});

it("plays from a saved simulation", () => {
  const sim: Simulation = {
    id: "bad",
    title: "Bad version",
    durationMs: 20_000,
    traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 40, durationMs: 18_000 } }],
    timeline: [
      {
        atMs: 3000,
        action: {
          do: "fault",
          drill: "deployment",
          fault: { kind: "deploy", node: "api", strategy: "canary", rate: 0.5, rollbackAt: 5 },
        },
      },
    ],
  } as unknown as Simulation;
  const run = createSimulationRun(shop({ ratePerSec: 0 }), sim);
  run.step(20_000);
  expect(run.engine.deployment("api")).toMatchObject({ phase: "undone" });
});

describe("beside the rest of a system", () => {
  it("counts a request that calls on, once, whether it works or fails", () => {
    const d = shop();
    d.nodes.push({ id: "db", stencil: "generic.database", label: "Orders", x: 600, y: 0, props: { latencyMs: 10 } });
    d.edges.push({
      id: "db-call",
      from: "api",
      to: "db",
      kind: "sync",
      props: { travelMs: 20, caller: { wait: "blocking", deadlineMs: 2000 } },
    } as DiagramFile["edges"][number]);
    const { last, state } = play({ strategy: "blue-green", rate: 0.25 }, d);
    expect(last.phase).toBe("done");
    expect(last.failed / last.served).toBeCloseTo(0.25, 1);
    expect(state.failed).toBe(last.failed);
    // Switched after three seconds, and forty a second from then on.
    expect(last.served).toBeGreaterThan(36 * 40);
    expect(last.served).toBeLessThanOrEqual(37 * 40);
  });

  it("rolls a queue's readers over without losing a message, and gives a canary its share by instance", () => {
    const queue = (strategy: DeployFault["strategy"]) => {
      const d = shop({ concurrency: 1, latencyMs: 80 });
      d.nodes.push({ id: "q", stencil: "aws.sqs", label: "Orders", x: 150, y: 0 });
      d.edges = [
        { id: "in", from: "web", to: "q", kind: "async" },
        { id: "out", from: "q", to: "api", kind: "async" },
      ] as DiagramFile["edges"];
      return play({ strategy, watchMs: 20_000 }, d, 60_000);
    };
    const rolling = queue("rolling");
    expect(rolling.last).toMatchObject({ phase: "done", share: 1, replicas: 4 });
    expect(rolling.engine.lostTotal()).toBe(0);
    const canary = queue("canary")
      .seen.filter((s) => s.phase === "canary" && s.served)
      .at(-1)!;
    // One reader of five takes a fifth, whatever the traffic share says.
    expect(canary.served / (20 * 40)).toBeCloseTo(0.2, 1);
  });

  it("plays the same shape when one dot stands for many requests", () => {
    const run = (scale: number) => {
      const engine = createEngine({ seed: 3, scale });
      engine.load(shop({ replicas: 100, concurrency: 10 }));
      engine.setTraffic(true);
      engine.setFault({ kind: "deploy", node: "api", strategy: "canary", rate: 0.5, rollbackAt: 5 });
      engine.step(30_000);
      return engine.frame().nodes.api.rollout!;
    };
    const [one, ten] = [run(1), run(10)];
    expect(ten.phase).toBe("undone");
    expect(ten.noticedAt).toBe(one.noticedAt);
  });
});
