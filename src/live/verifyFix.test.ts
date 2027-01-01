import { expect, it, vi } from "vitest";
import stampede from "../examples/cache-stampede.json";
import storm from "../examples/retry-storm.json";
import busy from "../examples/scale-on-busy-threads.json";
import payment from "../examples/slow-payment-provider.json";
import type { DiagramFile, Simulation } from "../model/types";
import type { VerificationContext } from "../sim/replayControls";
import "../sim/cache/cacheRuntime";
import * as headless from "../sim/headless";
import * as planner from "../sim/scalingPlanner";
import type { PlanSuggestion } from "../sim/scalingPlanner";
import type { TroubleAction } from "./observedTrouble";
import type { ThreadFixRequest } from "./threadFixPlan";
import { verifyFix } from "./verifyFix";

const saved = (diagram: DiagramFile, simulation: Simulation): VerificationContext => ({
  revision: 0,
  origin: { diagram, simulation, initialTraffic: false },
  controls: [],
});
const ask = (context: VerificationContext, node: string, action: TroubleAction, time = 15_000): ThreadFixRequest => ({
  context,
  time,
  trouble: { key: node, kind: "down", node, headline: "", announce: "", detail: "", action },
});
/** The public retry storm at a tenth of its traffic, which two replays and more fit the budget of. */
function smallStorm() {
  const d = structuredClone(storm) as DiagramFile;
  const simulation = d.simulations![0];
  for (const traffic of simulation.traffic ?? [])
    if ("ratePerSec" in traffic.shape) traffic.shape.ratePerSec = Number(traffic.shape.ratePerSec) / 10;
  d.nodes.find((n) => n.id === "payments")!.props!.concurrency = 4;
  d.nodes.find((n) => n.id === "payments")!.props!.replicas = 1;
  return saved(d, simulation);
}

it("the public stampede example's fix comes with what its replay measured", { timeout: 30_000 }, () => {
  const d = stampede as unknown as DiagramFile;
  const action = { kind: "cache", node: "cdn", rule: "launch", step: "coalesce", cache: { rules: [] } } as const;
  const fix = verifyFix(ask(saved(d, d.simulations![0]), "cdn", action as never, 12_000));
  expect(fix).toMatchObject({ kind: "cache", step: "coalesce" });
  expect(fix!.measured!.after).toBe(1);
  expect(fix!.measured!.before).toBeGreaterThan(20);
});

it("more replicas, and a timeout, come with how much waited", { timeout: 30_000 }, () => {
  const d = busy as DiagramFile;
  const scale = verifyFix(ask(saved(d, d.simulations![0]), "caller", { kind: "free-thread", edge: "call" }));
  expect(scale?.kind).toBe("scale-threads");
  expect(scale!.measured!.after).toBeLessThan(scale!.measured!.before);
  const p = payment as DiagramFile;
  const timeout = verifyFix(
    ask(saved(p, p.simulations![0]), "checkout", { kind: "add-timeout", edge: "pay", deadlineMs: 600 }),
  );
  expect(timeout?.kind).toBe("add-timeout");
  expect(timeout!.measured!.after).toBeLessThan(timeout!.measured!.before);
});

it("a retry storm's fix comes with the requests that succeeded after the fault", { timeout: 30_000 }, () => {
  const action = { kind: "resilience", edge: "pay", step: "breaker", caller: { breaker: {} } } as const;
  const fix = verifyFix(ask(smallStorm(), "checkout", action));
  expect(fix).toMatchObject({ kind: "resilience", step: "breaker" });
  expect(fix!.measured!.after).toBeGreaterThan(1.2 * fix!.measured!.before);
});

it(
  "says how many changes were replayed when none solves it, and nothing when none could be",
  { timeout: 30_000 },
  () => {
    // Nothing helps a caller whose work never gets through: its calls hold no threads already.
    const action = { kind: "resilience", edge: "pay", step: "breaker", caller: { breaker: {} } } as const;
    const sick = smallStorm();
    sick.origin.diagram.nodes.push({
      ...structuredClone(sick.origin.diagram.nodes.find((n) => n.id === "payments")!),
      id: "sibling",
      props: { ...sick.origin.diagram.nodes.find((n) => n.id === "payments")!.props, failureRate: 1 },
    });
    const pay = sick.origin.diagram.edges.find((e) => e.id === "pay")!;
    sick.origin.diagram.edges.push({ ...structuredClone(pay), id: "sibling-call", to: "sibling" });
    const none = verifyFix(ask(sick, "checkout", action));
    expect(none).toMatchObject({ kind: "events", node: "checkout" });
    expect((none as { tried: number }).tried).toBeGreaterThan(0);

    const p = payment as DiagramFile;
    const spy = vi.spyOn(headless, "createHeadlessRun").mockImplementation(() => {
      throw new Error("refused");
    });
    try {
      expect(verifyFix(ask(smallStorm(), "checkout", action))).toBeUndefined();
      expect(
        verifyFix(ask(saved(p, p.simulations![0]), "checkout", { kind: "free-thread", edge: "pay" })),
      ).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  },
);

it.each<[string, Partial<PlanSuggestion>, Partial<NonNullable<PlanSuggestion["verified"]>>, unknown]>([
  ["a higher maximum that drained", { backlog: 500, endBacklog: 300 }, { backlog: 500 }, { before: 300, after: 0 }],
  [
    "a higher maximum, nothing left before either",
    { backlog: 500 },
    { backlog: 90 },
    { before: 500, after: 90, peak: true },
  ],
  ["a higher maximum with the same peak", { backlog: 500 }, { backlog: 500 }, undefined],
  [
    "a warm minimum with a peak that rounds to the same",
    { kind: "min", backlog: 500.4 },
    { backlog: 499.6 },
    undefined,
  ],
  [
    "a lower target",
    { kind: "target", backlog: 500, endBacklog: 9 },
    { backlog: 90, endBacklog: 8 },
    { before: 500, after: 90, peak: true },
  ],
])("more replicas say the number that got better, or none: %s", (_, before, after, measured) => {
  const d = busy as DiagramFile;
  const range = { startupBacklog: 0, endBacklog: 0 };
  const suggestion = {
    ...{ node: "caller", adapter: "hpa", kind: "max", from: 1, to: 2, wanted: 2, backlog: 0, ...range, ...before },
    fix: [{ node: "caller", props: {} }],
    verified: { backlog: 0, maxed: false, rejected: 0, ...range, ...after },
  } as PlanSuggestion;
  const spy = vi
    .spyOn(planner, "planScaling")
    .mockReturnValue([
      { title: "", traffic: 1, status: "planned", suggestions: [suggestion] } as unknown as planner.ScalingPlan,
    ]);
  try {
    const fix = verifyFix(ask(saved(d, d.simulations![0]), "caller", { kind: "free-thread", edge: "call" }));
    expect(fix?.kind).toBe("scale-threads");
    expect(fix!.measured).toEqual(measured);
  } finally {
    spy.mockRestore();
  }
});
