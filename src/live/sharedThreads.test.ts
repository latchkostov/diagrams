import { describe, expect, it } from "vitest";
import { hpaLesson, resourceLesson } from "../model/autoscalingLessons";
import { analyzeCapacity } from "../sim/capacity";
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
    expect(detail).toContain("Give each group its own service.");
    expect(fix).toBeNull();
    expect(notes(45, 0.2)).toContain("messages may pile up before it's full");
    expect(check(45, 0.2)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "shared-threads" }] });
  });
  it("is over capacity when it surely is, still without a number", () => {
    const { headline, detail, fix } = view(72, 0.2);
    expect(headline).toMatch(/over capacity$/);
    expect(detail).toContain("Consumer groups share its threads");
    expect(fix).toBeNull();
  });
  /** Two groups on one service of a Kafka topic. */
  const two = (partitions: number, hotKeyShare: number, rate: number, props: Props) => {
    const d = world({ partitions, hotKeyShare }, [{ props: { latencyMs: 100, concurrency: 1, ...props } }], rate);
    d.edges.push({ ...structuredClone(d.edges[1]), id: "again", props: { group: "h" } });
    return d;
  };
  const show = (d: ReturnType<typeof two>) => capacityView(d, freePlaySimulation(d, emptyInputs()));
  it("says to spread the key when the hot partition alone is too much for a reader", () => {
    const d = two(6, 0.4, 25, { replicas: 6 });
    const { detail, fix } = show(d);
    expect(detail).toContain("Spread the key, or make the reader faster.");
    expect(detail).not.toMatch(/replicas|own service/);
    expect(fix).toBeNull();
    expect(analyzeCapacity(d).suggestion).toContain("Spread the key, or make the reader faster.");
    // A service for each group, with plenty of replicas, wouldn't do.
    const split = two(6, 0.4, 25, { replicas: 24 });
    split.nodes.push({ ...structuredClone(split.nodes[2]), id: "own" });
    split.edges.at(-1)!.to = "own";
    expect(lag(split, 120)).toBeGreaterThan(200);
    // Either of what it says does, as far as the key goes.
    d.nodes[1].props!.hotKeyShare = 0.1;
    expect(show(d).detail).not.toContain("Spread the key");
  });
  it("asks for partitions when each has too much, as spreading a small key would do nothing", () => {
    const d = two(6, 0.05, 90, { replicas: 8 });
    expect(show(d).detail).toContain("Add partitions, with a reader for each, or make the reader faster.");
    expect(analyzeCapacity(d).suggestion).toContain("Add partitions, with a reader for each");
    // The key alone is too much here, and partitions wouldn't help.
    d.nodes[1].props!.hotKeyShare = 0.2;
    expect(show(d).detail).toContain("Spread the key");
  });
  it("says so of one group as well", () => {
    const d = two(6, 0.4, 25, { replicas: 6 });
    d.edges.pop();
    expect(show(d).detail).toContain("Spread the key, or make the reader faster.");
    d.nodes[0].props!.ratePerSec = 19;
    expect(show(d).detail).not.toContain("Spread the key");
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
