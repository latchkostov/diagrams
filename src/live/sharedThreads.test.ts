import { describe, expect, it } from "vitest";
import { hpaLesson, resourceLesson } from "../model/autoscalingLessons";
import { trafficOf } from "../cost/traffic";
import { costReport } from "../cost/usage";
import { noteText } from "../cost/format";
import { freePlaySimulation, emptyInputs } from "./capacityModel";
import { lag, world, type Props } from "../test/hotKeyWorld";
import { capacityView } from "./capacityView";
import { trafficHeadroom } from "./trafficHeadroom";

// Two consumer groups of a topic with a hot key, on one service's threads: no use is exact, and no count is sure.

const at = (rate: number, hotKeyShare?: number) => {
  const d = world(
    { partitions: 12, ...(hotKeyShare && { hotKeyShare }) },
    [{ props: { replicas: 5, latencyMs: 50, concurrency: 1 } }],
    rate,
    { stencil: "aws.kinesis" },
  );
  d.edges.push({ ...structuredClone(d.edges[1]), id: "again", props: { group: "h" } });
  return d;
};
const view = (rate: number, share?: number) => {
  const d = at(rate, share);
  return capacityView(d, freePlaySimulation(d, emptyInputs()));
};
const check = (rate: number, share?: number) => {
  const d = at(rate, share);
  return [...trafficHeadroom(d, freePlaySimulation(d, emptyInputs()))].at(-1)!;
};
const notes = (rate: number, share?: number) => {
  const row = costReport(at(rate, share)).rows.find((r) => r.id === "topic")!;
  return row.notes.map((note) => noteText(note, row.rule)).join(" ");
};

describe("a service whose threads a hot key shares with another group", () => {
  it("may not keep up when it's nearly full, and gets no number", () => {
    const { headline, detail, fix, nodes } = view(45, 0.2);
    expect(headline).toBe("reader may not keep up");
    expect(nodes.reader.text).toMatch(/^~90% · .* of ~/);
    expect(detail).toContain("a service for each group can help.");
    expect(fix).toBeNull();
    expect(notes(45, 0.2)).toContain("messages may pile up before it's full");
    expect(check(45, 0.2)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "shared-threads" }] });
  });
  it("is over capacity when it surely is, still without a number", () => {
    const { headline, detail, fix } = view(72, 0.2);
    expect(headline).toMatch(/over capacity$/);
    expect(detail).toContain("Consumer groups share the service's threads");
    expect(fix).toBeNull();
  });
  /** Two groups on one service of a Kafka topic. */
  const two = (partitions: number, hotKeyShare: number, rate: number, props: Props) => {
    const d = world({ partitions, hotKeyShare }, [{ props: { latencyMs: 100, concurrency: 1, ...props } }], rate);
    d.edges.push({ ...structuredClone(d.edges[1]), id: "again", props: { group: "h" } });
    return d;
  };
  const show = (d: ReturnType<typeof two>) => capacityView(d, freePlaySimulation(d, emptyInputs()));
  const CLAIM = "More partitions or replicas won't be enough: spread the key, or make the reader faster.";
  it("says that no count is enough when the key alone fills a reader, and it isn't", () => {
    const d = two(6, 0.4, 26, { replicas: 6 });
    const { detail, fix } = show(d);
    expect(detail).toContain("its reader gets 13/s. A free reader can take 10/s.");
    expect(detail).toContain(CLAIM);
    expect(fix).toBeNull();
    d.edges.pop();
    d.nodes[0].props!.ratePerSec = 30;
    expect(show(d).detail).toContain(CLAIM);
    for (const count of [6, 24, 200]) {
      d.nodes[1].props!.partitions = d.nodes[2].props!.replicas = count;
      expect(lag(d, 120)).toBeGreaterThan(200);
    }
  });
  it("says so of four partitions of which only one has too much, and of no less than a full key", () => {
    const at = (rate: number) => {
      const d = two(4, 0.2, rate, { replicas: 4 });
      d.edges.pop();
      return show(d).detail;
    };
    expect(at(51)).toContain(CLAIM);
    expect(at(50)).toContain("can help. Often it takes more than one");
    expect(at(42)).toContain("its reader gets 17/s. A free reader can take 10/s.");
    expect(at(42)).toContain("can help. Often it takes more than one");
    expect(at(42)).not.toMatch(/each partition|won't be enough/i);
  });
  it("isn't sure of a key that is exactly what a reader can take", () => {
    const d = two(6, 1, 10, { replicas: 1 });
    expect(show(d).detail).toContain("can help. Often it takes more than one");
    expect(show(d).detail).not.toContain(CLAIM);
    expect(lag(d, 120)).toBeGreaterThan(200);
    d.nodes[2].props!.replicas = 2;
    expect(lag(d, 120)).toBeLessThan(5);
  });
  it("gives no numbers of a group that isn't the one behind", () => {
    const slow: Props = { replicas: 3, latencyMs: 100, concurrency: 1 };
    const d = world(
      { partitions: 6, hotKeyShare: 0.4 },
      [
        { id: "a", props: slow },
        { id: "b", props: slow },
        { id: "fast", props: { replicas: 6, latencyMs: 20, concurrency: 1 }, edge: { group: "h" } },
      ],
      30,
    );
    const { detail, nodes } = show(d);
    expect(detail).not.toMatch(/its reader gets|won't be enough/);
    expect(Object.values(nodes).some((n) => n.hotRead)).toBe(false);
    // With one service in it, that group's.
    d.nodes = d.nodes.filter((node) => node.id !== "b");
    d.edges = d.edges.filter((edge) => edge.to !== "b");
    d.nodes[2].props!.replicas = 6;
    expect(show(d).detail).toContain("its reader gets 15/s. A free reader can take 10/s.");
    expect(show(d).nodes.fast.hotRead).toBeUndefined();
  });
  it("prefers nothing where a topic and a queue share threads", () => {
    const d = world(
      { partitions: 6, hotKeyShare: 0.4 },
      [{ props: { latencyMs: 100, concurrency: 2, replicas: 4 } }],
      36,
    );
    d.nodes.push(
      { ...structuredClone(d.nodes[1]), id: "queue", stencil: "aws.sqs", label: "Jobs", props: {} },
      { ...structuredClone(d.nodes[0]), id: "jobs", props: { ratePerSec: 6 } },
    );
    d.edges.push({ id: "in-2", from: "jobs", to: "queue" }, { id: "to-2", from: "queue", to: "reader" });
    const { detail, fix } = show(d);
    expect(detail).toContain("its reader gets 18/s. A free reader can take 20/s.");
    expect(detail).toMatch(/more replicas, or a service for each group can help\. Often it takes more than one/);
    expect(fix).toBeNull();
    expect(lag(d, 300)).toBeGreaterThan(200);
    // Here replicas are what does it, and a service for each group isn't enough.
    d.nodes[2].props!.replicas = 6;
    expect(lag(d, 300)).toBeLessThan(40);
  });
  it("measures an autoscaled service at the fleet that may be running", () => {
    const autoscaling = hpaLesson();
    Object.assign(autoscaling.controller, { minReplicas: 5, initialReplicas: 5, maxReplicas: 12 });
    const d = two(12, 0.35, 1.95, {
      resources: { ...resourceLesson(), cpuMsPerMessage: 10 },
      autoscaling,
    } as Props);
    const checked = [...trafficHeadroom(d, freePlaySimulation(d, emptyInputs()))];
    expect(checked.at(-1)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "shared-threads" }] });
    d.nodes[0].props!.ratePerSec = 19.5;
    expect(show(d).headline).toBe("reader may not keep up");
    expect(trafficOf(d, { id: "", title: "", traffic: [] }).unsure.sharedThreads).toContain("reader");
    expect(lag(d, 600)).toBeGreaterThan(50);
    // One that starts with more may have shrunk by the time it matters.
    Object.assign(autoscaling.controller, { initialReplicas: 12 });
    expect(show(d).headline).toBe("reader may not keep up");
    // Unless it's known how many are ready.
    const { nodes } = capacityView(d, freePlaySimulation(d, emptyInputs()), undefined, { reader: 12 });
    expect(nodes.reader.sharesThreads).toBeLessThan(show(d).nodes.reader.sharesThreads!);
  });
  it("offers no count of partitions beside the warning", () => {
    const { headline, fix } = show(two(2, 0.4, 8.5, { replicas: 4 }));
    expect(headline).toBe("reader may not keep up");
    expect(fix).toBeNull();
  });
  it("is measured as ever with room to spare, and without a hot key", () => {
    expect(view(30, 0.2).headline).toBe("reader is busy");
    expect(view(30, 0.2).nodes.reader.text).toMatch(/^60% /);
    expect(notes(30, 0.2)).not.toContain("pile up");
    expect(view(45).headline).toBe("reader is near capacity");
    expect(view(45).fix).not.toBeNull();
    expect(notes(45)).not.toContain("pile up");
  });
});
