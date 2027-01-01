import { describe, expect, it } from "vitest";
import { costReport } from "../cost/usage";
import { noteText } from "../cost/format";
import { freePlaySimulation, emptyInputs } from "./capacityModel";
import { world } from "../test/hotKeyWorld";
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
    expect(detail).toContain("Add replicas until the lag stops growing, or give each group its own service.");
    expect(fix).toBeNull();
    expect(notes(45, 0.2)).toContain("messages may pile up before it's full");
    expect(check(45, 0.2)).toMatchObject({ kind: "unavailable", caveats: [{ reason: "shared-threads" }] });
  });
  it("is over capacity when it surely is, still without a number", () => {
    const { headline, detail, fix } = view(80, 0.2);
    expect(headline).toMatch(/over capacity$/);
    expect(detail).toContain("Consumer groups share its threads");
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
