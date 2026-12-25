import "../sim/cache/cacheRuntime";
import { collectEvidence } from "../checks/evidence";
import { runChecks } from "../checks/run";
import { sweepOutages } from "../checks/outageSweep";
import type { OutageOutcome, OutagePlan } from "../checks/outagePlan";
import { costReport } from "../cost/usage";
import { emptyInputs, freePlaySimulation } from "../live/capacityModel";
import { capacityView } from "../live/capacityView";
import type { Result } from "../live/trafficCheckWords";
import { trafficHeadroom } from "../live/trafficHeadroom";
import type { DiagramFile } from "../model/types";
import { cleanDiagram } from "../report/clean";
import { SECTIONS, type OptionalSection } from "../report/document";
import type { ReportSource } from "../report/sections";
import type { FinishedOutages } from "../report/work";

// For tests: the report's pieces worked out in place, by the same engines the panels' workers run.

export const ALL = SECTIONS.filter((id): id is OptionalSection => id !== "limits");

export const shop = (extra: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "Corner shop",
  nodes: [
    { id: "web", stencil: "client.browser", label: "Shoppers", x: 0, y: 0, props: { ratePerSec: 20 } },
    {
      id: "api",
      stencil: "service.node",
      label: "Orders API",
      x: 300,
      y: 0,
      props: { replicas: 1, concurrency: 2, latencyMs: 50 },
    },
    { id: "db", stencil: "postgres", label: "Orders", x: 600, y: 0 },
  ],
  edges: [
    { id: "e1", from: "web", to: "api", kind: "sync", label: "Place an order" },
    { id: "e2", from: "api", to: "db", kind: "sync" },
  ],
  ...extra,
});

export function headroomOf(...workload: ReportSource["workload"]): Result {
  for (const probe of trafficHeadroom(...workload)) if (probe.kind !== "checking") return probe;
  throw new Error("no result");
}

export function outagesOf(diagram: DiagramFile, simulation?: string): FinishedOutages {
  const run = sweepOutages(diagram, { simulation });
  let plan: OutagePlan | undefined;
  const outcomes: OutageOutcome[] = [];
  for (let step = run.next(); ; step = run.next()) {
    if (step.done)
      return plan
        ? { status: "done", plan, outcomes }
        : { status: "none", why: step.value === "tooBig" ? "tooBig" : "traffic" };
    if (step.value.kind === "plan") plan = step.value.plan;
    if (step.value.kind === "outcome") outcomes.push(step.value.outcome);
  }
}

/** Everything the report can say about a diagram. */
export function source(given: DiagramFile, over: Partial<ReportSource> = {}): ReportSource {
  const diagram = cleanDiagram(given);
  const traffic = over.traffic ?? null;
  const simulation = diagram.simulations?.find((s) => s.id === traffic) ?? freePlaySimulation(diagram, emptyInputs());
  const lazily = <T>(make: () => T) => {
    let value: { ok: T } | undefined;
    return () => (value ??= { ok: make() });
  };
  const include = over.include ?? new Set(ALL);
  const piece = <T>(id: OptionalSection, make: () => T) => (include.has(id) ? lazily(make)() : undefined);
  return {
    diagram,
    private: !!diagram.private,
    now: new Date(2026, 11, 25, 9, 0),
    build: "abc1234",
    include,
    traffic,
    workload: [diagram, simulation],
    capacity: () => capacityView(diagram, simulation),
    cost: () => costReport(diagram, simulation),
    headroom: "headroom" in over ? over.headroom : piece("capacity", () => headroomOf(diagram, simulation)),
    checks: "checks" in over ? over.checks : piece("checks", () => runChecks(diagram)),
    evidence:
      "evidence" in over
        ? over.evidence
        : piece("simulations", () => collectEvidence(diagram, { drills: true, results: true })),
    outages: "outages" in over ? over.outages : piece("outages", () => outagesOf(diagram, traffic ?? undefined)),
    picture: { ok: { url: "data:image/png;base64,AAAA", width: 600, height: 200 } },
    mermaid: "flowchart LR\n  a --> b",
    ...over,
  };
}
