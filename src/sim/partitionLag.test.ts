import { expect, it } from "vitest";
import { run, start, world, type Props } from "../test/hotKeyWorld";
import { createEngine, randomDraws } from "./engine";

const slow: Props = { replicas: 3, latencyMs: 100, concurrency: 1 };
const topic = { partitions: 6, hotKeyShare: 0.4 };

it.each([1, 7, 20])("the busiest partition and the others add up to the lag, at %i messages a dot", (scale) => {
  // Two readers of 30/s in groups of their own: both fall behind, and the slower one more.
  const d = world(
    topic,
    [
      { id: "fast", props: slow, edge: { group: "fast" } },
      { id: "late", props: { ...slow, latencyMs: 300 }, edge: { group: "late" } },
    ],
    60,
  );
  const engine = start(d, scale);
  for (let second = 1; second <= 20; second++) {
    const { lag } = run(engine, 1000).nodes.topic;
    const read = engine.partitionLag("topic")!;
    expect(read.waiting + read.others).toBeCloseTo(Math.max(lag.fast, lag.late), 6);
    expect(read.waiting * read.partitions).toBeGreaterThanOrEqual(read.waiting + read.others - 1e-6);
  }
  expect(engine.partitionLag("topic")).toMatchObject({ group: "late", partitions: 6, partition: 1 });
});

it("reading it changes nothing: the same frames, snapshots and random draws", () => {
  const d = world(topic, [{ props: { ...slow, jitter: 0.3, failureRate: 0.1 } }], 40);
  const play = (read: boolean) => {
    const engine = start(d, 3);
    const seen: unknown[] = [];
    for (let at = 0; at < 20_000; at += 50) {
      engine.step(50);
      if (read) {
        engine.partitionLag("topic");
        engine.partitionLag("topic", 5);
      }
      if (at % 1000 === 0) seen.push(engine.snapshot(), structuredClone(engine.frame()));
    }
    return { seen, draws: randomDraws(engine) };
  };
  expect(play(true)).toEqual(play(false));
});

it("has nothing to say of a topic nobody reads, one without a key, one partition, or no topic", () => {
  const read = (props: Props, readers = [{ props: slow }]) => {
    const engine = start(world(props, readers, 60));
    run(engine, 5000);
    return engine.partitionLag("topic");
  };
  expect(read(topic, [])).toBeUndefined();
  expect(read({ partitions: 6 })).toBeUndefined();
  expect(read({ partitions: 1, hotKeyShare: 0.4 })).toBeUndefined();
  expect(read(topic)).toBeDefined();
  const engine = createEngine({ seed: 1 });
  expect(engine.partitionLag("topic")).toBeUndefined();
});

it("says that nothing waits once there is a reader", () => {
  const engine = start(world(topic, [{ props: slow }], 1));
  expect(engine.partitionLag("topic")).toEqual({ group: "g", partitions: 6, partition: 1, waiting: 0, others: 0 });
});

it("follows edits and readers that come and go during a run", () => {
  const engine = start(world({ partitions: 6 }, [{ props: slow }], 60));
  run(engine, 5000);
  expect(engine.partitionLag("topic")).toBeUndefined();
  engine.setNodeProps("topic", topic);
  const agree = () => {
    const { backlog } = run(engine, 3000).nodes.topic;
    const read = engine.partitionLag("topic")!;
    expect(read.waiting + read.others).toBe(backlog);
    return read;
  };
  expect(agree()).toMatchObject({ partitions: 6, partition: 1 });
  engine.setNodeProps("topic", { ...topic, partitions: 12 });
  expect(agree().partitions).toBe(12);
  engine.setNodeStatus("reader", "down");
  const stopped = agree();
  engine.setNodeStatus("reader", "up");
  engine.setNodeProps("reader", { ...slow, replicas: 12 });
  expect(agree().others).toBeLessThan(stopped.others);
  engine.setNodeProps("topic", { partitions: 6, hotKeyShare: undefined });
  expect(engine.partitionLag("topic")).toBeUndefined();
});

it("finds the partition one message waits in, in whichever group still has it", () => {
  const engine = start(world(topic, [{ id: "a", props: slow, edge: { group: "a" } }], 60));
  run(engine, 10_000);
  engine.tracer.request({ next: "message", node: "topic" });
  run(engine, 1000);
  const copies = new Set(engine.tracer.current()!.steps.map((s) => s.id));
  const found = [...copies].flatMap((id) => engine.partitionLag("topic", id) ?? []);
  expect(found).toHaveLength(1);
  expect(found[0].waiting).toBeGreaterThan(0);
  expect(found[0].waiting + found[0].others).toBe(engine.snapshot().nodes.topic.backlog);
  expect(engine.partitionLag("topic", -1)).toBeUndefined();
});
