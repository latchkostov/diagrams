import { describe, expect, it, vi } from "vitest";
import bigShop from "../examples/one-big-shop.json";
import { kedaLesson, resourceLesson } from "../model/autoscalingLessons";
import type { DiagramFile, Simulation } from "../model/types";
import * as planning from "../sim/capacityPlanning";
import { lag, world, type Props, type Reader } from "../test/hotKeyWorld";
import { presentFinding } from "./presentation";
import { onlyRules, recheckRules, runChecks } from "./run";

const slow = { latencyMs: 100, concurrency: 1 };
const ids = (d: DiagramFile, rules?: Parameters<typeof runChecks>[1]) =>
  runChecks(d, rules)
    .findings.filter((f) => f.rule === "capacity" || f.rule === "hot-partition")
    .map((f) => f.id);
const found = (d: DiagramFile) => runChecks(d).findings.find((f) => f.rule === "hot-partition");
/** Show capacity's own numbers, for the diagram's rates. */
const panel = (d: DiagramFile) =>
  planning.analyzePlanningCapacity(d, { id: "s", title: "s", traffic: planning.sourceTraffic(d) } as Simulation).nodes;
const sixReaders = (rate: number, topic: Props = { hotKeyShare: 0.4 }) =>
  world({ partitions: 6, ...topic }, [{ props: { ...slow, replicas: 6 } }], rate);

vi.mock("../sim/capacityPlanning", { spy: true });

describe("a topic that only its hot key keeps from keeping up", () => {
  it("is found between what it can take with the key and what it could without, and nowhere else", () => {
    expect(ids(sixReaders(19))).toEqual([]);
    expect(ids(sixReaders(21))).toEqual(["hot-partition:topic"]);
    expect(ids(sixReaders(59))).toEqual(["hot-partition:topic"]);
    // Spread evenly it wouldn't keep up either: too few readers, whatever the key.
    expect(ids(sixReaders(61))).toEqual([expect.stringMatching(/^capacity:/)]);
    expect(ids(sixReaders(21, {}))).toEqual([]);
  });

  it("falls behind in playback with the key, and not without it", () => {
    for (const rate of [24, 50]) {
      expect(found(sixReaders(rate))).toBeDefined();
      expect(lag(sixReaders(rate), 60)).toBeGreaterThan(rate);
      expect(lag(sixReaders(rate, {}), 60)).toBeLessThan(rate);
    }
  });

  it("says Show capacity's numbers, and the hard sentence only where the key alone is too much", () => {
    const d = bigShop as unknown as DiagramFile;
    const { orders } = panel(d);
    expect(orders.hotRead).toMatchObject({ gets: expect.closeTo(12, 6), takes: expect.closeTo(10, 6), keyFull: false });
    expect(found(d)!.words).toMatchObject({
      offered: orders.offered,
      capacity: orders.capacity,
      even: expect.closeTo(orders.hotKey!.even, 6),
      read: { gets: orders.hotRead!.gets, takes: orders.hotRead!.takes, keyFull: false },
      scales: false,
    });
    expect(found(d)!.message).toBe(
      "At the diagram's own rates, it gets 24/s and handles 17/s (144%): its backlog only grows. " +
        "With its messages spread evenly over its partitions, it would handle 30/s. " +
        "From the busiest partition of Orders its reader gets 12/s. A free reader can take 10/s. " +
        "Spreading the key, a faster reader, or more partitions with readers for them can help. Often it takes more than one: try it in the simulation.",
    );
    expect(found(d)!.fix).toBeUndefined();
    const full = found(sixReaders(30))!;
    expect(panel(sixReaders(30)).topic.hotRead!.keyFull).toBe(true);
    expect(full.message).toContain(
      "More partitions or replicas won't be enough: spread the key, or make the reader faster.",
    );
    expect(full.message).not.toContain("can help");
    // And it's so: with ten times the partitions and readers the key's own reader still falls behind.
    const more = world({ partitions: 60, hotKeyShare: 0.4 }, [{ props: { ...slow, replicas: 60 } }], 30);
    expect(lag(more, 60)).toBeGreaterThan(60);
  });

  it("reads the same to people as to agents", () => {
    for (const d of [bigShop as unknown as DiagramFile, sixReaders(30), sixReaders(30, { hotKeyShare: 0.35 })]) {
      const f = found(d)!;
      const { title, message, rationale } = presentFinding(f);
      expect({ title, message, rationale }).toEqual({ title: f.title, message: f.message, rationale: f.rationale });
    }
  });

  it("leaves the topic to the capacity check when it's off, or not asked for", () => {
    const d = sixReaders(30);
    expect(ids(d, { rules: ["capacity"] })).toEqual(["capacity:topic"]);
    expect(ids({ ...d, checks: { off: ["hot-partition"] } })).toEqual(["capacity:topic"]);
    // Checking the capacity finding again gives what the whole check gave.
    const again = runChecks(d, { rules: recheckRules("capacity") });
    expect(onlyRules(again, ["capacity"]).findings).toEqual([]);
  });

  it("stays quiet when a person ignores the finding: can't keep up would be the same trouble", () => {
    const d = { ...sixReaders(30), checks: { ignore: [{ rule: "hot-partition", target: "topic" }] } };
    expect(ids(d)).toEqual([]);
    expect(runChecks(d).ignored.map((f) => f.id)).toEqual(["hot-partition:topic"]);
  });

  it("doesn't hide another component that can't keep up", () => {
    const d = sixReaders(30);
    d.nodes.push({ ...d.nodes[2], id: "mail", label: "Mail", props: { ...slow, replicas: 1 } });
    d.edges.push({ ...d.edges[1], id: "to-mail", from: "source", to: "mail", props: {} });
    expect(ids(d)).toEqual(["capacity:mail", "hot-partition:topic"]);
  });

  it("speaks for a service of the group that gets too much for the same reason", () => {
    const readers: Reader[] = ["a", "b"].map((id) => ({ id, props: { ...slow, replicas: 2 } }));
    const at = (topic: Props) => world({ partitions: 4, ...topic }, readers, 30);
    expect(panel(at({ hotKeyShare: 0.6 })).a.utilization).toBeGreaterThan(1);
    expect(ids(at({ hotKeyShare: 0.6 }))).toEqual(["hot-partition:topic"]);
    expect(found(at({ hotKeyShare: 0.6 }))!.message).not.toContain("From the busiest partition");
    expect(ids(at({}))).toEqual([]);
  });
});

describe("where the key isn't why, or nobody can tell", () => {
  it("says nothing about a key when the reader is down or paused", () => {
    for (const status of ["down", "paused"]) {
      const d = sixReaders(30);
      d.nodes[2].props = { ...d.nodes[2].props, status };
      expect(found(d)).toBeUndefined();
      expect(ids(d)).toHaveLength(1);
    }
  });

  it("leaves a service whose threads several groups share to the capacity check", () => {
    const d = sixReaders(30);
    d.nodes.push({ ...d.nodes[1], id: "other", label: "Other", props: { partitions: 6 } });
    d.edges.push(
      { ...d.edges[0], id: "in-2", to: "other" },
      { ...d.edges[1], id: "to-2", from: "other", props: { group: "h" } },
    );
    expect(panel(d).topic.mayLag).toBe("reader");
    expect(found(d)).toBeUndefined();
  });

  it("counts an autoscaled reader at its maximum, and says so", () => {
    const scaled = (maxReplicas: number, rate: number) => {
      const keda = kedaLesson("kafka", { node: "topic", group: "g" });
      Object.assign(keda.controller, { maxReplicas });
      const resources = { ...resourceLesson(), cpuMsPerMessage: 0 };
      const props = { ...slow, replicas: 1, resources, autoscaling: keda };
      return world({ partitions: 6, hotKeyShare: 0.4 }, [{ props: props as never }], rate);
    };
    // One replica takes 10/s. Six take 20/s with the key and 60/s without it.
    expect(panel(scaled(6, 18)).topic.utilization).toBeGreaterThan(1);
    expect(found(scaled(6, 18))).toBeUndefined();
    const { words, message } = found(scaled(6, 30))!;
    expect(words).toMatchObject({ capacity: expect.closeTo(20, 6), even: expect.closeTo(60, 6), scales: true });
    expect(message).toContain("These numbers are with the most replicas that autoscaling allows.");
    // Two at most: they'd fall behind without the key too.
    expect(found(scaled(2, 30))).toBeUndefined();
  });

  it("tells two topics apart: one that its own key fills, and one that gets too much because of it", () => {
    const d = sixReaders(30);
    d.nodes.push({ ...d.nodes[1], id: "next", label: "Next", props: { partitions: 2, hotKeyShare: 0.01 } });
    d.nodes.push({ ...d.nodes[2], id: "last", label: "Last", props: { ...slow, replicas: 2 } });
    d.edges.push({ ...d.edges[1], id: "on", from: "reader", to: "next", props: {} });
    d.edges.push({ ...d.edges[1], id: "to-last", from: "next", to: "last" });
    // 30/s is too much for the last two readers with or without that topic's own 1% key.
    expect(ids(d)).toEqual([expect.stringMatching(/^capacity:(next|last)$/), "hot-partition:topic"]);
  });

  /** Hot topics, each with a service of its own that passes its messages on to the next topic. */
  const row = (shares: number[]) => {
    const d = world({ partitions: 6, hotKeyShare: shares[0] }, [{ props: { ...slow, replicas: 6 } }], 30);
    const [, topic, reader] = d.nodes;
    const [input, output] = d.edges;
    d.nodes = [d.nodes[0]];
    d.edges = [];
    shares.forEach((hotKeyShare, i) => {
      d.nodes.push({ ...topic, id: `t${i}`, label: `T${i}`, props: { partitions: 6, hotKeyShare } });
      d.edges.push({ ...input, id: `in${i}`, from: i ? `r${i - 1}` : "source", to: `t${i}` });
      d.nodes.push({ ...reader, id: `r${i}`, label: `R${i}` });
      d.edges.push({ ...output, id: `out${i}`, from: `t${i}`, to: `r${i}` });
    });
    return d;
  };

  it("doesn't promise that a topic falls behind when the one before it holds its messages back", () => {
    const messages = runChecks(row([0.7, 0.4])).findings.filter((f) => f.rule === "hot-partition");
    expect(messages.map((f) => [f.target, f.message.includes("That holds if everything before it keeps up.")])).toEqual(
      [
        ["t0", false],
        ["t1", true],
      ],
    );
    const shown = presentFinding(messages[1]);
    expect(shown.message).toBe(messages[1].message);
  });

  it("finds all of many, with one more analysis for them together", () => {
    const d = row(Array<number>(25).fill(0.4));
    const spy = vi.spyOn(planning, "analyzePlanningCapacity");
    const all = ids(d);
    expect(all).toHaveLength(25);
    expect(all.every((id) => id.startsWith("hot-partition:"))).toBe(true);
    const hot = spy.mock.calls.filter(([, sim]) => JSON.stringify(sim.setup ?? {}).includes('"hotKeyShare":0'));
    expect(hot).toHaveLength(1);
    spy.mockRestore();
  });
});
