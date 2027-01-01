import { describe, expect, it } from "vitest";
import { trafficOf } from "../cost/traffic";
import { hpaLesson, kedaLesson, resourceLesson } from "../model/autoscalingLessons";
import { emptyInputs, freePlaySimulation } from "../live/capacityModel";
import { capacityView } from "../live/capacityView";
import type { DiagramFile } from "../model/types";
import { fuzzSeeds } from "../test/fuzzSeeds";
import { run, start, world, type Props, type Reader } from "../test/hotKeyWorld";
import { analyzeCapacity } from "./capacity";
import { partitionShare } from "./hotKeys";
import { mulberry32 } from "./rng";

/** More messages a second that wait, in the 40 seconds after the first `warm`. */
function growth(d: DiagramFile, warm = 20_000) {
  const engine = start(d);
  const before = run(engine, warm).nodes.topic.backlog;
  return (run(engine, 40_000).nodes.topic.backlog - before) / 40;
}
const seeds = (count: number) =>
  fuzzSeeds(Number(process.env.HOT_KEYS_COUNT ?? count), process.env.HOT_KEYS_SEED, process.env.HOT_KEYS_SHARD);

/** How full the fullest is: a service may be, with all its groups, before one of the topic's readers is. */
const busiest = (d: DiagramFile) =>
  // A queue that nobody reads is no service.
  Math.max(...Object.values(analyzeCapacity(d).nodes).map((n) => (n.offered && n.capacity ? n.utilization : 0)));

/** A random topic with one group, or two that a service reads it for; `at` gives it that many messages a second, always the same mix of two types. */
function system(seed: number) {
  const random = mulberry32(seed * 104_729);
  const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
  const topic: Props = { partitions: pick([1, 2, 3, 6, 7, 12, 30]), hotKeyShare: pick([0.05, 0.2, 0.4, 0.7, 1]) };
  const readers: Reader[] = [];
  const again: number[] = [];
  const members = Math.min(topic.partitions!, pick([1, 1, 2, 3]));
  for (let m = 0; m < members; m++) {
    const stencil = pick([
      "service.dotnet",
      "service.dotnet",
      "service.dotnet",
      "service.dotnet",
      "aws.lambda",
      "aws.sqs",
    ]);
    readers.push({
      id: `r${m}`,
      stencil,
      props:
        stencil === "aws.sqs"
          ? {}
          : {
              latencyMs: pick([50, 100, 200]),
              ...(stencil === "aws.lambda" ? {} : { concurrency: pick([1, 2, 4]), replicas: pick([1, 2, 3, 8]) }),
            },
      // The last member takes everything, so that nothing is left without a reader.
      edge: { travelMs: pick([50, 200]), filter: m < members - 1 ? pick([undefined, ["A"], ["B"], []]) : undefined },
    });
    if (random() < 0.2) again.push(m);
  }
  const others = pick([0, 0, 0.3]);
  // The first service also reads the topic for another group, and processor time may be what it's short of.
  const second =
    readers[0].stencil === "service.dotnet" && !readers.some((r) => r.stencil === "aws.sqs") && random() < 0.5;
  const filter = pick([undefined, undefined, ["A"], ["B"]]);
  if (second && random() < 0.5) readers[0].edge!.filter = filter?.[0] === "A" ? ["B"] : readers[0].edge!.filter;
  if (second && random() < 0.6)
    Object.assign(readers[0].props!, {
      resources: {
        ...resourceLesson(),
        cpuMsPerMessage: pick([20, 40]),
        cpuLimitMilli: 1000,
        startup: { delayMs: 0, jitterFraction: 0 },
      },
    });
  const at = (rate: number) => {
    const d = world(topic, readers, rate * (1 - others));
    d.nodes[0].props!.messageType = "A";
    d.nodes.push({ ...structuredClone(d.nodes[0]), id: "other" });
    d.nodes.at(-1)!.props = { ratePerSec: rate * others, messageType: "B" };
    d.edges.push({ id: "in-2", from: "other", to: "topic" });
    for (const m of again) d.edges.push({ ...structuredClone(d.edges[1 + m]), id: `again-${m}` });
    if (second)
      d.edges.push({
        ...structuredClone(d.edges[1]),
        id: "second",
        props: { ...d.edges[1].props, group: "h", filter },
      });
    return d;
  };
  // Two groups that both get something share its threads. What the sums give is a limit then, not a promise.
  const gets = (types?: string[]) => !types || types.includes("A") || (types.includes("B") && others > 0);
  const shares = second && gets(filter) && gets(readers[0].edge!.filter);
  return { at, pick, shares };
}

describe("what the sums say about a hot key, played", () => {
  it.each(seeds(40))("system %i: messages pile up from the rate Show capacity gives, and not before", (seed) => {
    const { at, shares } = system(seed);
    const below = shares ? 0.79 : 0.9;
    const limit = 10 / busiest(at(10));
    if (limit === Infinity) {
      expect(growth(at(300))).toBeLessThan(1);
      return;
    }
    expect(limit).toBeGreaterThan(0);
    expect([...full(at(limit * below))]).toEqual([]);
    // From there on both say that it may not keep up, and never without a second group.
    expect(mayLag(at(limit * below))).toEqual([false, false]);
    const near = at(limit * 0.95);
    const [shown, billed] = mayLag(near);
    expect(billed).toBe(shown);
    if (!shares) expect(shown).toBe(false);
    else if (growth(near) > limit * 0.03) expect(shown).toBe(true);
    expect(full(at(limit * 1.15)).size).toBeGreaterThan(0);
    expect(growth(at(limit * below)), `below ${limit}`).toBeLessThan(limit * 0.01);
    // One small service may be the only one that falls behind, with a small part of the messages.
    expect(growth(at(limit * 1.15)), `above ${limit}`).toBeGreaterThan(limit * 0.003);
  });

  const full = (d: DiagramFile) => trafficOf(d, { id: "", title: "", traffic: [] }).full;
  /** What Show capacity and Monthly use say. */
  const mayLag = (d: DiagramFile) => [
    Object.values(analyzeCapacity(d).nodes).some((n) => n.mayLag),
    trafficOf(d, { id: "", title: "", traffic: [] }).unsure.sharedThreads.size > 0,
  ];

  const show = (d: DiagramFile) => capacityView(d, freePlaySimulation(d, emptyInputs()));
  const CLAIM = "More partitions or replicas won't be enough";
  it.each(seeds(40))("system %i: what the screen says of a hot key is so", (seed) => {
    const { at, pick, shares } = system(seed);
    const limit = 10 / busiest(at(10));
    if (limit === Infinity) return;
    const d = at(limit * pick([0.9, 1.05, 1.2, 1.6, 3]));
    const { detail, fix, top } = show(d);
    const claims = detail.includes(CLAIM);
    expect(claims).toBe(!!top!.hotRead?.keyFull);
    // Either it's sure that counts aren't enough, or it's sure of nothing.
    if (detail.includes("can help")) expect(claims).toBe(false);
    if (top!.mayLag) expect(shares).toBe(true);
    if (claims || detail.includes("can help")) expect(fix).toBeNull();
    const size = (d: DiagramFile, partitions: number, replicas: number) => {
      const next = structuredClone(d);
      next.nodes[1].props!.partitions = partitions;
      for (const { props } of next.nodes) if (props?.replicas) props.replicas = replicas;
      return next;
    };
    const partitions = Number(d.nodes[1].props!.partitions);
    if (claims)
      for (const count of [partitions, 200]) {
        const many = size(d, count, 200);
        // The key's own messages, without the others in its partition.
        const { gets, takes } = top!.hotRead!;
        const share = Number(d.nodes[1].props!.hotKeyShare);
        const key = (gets * share) / partitionShare(0, share, partitions);
        expect(growth(many), detail).toBeGreaterThan((key - takes) * 0.9 - 0.1);
      }
    // What it says of the reader, where each partition has a reader that does nothing else.
    const alone = size(d, partitions, partitions);
    alone.edges = alone.edges.filter((edge) => edge.id !== "second");
    const read = show(alone).nodes.topic.hotRead;
    if (!read) return;
    const { gets, takes } = read;
    const share = Number(d.nodes[1].props!.hotKeyShare);
    const other = (gets * (1 - share)) / partitions / partitionShare(0, share, partitions);
    const expected = Math.max(0, gets - takes) + (partitions - 1) * Math.max(0, other - takes);
    expect(Math.abs(growth(alone) - expected), `${gets} of ${takes}`).toBeLessThan(0.5 + (gets + expected) * 0.05);
  });

  it.each(seeds(24))(
    "system %i: two groups on an autoscaled service, where playback falls behind they say so",
    (seed) => {
      const random = mulberry32(seed * 32_452_843);
      const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
      const autoscaling = hpaLesson();
      const initialReplicas = pick([2, 3, 5, 8]);
      Object.assign(autoscaling.controller, {
        minReplicas: pick([1, initialReplicas]),
        initialReplicas,
        maxReplicas: pick([8, 12, 30]),
      });
      autoscaling.controller.settings.syncMs = 1000;
      autoscaling.controller.settings.down.stabilizationMs = 0;
      const resources = {
        ...resourceLesson(),
        cpuMsPerMessage: pick([0, 10, 60]),
        startup: { delayMs: 0, jitterFraction: 0 },
      };
      const d = world(
        { partitions: pick([3, 6, 12]), hotKeyShare: pick([0.2, 0.35, 0.7]) },
        [{ props: { latencyMs: 100, concurrency: pick([1, 1, 2]), resources, autoscaling } as never }],
        10,
      );
      d.edges.push({ ...structuredClone(d.edges[1]), id: "second", props: { group: "h" } });
      const limit = 10 / busiest(d);
      for (const part of [0.6, 0.8, 0.95]) {
        d.nodes[0].props!.ratePerSec = limit * part;
        if (growth(d, 60_000) > limit * 0.03) expect(mayLag(d), `${part} of ${limit}`).toEqual([true, true]);
      }
    },
  );

  it.each(seeds(12))(
    "system %i: with KEDA from zero, Monthly use says so from the rate at which its largest fleet falls behind",
    (seed) => {
      const random = mulberry32(seed * 7919);
      const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
      const keda = kedaLesson("kafka", { node: "topic", group: "g" });
      Object.assign(keda.controller, {
        pollingMs: 1000,
        minReplicas: 0,
        initialReplicas: 0,
        maxReplicas: pick([1, 3, 6]),
      });
      keda.controller.settings.syncMs = 1000;
      const at = (rate: number) =>
        world(
          { partitions: 6, hotKeyShare: pick([0.2, 0.4, 1]) },
          [
            {
              props: {
                latencyMs: 100,
                concurrency: 2,
                resources: { ...resourceLesson(), cpuMsPerMessage: 0, startup: { delayMs: 500, jitterFraction: 0 } },
                autoscaling: keda,
              } as never,
            },
          ],
          rate,
        );
      const d = at(10);
      const most = analyzeCapacity(d).nodes.topic.hotKey!.readers.reader;
      for (const part of [0.85, 1.2]) {
        d.nodes[0].props!.ratePerSec = most * part;
        expect(trafficOf(d, { id: "", title: "", traffic: [] }).full.has("reader")).toBe(part > 1);
        const more = growth(d, 90_000);
        if (part > 1) expect(more).toBeGreaterThan(most * 0.05);
        else expect(more).toBeLessThan(most * 0.02);
      }
    },
  );

  it.each(seeds(40))("system %i: several groups, and the numbers are of the one that falls behind", (seed) => {
    const random = mulberry32(seed * 49_979_687);
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    const groups = Array.from({ length: pick([2, 3]) }, (_, g) =>
      Array.from({ length: pick([1, 1, 2]) }, (_, m): Reader => ({
        id: `g${g}-${m}`,
        props: { latencyMs: pick([20, 50, 100, 200]), concurrency: pick([1, 2]), replicas: pick([1, 3, 6]) },
        edge: { group: `g${g}` },
      })),
    );
    const topic: Props = { partitions: pick([3, 6, 12]), hotKeyShare: pick([0.2, 0.4, 0.7, 1]) };
    const limits = groups.map((group) => analyzeCapacity(world(topic, group, 10)).nodes.topic.capacity);
    const [least, next] = [...limits].sort((a, b) => a - b);
    // Two that are about as slow fall behind together.
    if (next < least * 1.3) return;
    const rate = least * 1.15;
    const behind = groups.filter((group) => growth(world(topic, group, rate)) > rate * 0.004);
    expect(behind).toEqual([groups[limits.indexOf(least)]]);
    const shown = show(world(topic, groups.flat(), rate)).nodes;
    expect(shown.topic.hotRead).toEqual(show(world(topic, behind[0], rate)).nodes.topic.hotRead);
    expect(!shown.topic.hotRead).toBe(behind[0].length > 1);
    for (const { id } of groups.flat())
      if (!behind[0].some((reader) => reader.id === id)) expect(shown[id!].hotRead).toBeUndefined();
  });

  it.each(seeds(40))("system %i: one service's processors, with several topics, groups and callers", (seed) => {
    const random = mulberry32(seed * 15_485_863);
    const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    const props = {
      latencyMs: pick([50, 100]),
      concurrency: pick([4, 8]),
      replicas: pick([1, 2, 3, 6]),
      resources: {
        ...resourceLesson(),
        cpuMsPerMessage: pick([20, 40]),
        cpuLimitMilli: 1000,
        startup: { delayMs: 0, jitterFraction: 0 },
      },
    } as Props;
    const d = world({ partitions: pick([3, 6, 12]), hotKeyShare: pick([0.2, 0.4, 1]) }, [{ props }], 10);
    const reads = d.edges[1];
    const topics = ["topic"];
    for (let i = 0; i < pick([1, 1, 2]); i++) {
      // Another group of a topic there is, or another topic.
      let from = pick(topics);
      if (random() < 0.6) {
        from = `topic-${i}`;
        topics.push(from);
        d.nodes.push(
          {
            ...structuredClone(d.nodes[1]),
            id: from,
            props: { partitions: pick([3, 6, 12]), hotKeyShare: pick([0, 0.4, 0.7]) },
          },
          { ...structuredClone(d.nodes[0]), id: `source-${i}`, props: { ratePerSec: pick([3, 10, 20]) } },
        );
        d.edges.push({ id: `in-${i}`, from: `source-${i}`, to: from });
      }
      d.edges.push({ ...structuredClone(reads), id: `reads-${i}`, from, props: { group: `g${i}` } });
    }
    if (random() < 0.3) {
      d.nodes.push({ ...structuredClone(d.nodes[0]), id: "web", props: { ratePerSec: 10 } });
      d.edges.push({ id: "call", from: "web", to: "reader" });
    }
    const at = (times: number) => {
      const next = structuredClone(d);
      for (const { props } of next.nodes) if (props?.ratePerSec) props.ratePerSec = Number(props.ratePerSec) * times;
      return next;
    };
    const most = 1 / busiest(d);
    const more = (d: DiagramFile) => {
      const engine = start(d);
      const waits = (ms: number) => Object.values(run(engine, ms).nodes).reduce((sum, { backlog }) => sum + backlog, 0);
      const before = waits(20_000);
      return (waits(40_000) - before) / 40;
    };
    const full = (d: DiagramFile) => trafficOf(d, { id: "", title: "", traffic: [] }).full.has("reader");
    expect(full(at(most * 0.9))).toBe(false);
    expect(more(at(most * 0.9)), `below ${most}`).toBeLessThan(0.4);
    expect(full(at(most * 1.2))).toBe(true);
    expect(more(at(most * 1.2)), `above ${most}`).toBeGreaterThan(0.4);
  });
});
