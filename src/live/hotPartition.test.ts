import { afterEach, expect, it, vi } from "vitest";
import { world, type Props, type Reader } from "../test/hotKeyWorld";
import type { SimEngine } from "../sim/types";
import { LiveController } from "./controller";
import { hotPartitionText } from "./hotPartition";

let controller: LiveController | undefined;
afterEach(() => controller?.dispose());
/** The engine's own counting, which goes over every waiting message. */
const counted = (live: LiveController) => vi.spyOn((live as unknown as { engine: SimEngine }).engine, "partitionLag");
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

it("counts only while something asks, and always of the same moment as the lag beside it", () => {
  const d = world({ partitions: 6, hotKeyShare: 0.4 }, [{ props: slow }], 60);
  const live = (controller = new LiveController(d));
  const count = counted(live);
  const play = (publishes: number, card?: () => void) => {
    const before = count.mock.calls.length;
    for (let i = 0; i < publishes; i++) {
      // The card draws again when it's told, and now and then between two publishes.
      for (let frame = 0; frame < 6; frame++) live.advance(16);
      card?.();
      live.publish();
      card?.();
    }
    return count.mock.calls.length - before;
  };
  const seen = new Set<number>();
  const card = () => {
    const parts = live.partitionLag("topic")!;
    const { backlog } = live.getState().snapshot.nodes.topic;
    expect(parts.waiting + parts.others).toBe(backlog);
    seen.add(backlog);
  };
  live.setTraffic(true);
  live.setPlaying(true);
  expect(play(50)).toBe(0);

  // Opened while the engine is ahead of what is shown: nothing, rather than another moment's numbers.
  live.advance(16);
  expect(live.partitionLag("topic")).toBeUndefined();
  expect(count).not.toHaveBeenCalled();
  live.publish();
  card();
  expect(play(50, card)).toBe(50);
  expect(seen.size).toBeGreaterThan(5);

  // Closed: what was asked before the last publish is counted once more, and then no longer.
  expect(play(50)).toBe(1);

  // Opened while nothing moves: counted at once, and only once.
  live.setPlaying(false);
  count.mockClear();
  card();
  card();
  expect(count).toHaveBeenCalledTimes(1);
});

it("asks of a topic without a key cost one look at each publish", () => {
  const d = world({ partitions: 6 }, [{ props: slow }], 60);
  const live = (controller = new LiveController(d));
  const count = counted(live);
  for (let i = 0; i < 5; i++) expect(live.partitionLag("topic")).toBeUndefined();
  expect(count).toHaveBeenCalledTimes(1);
});

it("with several groups, names the one that waits most", () => {
  const { text, parts } = after({ partitions: 2, hotKeyShare: 0.4 }, [
    { id: "Billing", props: { ...slow, latencyMs: 10 }, edge: { group: "a" } },
    { id: "Packing", props: slow, edge: { group: "b" } },
  ]);
  expect(text).toBe(`\u2068Packing\u2069 · Partition 1: ${parts!.waiting} waiting. The other one: ${parts!.others}.`);
});

it("has shards on Kinesis, and nothing without a key or a reader", () => {
  const hot = { partitions: 6, hotKeyShare: 0.4 };
  expect(after(hot, [{ props: slow }], { stencil: "aws.kinesis" }).text).toMatch(/^Shard 1: /);
  expect(after({ partitions: 6 }, [{ props: slow }]).text).toBeUndefined();
  expect(after(hot, []).text).toBeUndefined();
  expect(after(hot, [{ props: slow }], { stencil: "aws.sns" }).text).toBeUndefined();
});
