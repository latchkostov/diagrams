import { describe, expect, it } from "vitest";
import { trafficOf } from "../cost/traffic";
import { hpaLesson, kedaLesson, resourceLesson } from "../model/autoscalingLessons";
import { emptyInputs, freePlaySimulation } from "../live/capacityModel";
import { capacityView } from "../live/capacityView";
import type { DiagramFile } from "../model/types";
import { fuzzSeeds } from "../test/fuzzSeeds";
import { run, start, world, type Props, type Reader } from "../test/hotKeyWorld";
import { analyzeCapacity } from "./capacity";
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

  const SPLIT = "Give each group its own service.";
  const SPREAD = "Spread the key, or make the reader faster.";
  const WIDEN = "Add partitions, with a reader for each, or make the reader faster.";
  const show = (d: DiagramFile) => capacityView(d, freePlaySimulation(d, emptyInputs()));
  /** What Show capacity and the report tell people to do. */
  const remedy = (d: DiagramFile) => {
    const { detail, fix } = show(d);
    const found = [SPLIT, SPREAD, WIDEN].filter((words) => detail.includes(words));
    expect(found.length).toBeLessThan(2);
    // Never a count beside it.
    if (found.length) expect(fix).toBeNull();
    return found[0];
  };
  /** A service for each group. From there on the numbers are exact again. */
  const split = (d: DiagramFile) => {
    d.nodes.push({ ...structuredClone(d.nodes.find((node) => node.id === "r0")!), id: "own", label: "own" });
    d.edges.find((edge) => edge.id === "second")!.to = "own";
  };
  /** Does what the advice says: false when it has none that is a change of counts. */
  function follow(d: DiagramFile, advice: string): boolean {
    let changed = false;
    // For replicas that have no partition to read.
    const idle = /^Orders: Partitions → (\d+)$/.exec(advice);
    if (idle) {
      expect(Number(idle[1])).toBeGreaterThan(Number(d.nodes[1].props!.partitions));
      d.nodes[1].props!.partitions = Number(idle[1]);
      return true;
    }
    for (const [, name, key, from, to] of advice.matchAll(
      /(\w+)(?:: raise)? (replicas|partitions) from (\d+) to (\d+)/g,
    )) {
      const id = key === "partitions" ? "topic" : name;
      const props = d.nodes.find((node) => node.id === id)!.props!;
      expect(props[key]).toBe(Number(from));
      props[key] = Number(to);
      changed = true;
    }
    return changed;
  }
  it.each(seeds(40))("system %i: the advice clears what piles up, or nothing of the kind would", (seed) => {
    const { at, pick, shares } = system(seed);
    const limit = 10 / busiest(at(10));
    if (limit === Infinity) return;
    const d = at(limit * pick([1.05, 1.2, 1.6, 3]));
    const counts = () => d.nodes.flatMap(({ props }) => [props?.partitions ?? 0, props?.replicas ?? 0]).map(Number);
    // Each time for the service that is the slowest now.
    for (let i = 0; i < 16; i++) {
      const { suggestion } = analyzeCapacity(d);
      if (busiest(d) < 1 + 1e-9) {
        // Playback may fall behind here, and they say so.
        if (mayLag(d)[0]) {
          expect(shares).toBe(true);
          expect(mayLag(d)[1]).toBe(true);
          return;
        }
        // As little as 2% is to spare, where a line of uneven arrivals takes minutes to reach its length.
        expect(growth(d), "after the advice").toBeLessThan(limit * 0.03);
        return;
      }
      expect(growth(d), suggestion).toBeGreaterThan(0);
      const most = 10 * Math.max(10, ...counts());
      const says = remedy(d);
      if (analyzeCapacity(d).bottleneck!.mayLag) {
        expect(shares).toBe(true);
        expect(suggestion.replace("r0", "")).not.toMatch(/\d/);
        // The words that are on the screen, whatever this says by itself.
        expect(suggestion).toContain(says);
        if (says === SPLIT) {
          split(d);
          // And then replicas are enough, as no partition is too much for its reader. With others in
          // its group, the hot partition may go to a slower one next, and the advice goes on with that.
          const plenty = structuredClone(d);
          for (const node of plenty.nodes) if (node.props?.replicas) node.props.replicas = d.nodes[1].props!.partitions;
          if (!d.nodes.some((node) => node.id === "r1")) expect(growth(plenty), suggestion).toBeLessThan(limit * 0.03);
          continue;
        }
      }
      if ((says === SPREAD || says === WIDEN) && !suggestion.includes("raise ")) {
        // Nothing else is enough for the key's own partition: a service for each group, and a reader for each partition.
        const plenty = structuredClone(d);
        if (shares && !d.nodes.some((node) => node.id === "own")) split(plenty);
        for (const node of plenty.nodes) if (node.props?.replicas) node.props.replicas = d.nodes[1].props!.partitions;
        expect(growth(plenty), suggestion).toBeGreaterThan(0);
        // As it says, though some other limit may be next.
        const topic = d.nodes[1].props!;
        if (says === SPREAD) topic.hotKeyShare = Number(topic.hotKeyShare) / 2;
        else {
          topic.partitions = Number(topic.partitions) * 2;
          for (const { props } of d.nodes)
            if (props?.replicas) props.replicas = Math.max(Number(props.replicas), Number(topic.partitions));
        }
        continue;
      }
      if (follow(d, suggestion)) {
        expect(Math.max(...counts()), suggestion).toBeLessThanOrEqual(most);
        if (suggestion.includes("raise partitions")) {
          // The sums agree with the number, and not with one less.
          const spare = () => {
            const { hotKey, offered } = analyzeCapacity(d).nodes.topic;
            return Math.min(...Object.values(hotKey!.readers)) / offered;
          };
          const now = spare();
          const topic = d.nodes[1].props!;
          topic.partitions = Number(topic.partitions) - 1;
          // Below 1 another service is the slowest now, which the next advice is about.
          if (now >= 1) expect(spare(), suggestion).toBeLessThan(Math.min(1.02, now));
          topic.partitions = Number(topic.partitions) + 1;
        }
        continue;
      }
      // Ten times as many of everything is the most it looks at.
      d.nodes[1].props!.partitions = most;
      for (const node of d.nodes) if (node.props?.replicas) node.props.replicas = most;
      // Several services have to grow at once: the general advice, and then it does help.
      if (suggestion.endsWith("increase downstream consumer capacity."))
        expect(growth(d), suggestion).toBeLessThan(limit * 0.03);
      else {
        expect(suggestion).toContain("Spread the key");
        expect(growth(d), suggestion).toBeGreaterThan(0);
      }
      return;
    }
    expect.unreachable("the advice never ends");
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
