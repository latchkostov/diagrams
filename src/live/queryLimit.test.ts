import { describe, expect, it } from "vitest";
import { runChecks } from "../checks/run";
import { presentFindingWords } from "../checks/rulePresentation";
import type { DiagramFile } from "../model/types";
import { capacityView } from "./capacityView";
import { LiveController } from "./controller";
import { nodeSummary } from "./hoverSummary";
import { explanationSimulation } from "../planning/explanation";

// What Live and Checks say of a database that works on a limited number of queries at once.

const LIMIT = 8; // 200 a second at 40 ms
const design = (rate: number, querySlots: number | null = LIMIT): DiagramFile => ({
  format: "diagrams/v2",
  title: "x",
  planning: { revision: "p4-w5" },
  nodes: [
    { id: "web", stencil: "client.user", label: "Web", x: 0, y: 0, props: { ratePerSec: rate } },
    {
      id: "app",
      stencil: "service.node",
      label: "App",
      x: 300,
      y: 0,
      props: { replicas: 8, concurrency: 8, latencyMs: 5, jitter: 0 },
    },
    {
      id: "db",
      stencil: "postgres",
      label: "Orders DB",
      x: 600,
      y: 0,
      props: { latencyMs: 40, jitter: 0, ...(querySlots && { querySlots }) },
    },
  ],
  edges: [
    { id: "in", from: "web", to: "app", kind: "sync", props: { travelMs: 10 } },
    { id: "query", from: "app", to: "db", kind: "sync", props: { travelMs: 1 } },
  ],
});
function after(d: DiagramFile, seconds: number) {
  const controller = new LiveController(d);
  controller.selectSimulation({
    id: "s",
    title: "s",
    durationMs: 60_000,
    traffic: [
      {
        id: "t",
        node: "web",
        shape: { kind: "constant", ratePerSec: d.nodes[0].props!.ratePerSec as number, durationMs: 60_000 },
      },
    ],
  });
  for (let s = 1; s <= seconds; s++) controller.seek(s * 1000);
  const { nodes } = controller.getState().snapshot;
  controller.dispose();
  return nodes;
}

describe("Live", () => {
  it("says a full database is at its limit, how many wait there, and that its caller waits on it", () => {
    const { db, app } = after(design(300), 12);
    expect(db.queryLimit).toBe(LIMIT);
    expect(Math.round(db.inFlight)).toBe(LIMIT);
    // All the app's 64 threads have a call at the database: 8 run and the others wait, or are on their way.
    expect(db.backlog).toBeGreaterThan(45);
    expect(db.backlog).toBeLessThanOrEqual(56);
    const summary = nodeSummary(db);
    expect(summary.problems.map((p) => p.text)).toContain("At its limit of 8 queries at once; the next ones wait.");
    expect(summary.vitals.map((v) => [v.label, v.value])).toContainEqual(["Queries", "8/8"]);
    expect(app.threads!.waitingOn[0][0]).toBe("query");
    expect(app.backlog).toBeGreaterThan(0);
  });

  it("finds nothing wrong below the limit, and shows no limit without one", () => {
    const { db } = after(design(100), 12);
    expect(nodeSummary(db).problems).toEqual([]);
    const free = after(design(300, null), 12).db;
    expect(free.queryLimit).toBeUndefined();
    expect(nodeSummary(free).vitals.map((v) => v.label)).not.toContain("Queries");
  });
});

describe("Show capacity", () => {
  const view = (d: DiagramFile) => capacityView(d, explanationSimulation(d));
  it("names the full database, and offers no replicas for it", () => {
    const { nodes, headline, detail, fix } = view(design(300));
    expect(nodes.db).toMatchObject({ capacity: 200, modeled: true, level: "over" });
    expect(headline).toContain("Orders DB");
    expect(detail).toContain("300/s of 200/s. Shorter queries, or a higher limit, let it take more.");
    expect(fix?.changes.some((c) => c.nodeId === "db") ?? false).toBe(false);
  });
  it("leaves a database without a limit neutral", () => {
    const { db } = view(design(300, null)).nodes;
    expect(db).toMatchObject({ capacity: Infinity, modeled: false, level: "idle" });
  });
});

describe("Checks", () => {
  const found = (d: DiagramFile) => runChecks(d, { rules: ["capacity"] }).findings;
  it("says a database over its limit can't keep up, and no more than is sure", () => {
    const [finding, ...others] = found(design(300));
    expect(others).toEqual([]);
    expect(finding).toMatchObject({ target: "db", title: "Orders DB can't keep up" });
    expect(finding.message).toBe(
      "At the diagram's own rates, it gets 300/s and handles 200/s (150%): queries wait, in it or in what calls it.",
    );
    expect(finding.fix).toBeUndefined();
    // The words people see are the same.
    expect(presentFindingWords(finding, finding.words!).message).toBe(finding.message);
  });
  it("says nothing at a lower rate, or without a limit", () => {
    expect(found(design(150))).toEqual([]);
    expect(found(design(300, null))).toEqual([]);
  });
});
