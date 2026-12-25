import { describe, expect, it, vi } from "vitest";
import { faultDrillFixture } from "../lab/faultDrillFixture";
import { faultProblem, faultTarget, type Fault } from "../model/faults";
import { validateDiagram } from "../interop/native";
import { defaultFault, dependencyTargets, drillFault, drillSteps, drillTargets, faultTargets } from "./faults";
import { liveDiagramReader } from "./diagramReader";
import { LiveController } from "./controller";
import { createSimulationRun } from "../sim/simulation";

it.each(["nginx", "postgres"] as const)(
  "targets a %s dependency before a client when there is no processor",
  (stencil) => {
    const diagram = faultDrillFixture();
    diagram.nodes.find((node) => node.id === "worker")!.stencil = stencil;
    expect.soft(drillFault("slow-dependency", diagram)).toEqual({ kind: "slow", node: "worker", factor: 5 });
    expect(drillFault("error-spike", diagram)).toEqual({ kind: "fail", node: "worker", rate: 0.5 });
  },
);

it.each(["slow", "fail"] as const)("still prefers the processor for a %s fault", (kind) => {
  const diagram = faultDrillFixture();
  diagram.nodes.unshift({ id: "entry", stencil: "nginx", label: "Entry", x: 0, y: 0 });
  expect(defaultFault(kind, diagram)).toMatchObject({ node: "worker" });
});

describe("fault targets", () => {
  it("keeps Live usable when a topology edit removes a running fault's eligible target", () => {
    const d = faultDrillFixture();
    const c = new LiveController(d);
    const sim = {
      ...d.simulations![0],
      timeline: [
        { atMs: 100, action: { do: "fault" as const, fault: { kind: "link" as const, edge: "request", cut: true } } },
      ],
    };
    expect(c.selectSimulation(sim)).toBe("selected");
    const next = structuredClone(d);
    next.edges = next.edges.filter((e) => e.id !== "request");
    expect(c.updateDiagram(next)).toBe("reloaded");
    expect(c.getState().resourceError).toContain("available fault target");
    c.setPlaying(true);
    c.advance(1000);
    expect(c.snapshot().time).toBeGreaterThan(0);
    c.dispose();
  });
  it("indexes links linearly and reuses target lists across live updates and draft keystrokes", () => {
    const d = faultDrillFixture();
    let reads = 0;
    d.nodes = Array.from({ length: 1000 }, (_, i) => ({
      ...d.nodes[0],
      id: `n${i}`,
      label: `Node ${i}`,
      group: i % 2 ? "zone-a" : "zone-b",
    }));
    d.edges = Array.from({ length: 4000 }, (_, i) => ({
      get id() {
        reads++;
        return `e${i}`;
      },
      from: `n${i % 1000}`,
      to: `n${(i + 1) % 1000}`,
    }));
    const targets = faultTargets(d, "link");
    expect(targets).toHaveLength(4000);
    expect(targets[0].label).toBe("Node 0 → Node 1");
    expect(reads).toBeLessThanOrEqual(d.edges.length * 3);
    const first = reads;
    for (let i = 0; i < 50; i++) expect(faultTargets(d, "link")).toBe(targets);
    expect(reads).toBe(first);
    const changed = { ...d, nodes: d.nodes.map((n) => ({ ...n, group: "zone-a" })) };
    // Any flow can be cut; lost connectivity between regions is about those that cross from one to another.
    expect(faultTargets(changed, "link")).toHaveLength(4000);
    expect(drillTargets("region-connectivity", changed)).toEqual([]);
    expect(drillTargets("region-connectivity", d)).toHaveLength(4000);
  });

  it("keeps a stable diagram until the editor's document version changes", () => {
    let version = { identity: {}, revision: 0 };
    const getDiagram = vi.fn(faultDrillFixture);
    const read = liveDiagramReader({ getDiagram, getDocumentVersion: () => version });
    const first = read();
    for (let i = 0; i < 50; i++) expect(read()).toBe(first);
    expect(getDiagram).toHaveBeenCalledTimes(1);
    version = { ...version, revision: 1 };
    expect(read()).not.toBe(first);
    expect(getDiagram).toHaveBeenCalledTimes(2);
  });

  it.each(["unrelated", { unexpected: true }])("uses the kind with extra imported target fields (%j)", (boundary) => {
    const fault = { kind: "slow", node: "worker", factor: 5, boundary } as Fault;
    expect(faultTarget(fault)).toBe("worker");
    expect(faultProblem(fault)).toBe("unexpected fault property");
    const d = faultDrillFixture();
    d.simulations![0].timeline = [{ atMs: 0, action: { do: "fault", fault } }];
    const result = validateDiagram(d);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.diagram.simulations).toBeUndefined();
      expect(result.warnings.join(" ")).toContain("unexpected fault property");
    }
  });

  it.each([undefined, "p1", "p2", "p3", "p3-a1"] as const)(
    "refuses invalid immediate and scheduled faults on %s without disturbing playback",
    (revision) => {
      const d = faultDrillFixture();
      if (revision) {
        d.format = "diagrams/v2";
        d.planning = { revision };
      }
      const c = new LiveController(d);
      c.setPlaying(true);
      for (const atMs of [0, 500]) {
        const sim = {
          ...d.simulations![0],
          timeline: [
            { atMs, action: { do: "fault" as const, fault: { kind: "boundary" as const, boundary: "", down: true } } },
          ],
        };
        expect(c.selectSimulation(sim)).toBe("rejected");
        expect(c.getState().resourceError).toContain("target id");
        expect(() => createSimulationRun(d, sim)).toThrow("target id");
        const before = c.snapshot().time;
        c.advance(100);
        expect(c.snapshot().time).toBeGreaterThan(before);
      }
      c.dispose();
    },
  );
});

describe("purge availability for every Fault step", () => {
  // Any step's Kind can change to Purge, so each Fault row needs the purge targets in effect at that point.
  it("offers caches supplied only by the saved setup to a non-purge step", async () => {
    const { purgeEditorFixture } = await import("../lab/cachePurgeFixture");
    const { faultStepCaches } = await import("./faults");
    const d = purgeEditorFixture(),
      simulation = d.simulations![0];
    simulation.timeline = [{ atMs: 0, action: { do: "fault", fault: { kind: "slow", node: "origin", factor: 5 } } }];
    expect(
      faultStepCaches(d, simulation)
        .get(0)
        ?.targets.map((n) => n.id),
    ).toContain("cdn");
  });
  it("offers caches enabled by an earlier property edit to a later non-purge step", async () => {
    const { purgeEditorFixture } = await import("../lab/cachePurgeFixture");
    const { faultStepCaches } = await import("./faults");
    const d = purgeEditorFixture(),
      simulation = d.simulations![0];
    const cache = simulation.setup!.props!.cdn!.cache;
    delete simulation.setup;
    simulation.timeline = [
      { atMs: 0, action: { do: "fault", fault: { kind: "slow", node: "origin", factor: 5 } } },
      { atMs: 1000, action: { do: "props", node: "cdn", props: { cache } } },
      { atMs: 2000, action: { do: "fault", fault: { kind: "slow", node: "origin", factor: 5 } } },
    ];
    const caches = faultStepCaches(d, simulation);
    expect(caches.get(0)?.targets.map((n) => n.id)).not.toContain("cdn");
    expect(caches.get(2)?.targets.map((n) => n.id)).toContain("cdn");
  });
});

describe("dependency outage preset", () => {
  const d = (): import("../model/types").DiagramFile => ({
    format: "diagrams/v2",
    title: "Shop",
    nodes: [
      { id: "web", stencil: "client.browser", label: "Shop", x: 0, y: 0 },
      { id: "api", stencil: "generic.service", label: "Checkout", x: 200, y: 0 },
      { id: "audit", stencil: "generic.database", label: "Audit log", x: 400, y: 200 },
      { id: "pay", stencil: "generic.database", label: "Payments", x: 400, y: 0 },
      { id: "llm", stencil: "openai", label: "Assistant", x: 400, y: 400 },
    ],
    edges: [
      { id: "web-api", from: "web", to: "api", kind: "sync" },
      { id: "api-audit", from: "api", to: "audit", kind: "async" },
      { id: "api-pay", from: "api", to: "pay", kind: "sync" },
    ],
  });

  it("targets data stores and outside dependencies, called ones first, then sent-to, then the rest", () => {
    expect(dependencyTargets(d()).map((n) => n.id)).toEqual(["pay", "audit", "llm"]);
    expect(drillTargets("dependency-outage", d()).map((n) => n.id)).toEqual(["pay", "audit", "llm"]);
    // Other presets keep their own targets.
    expect(drillTargets("slow-dependency", d())).toEqual(faultTargets(d(), "slow"));
  });

  it("adds an outage and its restore 10 s later as one window", () => {
    expect(drillSteps("dependency-outage", d(), 2000)).toEqual([
      {
        atMs: 2000,
        action: { do: "fault", fault: { kind: "node", node: "pay", down: true }, drill: "dependency-outage" },
      },
      { atMs: 12_000, action: { do: "fault", fault: { kind: "node", node: "pay", down: false } } },
    ]);
    expect(drillSteps("error-spike", d(), 0)).toHaveLength(1);
  });

  it("counts vendor model APIs that alias to a generic model", () => {
    const vendor = d();
    vendor.nodes = vendor.nodes.filter((n) => n.id === "web" || n.id === "api");
    vendor.nodes.push({ id: "bedrock", stencil: "aws.bedrock", label: "Bedrock", x: 400, y: 0 });
    vendor.edges = [vendor.edges[0], { id: "api-bedrock", from: "api", to: "bedrock", kind: "sync" }];
    expect(dependencyTargets(vendor).map((n) => n.id)).toEqual(["bedrock"]);
    expect(defaultFault("node", vendor)).toEqual({ kind: "node", node: "bedrock", down: true });
  });

  it("restores a late outage at the longest run instead of past it", () => {
    const [outage, restore] = drillSteps("dependency-outage", d(), 592_000);
    expect(outage.atMs).toBe(592_000);
    expect(restore.atMs).toBe(600_000);
    const file = d();
    file.simulations = [{ id: "s", title: "Late", traffic: [], timeline: [outage, restore] }];
    expect(() => validateDiagram(file)).not.toThrow();
  });

  it("is unavailable without a data store or outside dependency", () => {
    const plain = d();
    plain.nodes = plain.nodes.filter((n) => n.id === "web" || n.id === "api");
    plain.edges = [plain.edges[0]];
    expect(drillTargets("dependency-outage", plain)).toEqual([]);
  });

  it("restores a node a drill took down from the node menu, keeping its own status", () => {
    const c = new LiveController(d());
    c.setNodeStatus("pay", "paused");
    c.setFault({ kind: "node", node: "pay", down: true });
    expect(c.snapshot().nodes.pay.status).toBe("down");
    c.setFault({ kind: "node", node: "pay", down: false });
    expect(c.snapshot().nodes.pay.status).toBe("paused");
    c.dispose();
  });

  it("accepts a node fault in files and rejects a malformed one", () => {
    expect(faultProblem({ kind: "node", node: "pay", down: true })).toBeUndefined();
    expect(faultProblem({ kind: "node", node: "pay", down: "yes" })).toBeDefined();
    expect(faultProblem({ kind: "node", node: "pay", down: true, rate: 0.5 })).toBeDefined();
    const file = d();
    file.simulations = [
      { id: "s", title: "Outage", traffic: [], timeline: drillSteps("dependency-outage", file, 1000) },
    ];
    expect(() => validateDiagram(file)).not.toThrow();
  });
});
