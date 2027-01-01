import { afterEach, expect, it } from "vitest";
import { world, type Props, type Reader } from "../test/hotKeyWorld";
import { LiveController } from "./controller";
import { hotPartitionText } from "./hotPartition";

let controller: LiveController | undefined;
afterEach(() => controller?.dispose());
const slow: Props = { replicas: 3, latencyMs: 100, concurrency: 1 };

/** The sentence after ten seconds of 60 messages a second, and the lag Live shows beside it. */
function after(topic: Props, readers: Reader[], { scale = 1, stencil = "kafka.topic" } = {}) {
  controller?.dispose();
  const d = world(topic, readers, 60, { stencil });
  d.simulations = [
    {
      id: "s",
      title: "s",
      seed: 1,
      scale,
      durationMs: 20_000,
      traffic: [{ id: "t", node: "source", shape: { kind: "constant", ratePerSec: 60, durationMs: 20_000 } }],
    },
  ];
  controller = new LiveController(d);
  controller.selectSimulation(d.simulations[0]);
  controller.seek(10_000);
  const groups = new Map(readers.map(({ id = "reader", edge }) => [edge?.group ?? "g", id]));
  return {
    text: hotPartitionText(controller, d, "topic", groups),
    parts: controller.partitionLag("topic"),
    backlog: controller.getState().snapshot.nodes.topic.backlog,
  };
}

it("says how many wait in the busiest partition and in the others, which is the lag beside it", () => {
  for (const scale of [1, 7]) {
    const { text, parts, backlog } = after({ partitions: 6, hotKeyShare: 0.4 }, [{ props: slow }], { scale });
    expect(parts!.waiting).toBeGreaterThan(50);
    expect(parts!.waiting + parts!.others).toBe(backlog);
    expect(text).toBe(`Partition 1: ${parts!.waiting} waiting. The other 5: ${parts!.others}.`);
  }
});

it("is of the same moment as the lag beside it, also while the engine is ahead of what is shown", () => {
  after({ partitions: 6, hotKeyShare: 0.4 }, [{ props: slow }]);
  const live = controller!;
  const agree = () => {
    const { waiting, others } = live.partitionLag("topic")!;
    const { backlog } = live.getState().snapshot.nodes.topic;
    expect(waiting + others).toBe(backlog);
    return backlog;
  };
  const seen = new Set<number>();
  live.setPlaying(true);
  for (let i = 0; i < 100; i++) {
    live.advance(16);
    if (i % 6 === 0) live.publish();
    seen.add(agree());
  }
  expect(seen.size).toBeGreaterThan(5);
});

it("with several groups, names the one that waits most", () => {
  const { text, parts } = after({ partitions: 2, hotKeyShare: 0.4 }, [
    { id: "Billing", props: { ...slow, latencyMs: 10 }, edge: { group: "a" } },
    { id: "Packing", props: slow, edge: { group: "b" } },
  ]);
  expect(text).toBe(`Packing · Partition 1: ${parts!.waiting} waiting. The other one: ${parts!.others}.`);
});

it("has shards on Kinesis, and nothing without a key or a reader", () => {
  const hot = { partitions: 6, hotKeyShare: 0.4 };
  expect(after(hot, [{ props: slow }], { stencil: "aws.kinesis" }).text).toMatch(/^Shard 1: /);
  expect(after({ partitions: 6 }, [{ props: slow }]).text).toBeUndefined();
  expect(after(hot, []).text).toBeUndefined();
  expect(after(hot, [{ props: slow }], { stencil: "aws.sns" }).text).toBeUndefined();
});
