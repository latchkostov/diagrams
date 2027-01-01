import { formatRate } from "../context";
import { hotTopics } from "../hotTopics";
import { ownLoad } from "./ownLoad";
import type { CheckRule } from "../types";

// A topic that would keep up if its messages were spread evenly over its partitions, and doesn't, because all messages
// of one key go to one of them. For that topic it replaces "can't keep up". It says what the sums know and has no fix:
// how far the key can be spread, or the reader made faster, isn't in the diagram.

export const hotPartition: CheckRule = {
  id: "hot-partition",
  name: "Hot key",
  about:
    "A topic that gets more than it can handle at the diagram's own rates, and wouldn't if its messages were spread evenly over its partitions: " +
    "all messages of one key go to one partition. Uses Show capacity's analysis, with autoscaled readers at their maximum.",
  detect: (ctx) =>
    hotTopics(ctx).map(({ topic, even, scales, heldBack }) => {
      const name = ctx.name(topic.id);
      const load = ownLoad(ctx, topic);
      const read = topic.hotRead;
      const message = [
        `${load.text}: its backlog only grows.`,
        heldBack && "That holds if everything before it keeps up.",
        `With its messages spread evenly over its partitions, it would handle ${formatRate(even)}.`,
        read &&
          `From the busiest partition of ${name} its reader gets ${formatRate(read.gets)}. A free reader can take ${formatRate(read.takes)}.`,
        scales && "These numbers are with the most replicas that autoscaling allows.",
        read?.keyFull
          ? "More partitions or replicas won't be enough: spread the key, or make the reader faster."
          : "Spreading the key, a faster reader, or more partitions with readers for them can help. Often it takes more than one: try it in the simulation.",
      ];
      return {
        id: `hot-partition:${topic.id}`,
        rule: "hot-partition",
        severity: "warning",
        target: topic.id,
        elements: [topic.id],
        title: `${name} can't keep up with its hot key`,
        message: message.filter(Boolean).join(" "),
        rationale:
          "All messages of one key go to the same partition, and one reader of a consumer group reads a partition. Other readers can't take over its messages.",
        words: {
          kind: "hot-partition",
          name,
          ...load.words,
          even,
          ...(read ? { read: { gets: read.gets, takes: read.takes, keyFull: read.keyFull } } : {}),
          scales,
          heldBack,
        },
      };
    }),
};
