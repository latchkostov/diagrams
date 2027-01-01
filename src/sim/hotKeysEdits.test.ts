import { describe, expect, it } from "vitest";
import { trafficOf } from "../cost/traffic";
import { kedaLesson, resourceLesson } from "../model/autoscalingLessons";
import type { DiagramFile } from "../model/types";
import { run, start, world, type Props } from "../test/hotKeyWorld";
import { analyzeCapacity } from "./capacity";
import { createEngine, observeEngineEvents } from "./engine";

/** More messages a second that wait, in the 40 seconds after the first `warm`. */
function growth(d: DiagramFile, warm = 20_000) {
  const engine = start(d);
  const before = run(engine, warm).nodes.topic.backlog;
  return (run(engine, 40_000).nodes.topic.backlog - before) / 40;
}
const reader = (replicas: number, latencyMs = 100, concurrency = 1): Props => ({ replicas, latencyMs, concurrency });

interface Seen {
  message: { partition?: number; family: { root: number } };
}
/** The topic alone, with its traffic off: what waits in each group's lines, by root message. */
function still(topic: Props, groups: string[], seed = 1) {
  const d = world(
    topic,
    groups.map((group) => ({ id: group, props: reader(1), edge: { group } })),
    1,
  );
  let state: { nodes: { id: string; groups: { pending: Iterable<Seen["message"]> }[] }[] };
  const order: number[] = [];
  const engine = createEngine({
    seed,
    maxParticles: 0,
    verifyLedger: (s) => (state = { nodes: [...s.nodes] } as never),
  });
  observeEngineEvents(engine, (event) => {
    if (event.kind === "process" && event.nodeId === groups[0]) order.push(event.messageId!);
  });
  engine.load(d);
  const lines = () =>
    state.nodes
      .find((node) => node.id === "topic")!
      .groups.map((group) => new Map([...group.pending].map((m) => [m.family.root, m.partition] as const)));
  return {
    engine,
    lines,
    order,
    pause: (on: boolean) => groups.forEach((id) => engine.setNodeStatus(id, on ? "paused" : "up")),
  };
}

describe("a message the partition's own reader doesn't take", () => {
  it("is handed to the next that does, also when the first has no room at all", () => {
    const d = world(
      { partitions: 2, hotKeyShare: 1 },
      [
        { id: "a", props: reader(1, 100, 0), edge: { filter: ["Other"] } },
        { id: "b", props: reader(1) },
      ],
      5,
    );
    const { nodes } = run(start(d), 30_000);
    expect(nodes.topic.backlog).toBeLessThan(3);
    expect(nodes.b.processed).toBeGreaterThan(140);
    expect(analyzeCapacity(d).nodes.topic.capacity).toBeCloseTo(10, 6);
  });
});

describe("edits while messages wait", () => {
  it("gives a message one partition for every group", () => {
    for (let seed = 1; seed < 40; seed++) {
      const { engine, lines, pause } = still({ partitions: 4 }, ["a", "b"], seed);
      pause(true);
      engine.inject("source", 3);
      run(engine, 2000);
      engine.setNodeProps("topic", { hotKeyShare: 0.4 });
      run(engine, 50);
      const [a, b] = lines();
      expect(a.size).toBe(3);
      expect(b, `seed ${seed}`).toEqual(a);
    }
  });

  it("keeps the order in which they were published when lines become one", () => {
    const { engine, order, pause } = still({ partitions: 4, hotKeyShare: 0.4 }, ["a"]);
    pause(true);
    engine.inject("source", 10);
    run(engine, 3000);
    engine.setNodeProps("topic", { partitions: 1 });
    pause(false);
    run(engine, 5000);
    expect(order).toHaveLength(10);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("never keeps a message in a partition that is gone, when a reader hands back what it has", () => {
    for (const to of [1, 2]) {
      const d = world(
        { partitions: 6, hotKeyShare: 0.2 },
        [
          { id: "a", props: reader(3, 400) },
          { id: "b", props: reader(3, 400), edge: { travelMs: 20 } },
        ],
        60,
      );
      let state: { nodes: { id: string; groups: { pending: Iterable<Seen["message"]> }[] }[] };
      const engine = createEngine({
        seed: 1,
        maxParticles: 0,
        verifyLedger: (s) => (state = { nodes: [...s.nodes] } as never),
      });
      engine.load(d);
      engine.setTraffic(true);
      run(engine, 3000);
      engine.setNodeProps("topic", { partitions: to });
      for (let i = 0; i < 40; i++) {
        engine.step(50);
        const last = new Map<number, number>();
        for (const m of state!.nodes.find((n) => n.id === "topic")!.groups[0].pending) {
          const partition = m.partition!;
          expect(partition).toBeLessThan(to);
          // What comes back is older than what never left, and goes before it.
          expect(m.family.root).toBeGreaterThan(last.get(partition) ?? 0);
          last.set(partition, m.family.root);
        }
      }
    }
  });
});

it("what is on its way when the topic gets a key is spread over the readers it goes to", () => {
  const d = world({ partitions: 4 }, [{ props: reader(4, 1000), edge: { travelMs: 600 } }], 1);
  const engine = createEngine({ seed: 1, maxParticles: 0 });
  engine.load(d);
  engine.inject("source", 4);
  while (!engine.snapshot().nodes.topic.processed) engine.step(50);
  run(engine, 300);
  expect(engine.snapshot().nodes.topic.backlog).toBe(0);
  engine.setNodeProps("topic", { hotKeyShare: 0.05 });
  // One reader alone would take four seconds.
  run(engine, 3000);
  expect(engine.snapshot().nodes.reader.processed).toBe(4);
});

describe("messages nobody reads", () => {
  it("have a place among the topic's messages, for whoever reads them later", () => {
    let parked: { partition?: number }[] = [];
    const engine = createEngine({
      seed: 1,
      maxParticles: 0,
      verifyLedger(s) {
        const topic = [...s.nodes].find((n) => n.id === "topic") as never as { pending: Iterable<Seen> };
        parked = [...topic.pending].map((work) => work.message);
      },
    });
    engine.load(world({ partitions: 4, hotKeyShare: 0.4 }, []));
    engine.inject("source", 20);
    run(engine, 4000);
    expect(parked).toHaveLength(20);
    const first = parked.map((m) => m.partition);
    expect(first.every((p) => p !== undefined && p < 4)).toBe(true);
    expect(first.filter((p) => p === 0).length).toBeGreaterThanOrEqual(10);
  });
});

describe("the sums, where playback says something else", () => {
  it("KEDA from zero: the busiest reader's limit is a number, and Monthly use says it's full", () => {
    const keda = kedaLesson("kafka", { node: "topic", group: "g" });
    Object.assign(keda.controller, { pollingMs: 1000, maxReplicas: 6, minReplicas: 0, initialReplicas: 0 });
    const d = world(
      { partitions: 6, hotKeyShare: 0.4 },
      [
        {
          props: {
            ...reader(1),
            resources: { ...resourceLesson(), cpuMsPerMessage: 0, startup: { delayMs: 500, jitterFraction: 0 } },
            autoscaling: keda,
          } as never,
        },
      ],
      30,
    );
    expect(growth(d, 60_000)).toBeCloseTo(5, 0);
    expect(analyzeCapacity(d).nodes.topic.hotKey!.readers.reader).toBeCloseTo(20, 6);
    expect([...trafficOf(d, { id: "", title: "", traffic: [] }).full]).toEqual(["reader"]);
  });

  it("an instant target has no ceiling", () => {
    const d = world({ partitions: 3, hotKeyShare: 1 }, [{ stencil: "aws.sqs", props: {} }], 2000);
    const engine = start(d, 10);
    run(engine, 5000);
    expect(engine.snapshot().nodes.topic.backlog).toBe(0);
    expect(analyzeCapacity(d).nodes.topic.capacity).toBe(Infinity);
  });

  it("two connections to one service share its readers", () => {
    const d = world({ partitions: 6, hotKeyShare: 0.4 }, [{ props: reader(6, 100, 4) }], 100);
    d.edges.push({ ...structuredClone(d.edges[1]), id: "again" });
    expect(growth(d)).toBeGreaterThan(5);
    expect([...trafficOf(d, { id: "", title: "", traffic: [] }).full]).toEqual(["reader"]);
  });
});

describe("the advice, followed", () => {
  const advice = (d: DiagramFile) => analyzeCapacity(d).suggestion;
  it("more instances, while they still help", () => {
    const d = world({ partitions: 6, hotKeyShare: 0.4 }, [{ props: reader(3) }], 18);
    expect(growth(d)).toBeGreaterThan(0.5);
    expect(advice(d)).toBe("reader: raise replicas from 3 to 6.");
    d.nodes[2].props!.replicas = 6;
    expect(growth(d)).toBeLessThan(0.1);
  });

  it("no more partitions for a key that fills one alone", () => {
    const d = world({ partitions: 1, hotKeyShare: 1 }, [{ props: reader(6) }], 20);
    expect(advice(d)).not.toMatch(/Partitions →|raise/);
    expect(advice(d)).toContain("Spread the key");
  });

  it("more partitions and instances, when both are needed and enough", () => {
    const d = world({ partitions: 2, hotKeyShare: 0.2 }, [{ props: reader(2) }], 25);
    const [, partitions, replicas] = /partitions from 2 to (\d+) .*replicas from 2 to (\d+)/.exec(advice(d))!;
    Object.assign(d.nodes[1].props!, { partitions: +partitions });
    Object.assign(d.nodes[2].props!, { replicas: +replicas });
    expect(growth(d)).toBeLessThan(0.1);
  });
});

describe("processor time that several hot partitions share", () => {
  const resources = { ...resourceLesson(), cpuMsPerMessage: 40, startup: { delayMs: 0, jitterFraction: 0 } };
  const props = { ...reader(6, 100, 4), resources: { ...resources, cpuLimitMilli: 1000 } } as Props;
  const full = (d: DiagramFile) => [...trafficOf(d, { id: "", title: "", traffic: [] }).full];
  /** One service that reads two topics, or one topic twice. */
  const twice = (rate: number, topics: boolean) => {
    const d = world({ partitions: 6, hotKeyShare: 0.4 }, [{ props }], rate);
    if (topics) {
      d.nodes.push(
        { ...structuredClone(d.nodes[1]), id: "topic-2" },
        { ...structuredClone(d.nodes[0]), id: "source-2" },
      );
      d.edges.push({ id: "in-2", from: "source-2", to: "topic-2" });
    }
    const again = structuredClone(d.edges[1]);
    d.edges.push({ ...again, id: "again", from: topics ? "topic-2" : "topic", props: { ...again.props, group: "h" } });
    return d;
  };
  it.each([true, false])("is added up by replica (two topics: %s)", (topics) => {
    const d = twice(36, topics);
    expect(analyzeCapacity(d).nodes.topic.capacity).toBeCloseTo(25, 6);
    expect(full(d)).toEqual(["reader"]);
    expect(growth(d)).toBeGreaterThan(4);
    const less = twice(23, topics);
    expect(full(less)).toEqual([]);
    expect(growth(less)).toBeLessThan(0.3);
  });

  /** One topic, and one service that reads all of it for a group, and `filter` of it for another. */
  const sharing = (partitions: number, share: number, replicas: number, latencyMs: number, a: number, b = 0) => {
    const d = world(
      { partitions, hotKeyShare: share },
      [{ props: reader(replicas, latencyMs), edge: { travelMs: 50 } }],
      a,
    );
    d.nodes[0].props!.messageType = "A";
    d.edges.push({ ...structuredClone(d.edges[1]), id: "again", props: { group: "h", travelMs: 50 } });
    if (!b) return d;
    d.nodes.push({ ...structuredClone(d.nodes[0]), id: "other", props: { ratePerSec: b, messageType: "B" } });
    d.edges.push({ id: "in-2", from: "other", to: "topic" });
    d.edges.at(-2)!.props!.filter = ["B"];
    return d;
  };
  it.each([
    ["all of it twice", 5, 6, (replicas: number) => sharing(12, 0.2, replicas, 50, 45)],
    ["all and one type", 3, 4, (replicas: number) => sharing(6, 0.4, replicas, 100, 5, 11)],
  ] as const)("gives no number for threads that two groups share: %s", (_, short, enough, at) => {
    const d = at(short);
    const { nodes, suggestion } = analyzeCapacity(d);
    // The sums have room for it. Playback falls behind.
    expect(nodes.reader.utilization).toBeLessThan(1);
    expect(growth(d)).toBeGreaterThan(0.3);
    expect(nodes.reader.mayLag).toBe("reader");
    expect(suggestion).toMatch(/^reader: consumer groups share its threads/);
    expect(suggestion).not.toMatch(/\d/);
    expect(trafficOf(d, { id: "", title: "", traffic: [] }).unsure.sharedThreads).toContain("topic");
    // Nor when it's surely too much.
    expect(analyzeCapacity(at(1)).suggestion).toBe(suggestion);
    // Both of the ways out that it names.
    expect(growth(at(enough))).toBeLessThan(0.1);
    d.nodes.push({ ...structuredClone(d.nodes[2]), id: "own" });
    d.edges.find((edge) => edge.id === "again")!.to = "own";
    expect(growth(d)).toBeLessThan(0.1);
    expect(Object.values(analyzeCapacity(d).nodes).some((n) => n.mayLag)).toBe(false);
    // And without the key it keeps up, by the same sums.
    const even = at(short);
    delete even.nodes[1].props!.hotKeyShare;
    expect(growth(even)).toBeLessThan(0.1);
    expect(analyzeCapacity(even).nodes.reader.mayLag).toBeUndefined();
  });

  it("never asks for hundreds where there are six", () => {
    // Spread over any number of partitions, the key's 24.9/s take nearly all of one processor.
    const d = world({ partitions: 6, hotKeyShare: 0.4 }, [{ props }], 62);
    expect(analyzeCapacity(d).suggestion).toContain("Spread the key");
  });

  it("compares each group's own part with what its reader can take", () => {
    const d = world({ partitions: 6, hotKeyShare: 0.4 }, [{ props: reader(6, 100, 4), edge: { filter: ["A"] } }], 38, {
      stencil: "aws.kinesis",
    });
    d.nodes[0].props!.messageType = "A";
    d.nodes.push({ ...structuredClone(d.nodes[0]), id: "other", props: { ratePerSec: 9.5, messageType: "B" } });
    d.edges.push(
      { id: "in-2", from: "other", to: "topic" },
      { ...structuredClone(d.edges[1]), id: "b", props: { group: "h", filter: ["B"] } },
    );
    expect(full(d)).toEqual([]);
    expect(growth(d)).toBeLessThan(0.3);
    d.nodes[0].props!.ratePerSec = 120;
    expect(full(d)).toEqual(["reader"]);
    expect(growth(d)).toBeGreaterThan(1);
  });

  it("is also what work from elsewhere takes there", () => {
    const at = (rate: number) => {
      const d = world({ partitions: 6, hotKeyShare: 0.4 }, [{ props }], rate);
      d.nodes.push({ ...structuredClone(d.nodes[0]), id: "web", props: { ratePerSec: 60 } });
      d.edges.push({ id: "call", from: "web", to: "reader" });
      return d;
    };
    // 10/s on each replica, so 15/s are left for half of the topic's messages.
    expect(growth(at(27))).toBeLessThan(0.3);
    expect(growth(at(36))).toBeGreaterThan(1);
    expect(full(at(27))).toEqual([]);
    expect(full(at(36))).toEqual(["reader"]);
  });
});

it("a connection with an empty filter takes nothing, and holds nothing up", () => {
  const d = world(
    { partitions: 2, hotKeyShare: 1 },
    [
      { id: "a", props: reader(1, 100, 0), edge: { filter: [] } },
      { id: "b", props: reader(1) },
    ],
    5,
  );
  expect(run(start(d), 30_000).nodes.topic.backlog).toBeLessThan(3);
});

it.each(["kafka.topic", "redis.stream", "aws.sns"])(
  "%s without a hot key keeps nothing extra of a message",
  (stencil) => {
    for (const readers of [[], [{ props: reader(1, 10_000) }]]) {
      let messages: object[] = [];
      const engine = createEngine({
        seed: 1,
        maxParticles: 0,
        verifyLedger(s) {
          const topic = [...s.nodes].find((n) => n.id === "topic") as never as {
            pending: Iterable<{ message: object }>;
            groups: { pending: Iterable<object> }[];
          };
          messages = [...[...topic.pending].map((w) => w.message), ...topic.groups.flatMap((g) => [...g.pending])];
        },
      });
      engine.load(world({ partitions: 4 }, readers, 10, { stencil }));
      engine.inject("source", 40);
      run(engine, 3000);
      expect(messages.length).toBeGreaterThan(readers.length && stencil !== "kafka.topic" ? -1 : 20);
      for (const message of messages)
        for (const key of ["order", "place", "partition", "seat"]) expect(message).not.toHaveProperty(key);
    }
  },
);

it("a retry keeps its place at the back when a line doesn't merge with another", () => {
  const d = world({ partitions: 2, hotKeyShare: 1 }, [
    { props: { ...reader(1, 100), failureRate: 1, retry: "requeue" } as Props },
  ]);
  let line: number[] = [];
  const engine = createEngine({
    seed: 1,
    maxParticles: 0,
    verifyLedger(s) {
      const topic = [...s.nodes].find((n) => n.id === "topic") as never as {
        groups: { pending: Iterable<Seen["message"]> }[];
      };
      line = [...topic.groups[0].pending].map((m) => m.family.root);
    },
  });
  Object.assign(d.nodes[1].props!, { maxDeliveryCount: 50, deadLetter: "route" });
  engine.load(d);
  engine.inject("source", 12);
  const sorted = () => line.every((root, i) => !i || root > line[i - 1]);
  for (let i = 0; i < 200 && (line.length < 3 || sorted()); i++) engine.step(50);
  engine.setNodeStatus("reader", "paused");
  run(engine, 1000);
  const before = line;
  expect(sorted()).toBe(false);
  engine.setNodeProps("topic", { partitions: 4 });
  run(engine, 50);
  expect(line).toEqual(before);
});
