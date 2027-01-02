import { describe, expect, it } from "vitest";
import { shopAfter, shopBefore } from "../../lab/compareFixture";
import type { DiagramFile, Simulation } from "../../model/types";
import type { Versions } from "./plan";
import { monthlyUse as monthly } from "./use";

const friday: Simulation = {
  id: "s",
  title: "S",
  traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec: 2, durationMs: 10_000 } }],
};

const monthlyUse = (versions: Versions, simulation: Simulation) => {
  const use = monthly(versions, simulation);
  return use === "unsteady" ? undefined : use;
};

describe("monthly use of two versions", () => {
  it("leaves out what is the same", () => {
    const use = monthlyUse({ older: shopBefore, newer: shopBefore }, friday)!;
    expect(use.rows.filter((row) => !("why" in row.older))).toEqual([]);
    expect(use.same).toBeGreaterThan(0);
  });

  it("says none for what a version doesn't have", () => {
    const newer: DiagramFile = {
      ...shopBefore,
      nodes: shopBefore.nodes.filter((n) => n.id !== "queue"),
      edges: shopBefore.edges.filter((e) => e.from !== "queue" && e.to !== "queue"),
    };
    const row = monthlyUse({ older: shopBefore, newer }, friday)!.rows.find((r) => r.stencil.includes("service-bus"))!;
    expect(row.newer).toEqual({ none: true });
  });

  it("gives no cost without prices", () => {
    const use = monthlyUse({ older: shopBefore, newer: shopAfter }, friday)!;
    expect(use.cost).toBeUndefined();
    expect(use.unpriced).toBeUndefined();
  });

  it("needs one steady rate from start to end", () => {
    const versions = { older: shopBefore, newer: shopAfter };
    const shape = { kind: "spike" as const, baseRate: 2, peakRate: 9, atMs: 10, peakMs: 10, durationMs: 1000 };
    expect(monthly(versions, { ...friday, traffic: [{ id: "t", node: "web", shape }] })).toBe("unsteady");
    const down = { atMs: 1, action: { do: "status" as const, node: "email", status: "down" as const } };
    expect(monthly(versions, { ...friday, timeline: [down] })).toBe("unsteady");
    const note = { atMs: 1, action: { do: "note" as const, text: "Hi" } };
    expect(monthly(versions, { ...friday, timeline: [note] })).not.toBe("unsteady");
  });
});
