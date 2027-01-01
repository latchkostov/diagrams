import { describe, expect, it } from "vitest";
import { kedaLesson, resourceLesson } from "../model/autoscalingLessons";
import type { DiagramFile, Simulation } from "../model/types";
import { analyzeCapacity } from "./capacity";
import { analyzePlanningCapacity, sizingFix } from "./capacityPlanning";
import { createEngine } from "./engine";
import { trafficOf } from "../cost/traffic";
import { planScaling } from "./scalingPlanner";
import { partitionShare, readerLoads } from "./hotKeys";
import type { EdgeSimProps, NodeSimProps } from "./types";

type Props = Partial<NodeSimProps>;
interface Reader {
  id?: string;
  stencil?: string;
  props?: Props;
  edge?: Partial<EdgeSimProps> & { kind?: string };
}
/** A source, a topic, and its readers, all in one group. */
function world(topic: Props, readers: Reader[], rate = 100, { stencil = "kafka.topic", revision = "p4-w4" } = {}) {
  return {
    format: "diagrams/v2",
    title: "Hot",
    planning: { revision },
    nodes: [
      { id: "source", stencil: "client.browser", label: "Shops", x: 0, y: 0, props: { ratePerSec: rate } },
      { id: "topic", stencil, label: "Orders", x: 0, y: 0, props: topic },
      ...readers.map(({ id = "reader", stencil = "service.dotnet", props }) => ({
        id,
        stencil,
        label: id,
        x: 0,
        y: 0,
        props: { jitter: 0, failureRate: 0, ...props },
      })),
    ],
    edges: [
      { id: "in", from: "source", to: "topic" },
      ...readers.map(({ id = "reader", edge }) => ({
        id: `to-${id}`,
        from: "topic",
        to: id,
        props: { group: "g", ...edge },
      })),
    ],
  } as unknown as DiagramFile;
}
function start(d: DiagramFile, scale = 1, seed = 1) {
  const engine = createEngine({ seed, maxParticles: 0 });
  engine.load(d);
  engine.setScale(scale);
  engine.setTraffic(true);
  return engine;
}
function run(engine: ReturnType<typeof start>, ms: number) {
  for (let at = 0; at < ms; at += 50) engine.step(50);
  return engine.snapshot();
}
/** Messages that wait in the topic after `seconds`. */
const lag = (d: DiagramFile, seconds: number, scale = 1) => {
  const snapshot = run(start(d, scale), seconds * 1000);
  return snapshot.nodes.topic.backlog * scale;
};

describe("where a topic with a hot key keeps its messages", () => {
  it("adds up to all of them, and the first partition has the key", () => {
    for (const [share, partitions] of [
      [0.4, 6],
      [0.05, 64],
      [1, 3],
    ]) {
      const all = Array.from({ length: partitions }, (_, number) => partitionShare(number, share, partitions));
      expect(all.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      expect(all[0] - (all[1] ?? 0)).toBeCloseTo(share, 9);
    }
  });

  it("gives partition p to reader p mod all of them", () => {
    const loads = readerLoads(0.4, 6, [
      { id: "a", readers: 1 },
      { id: "b", readers: 3 },
    ]);
    // a: 1 and 5. b: 2 and 6, 3, 4.
    expect(loads.get("a")).toEqual([expect.closeTo(0.6, 9)]);
    expect(loads.get("b")).toEqual([expect.closeTo(0.2, 9), expect.closeTo(0.1, 9), expect.closeTo(0.1, 9)]);
    // What a doesn't take, b's readers do.
    const filtered = readerLoads(
      0.4,
      6,
      [
        { id: "a", readers: 1 },
        { id: "b", readers: 3 },
      ],
      (id) => id === "b",
    );
    expect(filtered.get("a")).toEqual([0]);
    expect(filtered.get("b")!.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
});

describe("a reader of a hot partition", () => {
  // 40% and a sixth of the rest: 50% of 120/s, for a reader that takes 40/s. So 20/s more every second.
  const d = world(
    { partitions: 6, hotKeyShare: 0.4 },
    [{ props: { latencyMs: 100, concurrency: 4, replicas: 6 }, edge: { travelMs: 100 } }],
    120,
  );

  it.each([1, 2, 5, 10, 20, 50])("falls behind as fast at %i messages a dot", (scale) => {
    const engine = start(d, scale);
    const before = run(engine, 20_000).nodes.topic.backlog;
    const grown = (run(engine, 60_000).nodes.topic.backlog - before) * scale;
    expect(Math.abs(grown - 1200)).toBeLessThan(1200 * 0.02 + scale / 2);
  });

  it("is the only one that does: the others' messages are all handled", () => {
    const engine = start(d);
    const a = run(engine, 20_000).nodes.reader.processed;
    const b = run(engine, 40_000).nodes.reader.processed;
    // 40/s from the hot partition, and the other five's 60/s.
    expect((b - a) / 40).toBeCloseTo(100, 0);
  });

  it("has no more to do when the key is spread", () => {
    const even = structuredClone(d);
    even.nodes[1].props = { partitions: 6 };
    expect(lag(even, 60)).toBeLessThan(5);
  });

  it("isn't helped by more partitions and instances", () => {
    const more = structuredClone(d);
    more.nodes[1].props = { partitions: 24, hotKeyShare: 0.4 };
    more.nodes[2].props = { ...more.nodes[2].props, replicas: 24 };
    // Its share of the others is smaller: 42.5% of 120/s is still more than 40/s.
    expect(Math.abs(lag(more, 60) - 660)).toBeLessThan(660 * 0.03 + 5);
  });

  it("doesn't keep the others waiting, however much it was handed before it became slow", () => {
    const d = world(
      { partitions: 3, hotKeyShare: 0.9 },
      [{ props: { latencyMs: 100, concurrency: 30, replicas: 3 }, edge: { travelMs: 600 } }],
      300,
    );
    const engine = start(d);
    run(engine, 5000);
    engine.setNodeProps("reader", { concurrency: 1, latencyMs: 1000 });
    const before = run(engine, 10_000).nodes.reader.processed;
    // Three readers at 1/s each.
    expect((run(engine, 30_000).nodes.reader.processed - before) / 30).toBeCloseTo(3, 0);
  });

  it("does its processor work on one instance", () => {
    const resources = {
      ...resourceLesson(),
      cpuMsPerMessage: 40,
      startup: { delayMs: 0, jitterFraction: 0 },
    } as NodeSimProps["resources"];
    const props = { latencyMs: 50, concurrency: 4, resources };
    // All of 30/s for one partition: six readers do as well as one.
    const hot = world({ partitions: 6, hotKeyShare: 1 }, [{ props: { ...props, replicas: 6 } }], 30);
    const alone = world({ partitions: 1 }, [{ props: { ...props, replicas: 1 } }], 30);
    const [one, two] = [lag(hot, 30), lag(alone, 30)];
    expect(two).toBeGreaterThan(20);
    expect(Math.abs(one - two)).toBeLessThan(two * 0.02 + 2);
  });

  it("keeps falling behind when KEDA has started all it may", () => {
    const keda = kedaLesson("kafka", { node: "topic", group: "g" });
    Object.assign(keda.controller, { pollingMs: 1000, maxReplicas: 6 });
    const scaled = structuredClone(d);
    scaled.nodes[2].props = {
      ...scaled.nodes[2].props,
      replicas: 1,
      resources: { ...resourceLesson(), cpuMsPerMessage: 0, startup: { delayMs: 500, jitterFraction: 0 } },
      autoscaling: keda,
    } as never;
    const engine = start(scaled);
    const before = run(engine, 60_000);
    const after = run(engine, 30_000);
    expect(after.nodes.reader.activeReplicas ?? 6).toBe(6);
    expect((after.nodes.topic.backlog - before.nodes.topic.backlog) / 30).toBeCloseTo(20, 0);
  });
});

describe("a deny rule with a hot key", () => {
  it("gets what a full or missing reader doesn't take, as without one", () => {
    const d = world({ partitions: 3, hotKeyShare: 0.5 }, [
      { props: { latencyMs: 1000, concurrency: 1, replicas: 3 } },
      { id: "no", edge: { deny: true } },
    ]);
    const engine = start(d);
    expect(run(engine, 10_000).nodes.topic.backlog).toBeLessThan(5);
    engine.setNodeStatus("reader", "down");
    expect(run(engine, 10_000).nodes.topic.backlog).toBeLessThan(5);
  });
});

describe("turning a hot key on and off", () => {
  it("loses nothing, and the run goes on from a checkpoint", () => {
    const d = world({ partitions: 6, hotKeyShare: 0.6 }, [
      { props: { latencyMs: 50, concurrency: 2, replicas: 3 }, edge: { travelMs: 300 } },
    ]);
    const engine = start(d);
    for (const hotKeyShare of [0, 0.9, 0, 0.2]) {
      run(engine, 2000);
      engine.setNodeProps("topic", { hotKeyShare });
    }
    const checkpoint = engine.checkpoint();
    const first = JSON.stringify(run(engine, 3000));
    engine.restore(checkpoint);
    expect(JSON.stringify(run(engine, 3000))).toBe(first);
    engine.setTraffic(false);
    const end = run(engine, 60_000);
    expect(end.nodes.reader.processed).toBe(end.nodes.topic.processed);
  });
});

describe("where there is no hot key", () => {
  const play = (d: DiagramFile) => {
    const engine = start(d, 1, 7);
    run(engine, 8000);
    return JSON.stringify(engine.snapshot());
  };
  const readers = [{ props: { latencyMs: 80, concurrency: 2, replicas: 3, jitter: 0.5, failureRate: 0.1 } }];
  it.each([
    ["redis.streams", "p4-w4"],
    ["pulsar.topic", "p4-w4"],
    ["aws.sns", "p4-w4"],
    ["rabbitmq.queue", "p4-w4"],
    ["kafka.topic", "p4-w2"],
    ["kafka.topic", "p2"],
  ])("%s in %s plays the same with the setting", (stencil, revision) => {
    const [off, on] = [{}, { hotKeyShare: 0.7 }].map((hot) =>
      world({ partitions: 3, ...hot }, readers, 60, { stencil, revision }),
    );
    expect(play(on)).toBe(play(off));
    expect(analyzeCapacity(on).nodes).toEqual(analyzeCapacity(off).nodes);
  });

  it("0 is the same as nothing", () => {
    const [off, on] = [{}, { hotKeyShare: 0 }].map((hot) => world({ partitions: 3, ...hot }, readers, 60));
    expect(play(on)).toBe(play(off));
    expect(analyzeCapacity(on)).toEqual(analyzeCapacity(off));
    expect(JSON.stringify(analyzeCapacity(off))).not.toContain("hotKey");
  });

  it("the same messages come with one: only who reads them changes", () => {
    const [off, on] = [{}, { hotKeyShare: 0.7 }].map((hot) => world({ partitions: 3, ...hot }, [{}], 60));
    const counts = [off, on].map((d) => run(start(d, 1, 7), 10_000).nodes.topic.processed);
    expect(counts[1]).toBe(counts[0]);
  });
});

describe("Show capacity with a hot key", () => {
  const cases: [string, Props, Reader[]][] = [
    [
      "40% for one of six",
      { partitions: 6, hotKeyShare: 0.4 },
      [{ props: { latencyMs: 100, concurrency: 4, replicas: 6 } }],
    ],
    [
      "fewer readers than partitions",
      { partitions: 12, hotKeyShare: 0.2 },
      [{ props: { latencyMs: 50, concurrency: 2, replicas: 5 } }],
    ],
    [
      "two services",
      { partitions: 8, hotKeyShare: 0.3 },
      [
        { id: "a", props: { latencyMs: 100, concurrency: 2, replicas: 2 } },
        { id: "b", props: { latencyMs: 50, concurrency: 1, replicas: 3 } },
      ],
    ],
    ["a function", { partitions: 4, hotKeyShare: 0.5 }, [{ stencil: "aws.lambda", props: { latencyMs: 40 } }]],
    [
      "processor time",
      { partitions: 4, hotKeyShare: 0.5 },
      [
        {
          props: {
            latencyMs: 20,
            concurrency: 4,
            replicas: 4,
            resources: {
              ...resourceLesson(),
              cpuMsPerMessage: 40,
              startup: { delayMs: 0, jitterFraction: 0 },
            } as NodeSimProps["resources"],
          },
        },
      ],
    ],
  ];
  it.each(cases)("%s: what it says the topic can take is where messages start to pile up", (_, topic, readers) => {
    const at = (rate: number) => world(topic, readers, rate);
    const limit = analyzeCapacity(at(10)).nodes.topic.capacity;
    expect(Number.isFinite(limit)).toBe(true);
    const growth = (rate: number) => {
      const engine = start(at(rate));
      const before = run(engine, 20_000).nodes.topic.backlog;
      return (run(engine, 40_000).nodes.topic.backlog - before) / 40;
    };
    expect(growth(limit * 0.95)).toBeLessThan(limit * 0.01);
    expect(growth(limit * 1.1)).toBeGreaterThan(limit * 0.005);
  });

  const d = world(...([cases[0][1], cases[0][2], 120] as const));
  it("says which part one partition gets, and what the readers could take without it", () => {
    const { nodes, suggestion, connections } = analyzeCapacity(d);
    expect(nodes.topic.capacity).toBeCloseTo(80, 6);
    expect(nodes.topic.hotKey).toEqual({
      share: expect.closeTo(0.5, 9),
      even: expect.closeTo(240, 6),
      readers: { reader: expect.closeTo(80, 6) },
    });
    expect(connections["to-reader"]).toBeCloseTo(120, 6);
    expect(suggestion).toContain("50% of the messages");
  });

  it("sends each service what its partitions get", () => {
    const { connections, nodes } = analyzeCapacity(world(...([cases[2][1], cases[2][2], 50] as const)));
    // a has partitions 1, 2, 6 and 7 of 8, b the others.
    expect(connections["to-a"]).toBeCloseTo(50 * (0.3 + (0.7 * 4) / 8), 6);
    expect(connections["to-b"]).toBeCloseTo((50 * 0.7 * 4) / 8, 6);
    expect(nodes.a.offered).toBeCloseTo(connections["to-a"], 9);
  });

  it("doesn't offer more instances or partitions where they don't help", () => {
    const sim = {
      id: "s",
      name: "s",
      traffic: [{ id: "t", node: "source", shape: { kind: "constant", ratePerSec: 300, durationMs: 60_000 } }],
    } as unknown as Simulation;
    const even = structuredClone(d);
    even.nodes[1].props = { partitions: 6 };
    const fix = (d: DiagramFile) => {
      const reader = analyzePlanningCapacity(d, sim).nodes.reader;
      expect(reader.utilization).toBeGreaterThan(0.9);
      return sizingFix(d, sim, [reader]);
    };
    expect(fix(even)).not.toBeNull();
    expect(fix(d)).toBeNull();
  });
});

describe("where more readers don't help", () => {
  const scaled = (topic: Props) => {
    const keda = kedaLesson("kafka", { node: "topic", group: "g" });
    Object.assign(keda.controller, { pollingMs: 1000, maxReplicas: 2 });
    keda.controller.settings.syncMs = 1000;
    const resources = { ...resourceLesson(), cpuMsPerMessage: 0, startup: { delayMs: 500, jitterFraction: 0 } };
    const d = world({ partitions: 6, ...topic }, [
      { props: { latencyMs: 100, concurrency: 1, replicas: 1, resources, autoscaling: keda } as never },
    ]);
    d.simulations = [
      {
        id: "s",
        title: "Peak",
        traffic: [{ id: "t", node: "source", shape: { kind: "constant", ratePerSec: 40, durationMs: 40_000 } }],
      },
    ] as never;
    return d;
  };
  const answers = (d: DiagramFile) => planScaling(d).flatMap((plan) => plan.suggestions);

  it("the planner doesn't ask for more instances or partitions, and does when the key is spread", () => {
    expect(answers(scaled({})).map(({ kind, fix }) => [kind, !!fix])).toEqual([["max", true]]);
    expect(answers(scaled({ hotKeyShare: 1 }))).toEqual([]);
  });

  it("Monthly use says the reader gets more than it can handle, from the rate its busiest partition can't follow", () => {
    const readers = [{ props: { latencyMs: 100, concurrency: 4, replicas: 6 } }];
    const full = (rate: number, topic: Props = { hotKeyShare: 0.4 }) => [
      ...trafficOf(world({ partitions: 6, ...topic }, readers, rate), { id: "", title: "", traffic: [] }).full,
    ];
    expect(full(78)).toEqual([]);
    expect(full(82)).toEqual(["reader"]);
    expect(full(82, {})).toEqual([]);
  });
});

it("a message its reader doesn't take goes to the next that does, in playback as in the sums", () => {
  const d = world(
    { partitions: 4, hotKeyShare: 0.5 },
    [
      { id: "a", props: { latencyMs: 10, replicas: 1 }, edge: { filter: ["Other"] } },
      { id: "b", props: { latencyMs: 10, replicas: 3 } },
    ],
    60,
  );
  const { nodes } = run(start(d), 20_000);
  expect(nodes.a.processed).toBe(0);
  expect(nodes.topic.backlog).toBeLessThan(5);
  expect(nodes.b.processed).toBeGreaterThan(1150);
  expect(analyzeCapacity(d).connections["to-b"]).toBeCloseTo(60, 6);
});

it("10,000 partitions cost about what one line does", () => {
  const time = (topic: Props) => {
    const d = world(
      { partitions: 10_000, ...topic },
      [{ props: { latencyMs: 50, concurrency: 4, replicas: 60 }, edge: { travelMs: 50 } }],
      1000,
    );
    const engine = start(d);
    run(engine, 1000);
    const from = performance.now();
    run(engine, 5000);
    return performance.now() - from;
  };
  const least = (topic: Props) => Math.min(...Array.from({ length: 5 }, () => time(topic)));
  time({});
  // Measured: up to 1.25 times. Going through every partition for each message would be hundreds.
  expect(least({ hotKeyShare: 0.3 })).toBeLessThan(least({}) * 4 + 10);
});
