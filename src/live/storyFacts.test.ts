import { afterEach, beforeAll, describe, expect, it } from "vitest";
import retryStorm from "../examples/retry-storm.json";
import slowPayment from "../examples/slow-payment-provider.json";
import { faultDrillFixture } from "../lab/faultDrillFixture";
import { waitingFixture } from "../lab/waitingFixture";
import type { Fault } from "../model/faults";
import type { DiagramFile, Simulation } from "../model/types";
import { loadScaling } from "../sim/scalingBridge";
import { LiveController } from "./controller";
import { tellStory } from "./storyFacts";
import { storyRequest } from "./storyRequest";
import { storyWords } from "./storyWords";

// Each sentence is tried on a run with its fact, a run without it, and runs that come close: a wrong line is worse
// than none.

beforeAll(() => loadScaling());
const open: LiveController[] = [];
afterEach(() => open.splice(0).forEach((c) => c.dispose()));

const steady = (node: string, ratePerSec: number, durationMs: number, fromMs = 0): Simulation["traffic"][number] => ({
  id: `${node}-${fromMs}`,
  node,
  shape: { kind: "constant", ratePerSec, durationMs, fromMs },
});
const fault = (atMs: number, f: Fault) => ({ atMs, action: { do: "fault" as const, fault: f } });
const sim = (durationMs: number, extra: Partial<Simulation>): Simulation => ({
  id: "run",
  title: "Run",
  seed: 7,
  scale: 1,
  durationMs,
  traffic: [],
  ...extra,
});
function start(diagram: DiagramFile, simulation: Simulation) {
  const c = new LiveController(diagram, { replayDelayMs: 0 });
  open.push(c);
  c.selectSimulation(simulation);
  return c;
}
/** Plays on to the end, as somebody who watches does. */
function playOut(c: LiveController) {
  // Play on a run that has ended starts it again.
  if (c.getState().run!.done) return;
  c.setSpeed(8);
  c.setPlaying(true);
  for (let i = 0; i < 20_000 && !c.getState().run!.done; i++) {
    if (c.getState().run!.waiting) c.resume();
    c.advance(33);
    if (i % 10 === 0) c.publish();
  }
  expect(c.getState().run!.done).toBe(true);
}
/** What the run on screen tells at its end, in seconds and words. */
function told(c: LiveController): string[] {
  playOut(c);
  const moments = tellStory(storyRequest(c));
  expect(moments).toBeDefined();
  return moments!.map((m) => `${m.atMs / 1000} ${storyWords(m, c.currentDiagram).replace(/[\u2066-\u2069]/g, "")}`);
}
const story = (diagram: DiagramFile, simulation: Simulation) => told(start(diagram, simulation));
const example = (file: unknown, id: string) => {
  const diagram = file as DiagramFile;
  return story(
    diagram,
    diagram.simulations!.find((s) => s.id === id)!,
  );
};

describe("a fault", () => {
  const drills = () => {
    const d = faultDrillFixture();
    delete d.simulations;
    return d;
  };
  const run = (...timeline: NonNullable<Simulation["timeline"]>) =>
    story(drills(), sim(9000, { traffic: [steady("caller", 5, 8000)], timeline }));

  it("tells nothing of a run without one", () => expect(run()).toEqual([]));

  it.each<[string, Fault, Fault, string[]]>([
    [
      "an outage",
      { kind: "node", node: "worker", down: true },
      { kind: "node", node: "worker", down: false },
      ["2 Worker goes down", "4.5 Worker is up again"],
    ],
    [
      "a boundary's outage",
      { kind: "boundary", boundary: "zone-b", down: true },
      { kind: "boundary", boundary: "zone-b", down: false },
      ["2 Zone b goes down", "4.5 The outage of Zone b ends"],
    ],
    [
      "a slowdown",
      { kind: "slow", node: "worker", factor: 5 },
      { kind: "slow", node: "worker", factor: 1 },
      ["2 Worker slows down: its work takes 5 times as long", "4.5 Worker is back to its normal speed"],
    ],
    [
      "failures",
      { kind: "fail", node: "worker", rate: 0.1 },
      { kind: "fail", node: "worker", rate: 0 },
      ["2 Worker starts failing 10% of its work", "4.5 The extra failures at Worker end"],
    ],
    [
      "a cut connection",
      { kind: "link", edge: "request", cut: true },
      { kind: "link", edge: "request", cut: false },
      ["2 The connection from Caller to Worker is cut", "4.5 The connection from Caller to Worker is back"],
    ],
  ])("tells %s and its end, at their exact times", (_, on, off, lines) => {
    expect(run(fault(2000, on), fault(4500, off))).toEqual(lines);
    expect(run(fault(2000, on))).toEqual(lines.slice(0, 1));
  });

  it("tells of an outside API that gets slower, whose time is set as the API's own", () =>
    expect(
      story(waitingFixture(), sim(3000, { timeline: [fault(1000, { kind: "slow", node: "partner", factor: 2 })] })),
    ).toEqual(["1 Partner scoring API slows down: its work takes 2 times as long"]));

  it("says by how much when a slowdown changes, also when it gets smaller", () =>
    expect(
      run(
        fault(1000, { kind: "slow", node: "worker", factor: 10 }),
        fault(2000, { kind: "slow", node: "worker", factor: 2 }),
        fault(3000, { kind: "slow", node: "worker", factor: 2 }),
      ),
    ).toEqual([
      "1 Worker slows down: its work takes 10 times as long",
      "2 Worker now takes 2 times as long as normal",
    ]));

  it("says nothing of a fault that changes nothing", () =>
    expect(
      run(
        // It takes no time, so nothing takes longer.
        fault(1000, { kind: "slow", node: "store", factor: 10 }),
        // It's down already, with its boundary.
        fault(2000, { kind: "boundary", boundary: "zone-b", down: true }),
        fault(3000, { kind: "node", node: "worker", down: true }),
        fault(4000, { kind: "node", node: "worker", down: false }),
      ),
    ).toEqual(["2 Zone b goes down"]));

  it("tells what came of several changes in one moment, and what it starts with", () => {
    expect(
      run(
        fault(1000, { kind: "node", node: "worker", down: true }),
        fault(1000, { kind: "node", node: "worker", down: false }),
        fault(2000, { kind: "slow", node: "worker", factor: 2 }),
        fault(2000, { kind: "slow", node: "worker", factor: 5 }),
      ),
    ).toEqual(["2 Worker slows down: its work takes 5 times as long"]);
    expect(run(fault(0, { kind: "node", node: "worker", down: true }))).toEqual(["0 Worker goes down"]);
    const setup = { status: { worker: "down" as const, queue: "paused" as const } };
    expect(story(drills(), sim(3000, { setup }))).toEqual(["0 Worker is down from the start"]);
  });

  it("tells what was done by hand, and nothing that was done after the end", () => {
    const c = start(drills(), sim(6000, { traffic: [steady("caller", 5, 5000)] }));
    c.seek(1500);
    c.setNodeStatus("worker", "down");
    c.seek(2500);
    c.setNodeStatus("worker", "up");
    const lines = ["1.5 Worker goes down", "2.5 Worker is up again"];
    expect(told(c)).toEqual(lines);
    c.setNodeStatus("store", "down");
    expect(told(c)).toEqual(lines);
  });
});

describe("full threads", () => {
  // Four threads, and a partner that takes 250 ms: sixteen requests a second at most.
  const full = "All threads of Decision service are waiting for calls they made";
  const lines = (simulation: Simulation) =>
    story(waitingFixture(), simulation).filter((line) => line.includes("thread"));

  it("are told from the moment they were all waiting, when requests then waited for them", () => {
    const slow = { kind: "slow" as const, node: "partner", factor: 10 as const };
    const run = (timeline: Simulation["timeline"]) =>
      lines(sim(12_000, { traffic: [steady("source", 4, 12_000)], timeline }));
    const [line, ...rest] = run([fault(4000, slow)]);
    expect(rest).toEqual([]);
    expect(line).toContain(full);
    expect(parseFloat(line)).toBeGreaterThan(4);
    expect(parseFloat(line)).toBeLessThan(6);
    expect(run([])).toEqual([]);
  });

  it("aren't told when they were full only briefly", () =>
    expect(
      lines(sim(9000, { traffic: [{ id: "burst", node: "source", shape: { kind: "burst", count: 12, atMs: 1000 } }] })),
    ).toEqual([]));

  it("aren't told when nobody waited for one", () => {
    // Four requests hold four threads for a long time, and no fifth comes.
    const d = waitingFixture();
    d.nodes[2].props = { latencyMs: 6000, api: { latencyMs: 6000 }, jitter: 0 };
    expect(
      story(d, sim(9000, { traffic: [{ id: "burst", node: "source", shape: { kind: "burst", count: 4 } }] })),
    ).toEqual([]);
  });

  it("aren't told when they were busy working", () => {
    const d = waitingFixture();
    d.nodes[1].props = { replicas: 1, concurrency: 4, latencyMs: 900, jitter: 0 };
    d.nodes[2].props = { latencyMs: 50, api: { latencyMs: 50 }, jitter: 0 };
    d.edges[1].props = { travelMs: 10 };
    const lines = story(d, sim(14_000, { traffic: [steady("source", 20, 14_000)] }));
    expect(lines).toEqual([expect.stringContaining("Work starts piling up at Decision service")]);
  });
});

describe("a growing queue", () => {
  const diagram = (latencyMs = 100): DiagramFile => ({
    format: "diagrams/v1",
    title: "Jobs",
    nodes: [
      { id: "source", stencil: "client.user", label: "Shop", x: 0, y: 0, props: { ratePerSec: 0 } },
      { id: "queue", stencil: "rabbitmq.queue", label: "Jobs", x: 300, y: 0 },
      {
        id: "worker",
        stencil: "service.dotnet",
        label: "Worker",
        x: 600,
        y: 0,
        // Ten a second.
        props: { latencyMs, concurrency: 1, replicas: 1, jitter: 0 },
      },
    ],
    edges: [
      { id: "in", from: "source", to: "queue" },
      { id: "out", from: "queue", to: "worker" },
    ],
  });

  it("is told from where it left its old level", () => {
    const [line, ...rest] = story(
      diagram(),
      sim(24_000, { traffic: [steady("source", 8, 6000), steady("source", 15, 18_000, 6000)] }),
    );
    expect(rest).toEqual([]);
    expect(line).toContain("Work starts piling up at Jobs");
    expect(parseFloat(line)).toBeGreaterThan(5.9);
    expect(parseFloat(line)).toBeLessThan(8);
  });

  it("isn't told when its consumer keeps up, nor of a burst that drains", () => {
    expect(story(diagram(), sim(20_000, { traffic: [steady("source", 9, 20_000)] }))).toEqual([]);
    const burst = { id: "burst", node: "source", shape: { kind: "burst" as const, count: 150, atMs: 2000 } };
    expect(story(diagram(), sim(22_000, { traffic: [burst] }))).toEqual([]);
  });

  it("isn't told when it grew for less than ten seconds and drained", () =>
    expect(
      story(
        diagram(),
        sim(25_000, { traffic: [steady("source", 20, 7000, 3000), steady("source", 2, 10_000, 10_000)] }),
      ),
    ).toEqual([]));

  it("isn't told of a level that stays, however long the queue", () =>
    expect(
      story(
        diagram(),
        sim(25_000, {
          traffic: [
            { id: "first", node: "source", shape: { kind: "burst", count: 100 } },
            steady("source", 10, 25_000),
          ],
        }),
      ),
    ).toEqual([]));
});

describe("extra calls from retries", () => {
  const retries = (lines: string[]) => lines.filter((line) => line.includes("Retries"));
  it("are told once they're at least as many as the first tries, and not without retries", () => {
    expect(retries(example(slowPayment, "three-retries-hold-threads"))).toEqual([
      expect.stringMatching(/^\d+(\.\d+)? Retries at least double the calls from Checkout to Payment provider$/),
    ]);
    expect(retries(example(slowPayment, "timeout-600"))).toEqual([]);
  });

  const checkout = (simulation: Partial<Simulation>) => {
    const d = structuredClone(retryStorm) as unknown as DiagramFile;
    const { timeline: _, ...base } = d.simulations!.find((s) => s.id === "three-quick-retries")!;
    return retries(story(d, { ...base, durationMs: 20_000, expectations: [], ...simulation }));
  };
  // At 0.5 every second call fails: three quarters as many retries as first tries.
  it.each([0.1, 0.5] as const)("aren't told when they are few: %s of the calls fail", (rate) =>
    expect(checkout({ durationMs: 13_000, timeline: [fault(1000, { kind: "fail", node: "payments", rate })] })).toEqual(
      [],
    ),
  );
  it("aren't told when only the traffic stopped, and late retries met no first tries", () => {
    const d = structuredClone(retryStorm) as unknown as DiagramFile;
    const sims = d.simulations!.find((s) => s.id === "three-quick-retries")!;
    const pay = d.edges.find((e) => e.id === "pay")!;
    const caller = pay.props!.caller as { retry: object };
    caller.retry = { ...caller.retry, backoffMs: 9000, maxAttempts: 2 };
    const node = sims.traffic[0].node;
    const lines = story(d, {
      ...sims,
      setup: undefined,
      expectations: [],
      durationMs: 24_000,
      traffic: [steady(node, 40, 8000)],
      timeline: [fault(0, { kind: "fail", node: "payments", rate: 0.5 })],
    });
    expect(retries(lines)).toEqual([]);
  });
});

describe("the same run, however it was watched", () => {
  const storm = slowPayment as unknown as DiagramFile;
  const simulation = storm.simulations!.find((s) => s.id === "three-retries-hold-threads")!;

  // Long enough for the retries, which double at 10.6 s, and for a queue to have grown for ten.
  const short = { ...simulation, durationMs: 16_000, expectations: [] };
  it.each<[string, (c: LiveController) => void]>([
    [
      "played fast",
      (c) => {
        c.setSpeed(8);
        c.setPlaying(true);
        for (let i = 0; i < 200 && !c.getState().run!.done; i++) c.advance(16.7);
      },
    ],
    [
      "played slowly, paused and stepped",
      (c) => {
        c.setSpeed(0.5);
        c.setPlaying(true);
        for (let i = 0; i < 200; i++) c.advance(33.4);
        c.setPlaying(false);
        c.step(250);
      },
    ],
    [
      "jumped about in, also back from the end",
      (c) => {
        for (const ms of [3970, 9000, 0, 600_000, 4000]) c.seek(ms);
      },
    ],
  ])("tells the same when it was %s", (_, watch) => {
    const expected = [
      "3 Payment provider slows down: its work takes 10 times as long",
      "3.97 All threads of Checkout are waiting for calls they made",
      "4.02 Work starts piling up at Checkout",
      "10.61 Retries at least double the calls from Checkout to Payment provider",
    ];
    const c = start(storm, short);
    watch(c);
    expect(told(c)).toEqual(expected);
  });

  it("tells what was done by hand, but not what was done after the run had ended", () => {
    const c = start(faultDrillFixture(), sim(4000, { traffic: [steady("caller", 5, 4000)] }));
    c.seek(1000);
    c.setNodeStatus("worker", "paused");
    expect(told(c)).toEqual(["1 Worker is paused"]);
    c.setNodeStatus("caller", "down");
    expect(told(c)).toEqual(["1 Worker is paused"]);
  });

  it("follows a diagram changed during the run", () => {
    const drop = (when: number) => {
      const c = start(waitingFixture(), sim(12_000, { traffic: [steady("source", 30, 12_000)] }));
      c.seek(when);
      return c;
    };
    const before = told(drop(0));
    expect(before.some((line) => line.includes("All threads"))).toBe(true);
    const c = drop(500);
    const more = waitingFixture();
    more.nodes[1].props!.concurrency = 100;
    expect(c.updateDiagram(more)).toBe("patched");
    expect(told(c)).toEqual([]);
    // A change of shape starts the run again, with the new names.
    const renamed = waitingFixture();
    renamed.nodes[1].label = "Scoring";
    renamed.nodes.push({ id: "extra", stencil: "generic.service", label: "Extra", x: 0, y: 600 });
    expect(c.updateDiagram(renamed)).toBe("reloaded");
    expect(told(c).join()).toContain("All threads of Scoring");
  });

  it("names a component the same inside a collapsed boundary", () => {
    const d = faultDrillFixture();
    const run = sim(4000, { timeline: [fault(1000, { kind: "node", node: "worker", down: true })] });
    const open = story(d, run);
    d.groups![1].collapsed = true;
    expect(story(d, run)).toEqual(open);
    expect(open).toEqual(["1 Worker goes down"]);
  });

  it("puts what happened first first, and a fault before what was measured in the same moment", () => {
    const c = start(storm, simulation);
    c.seek(600_000);
    const moments = tellStory(storyRequest(c))!;
    expect(moments.map((m) => m.atMs)).toEqual(moments.map((m) => m.atMs).sort((a, b) => a - b));
    const at = moments.find((m) => m.kind === "threads")!.atMs;
    const together = start(storm, {
      ...simulation,
      timeline: [...simulation.timeline!, fault(at, { kind: "link", edge: storm.edges[0].id, cut: true })],
    });
    together.seek(600_000);
    const same = tellStory(storyRequest(together))!.filter((m) => m.atMs === at);
    expect(same[0].kind).toBe("link");
  });

  it("tells nothing of a run that came out otherwise, or is too large to play again", () => {
    const c = start(storm, simulation);
    c.seek(600_000);
    const asked = storyRequest(c);
    expect(tellStory({ ...asked, mark: asked.mark.replace(/\d+/, "1") })).toBeUndefined();
    const context = structuredClone(asked.context);
    Object.assign(context.origin.simulation.traffic[0].shape, { ratePerSec: 1e9 });
    expect(tellStory({ ...asked, context })).toBeUndefined();
  });
});
