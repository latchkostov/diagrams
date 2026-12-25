import { describe, expect, it } from "vitest";
import { presentFindingWords } from "../checks/rulePresentation";
import { runChecks } from "../checks/run";
import { t } from "../i18n";
import { localRateQuota } from "../model/admissionPresets";
import type { DiagramFile, PlanningModel } from "../model/types";
import { explainNode, explanationSimulation } from "../planning/explanation";
import { createEngine } from "../sim/engine";
import { stencilRole } from "../stencils/roles";
import { buildJourney } from "../trace/journey";
import { buildSequence } from "../trace/sequence";
import { capacityView } from "./capacityView";
import { buildScript } from "./slowmo/script";

// What the app says about work a function or an API has no room for: it waits, comes back, or is refused.

const FOUR_CALLS = { scaling: "fixed", concurrency: 4, latencyMs: 250, jitter: 0 };
const ONE_A_SECOND = { latencyMs: 100, jitter: 0, api: { quotas: [localRateQuota(1)] } };

function shop(
  target: string,
  props: Record<string, unknown>,
  { broker = true, revision = "p4-w3" }: { broker?: boolean; revision?: PlanningModel["revision"] } = {},
): DiagramFile {
  const node = (id: string, stencil: string, props = {}) => ({ id, stencil, label: id, x: 0, y: 0, props });
  return {
    format: "diagrams/v2",
    title: "Receipts",
    planning: { revision },
    nodes: [
      node("orders", "generic.webhook", { ratePerSec: 20 }),
      ...(broker ? [node("queue", "rabbitmq.queue", { redeliveryMs: 500 })] : []),
      node("target", target, props),
    ],
    edges: broker
      ? [
          { id: "in", from: "orders", to: "queue", kind: "async" },
          { id: "out", from: "queue", to: "target", kind: "async" },
        ]
      : [{ id: "out", from: "orders", to: "target", kind: "async" }],
  };
}
const finding = (d: DiagramFile) => {
  const found = runChecks(d).findings.find((f) => f.id === "capacity:target")!;
  return presentFindingWords(found, found.words!).message;
};

describe("capacity", () => {
  it("a full function behind a queue has a growing backlog, and more allocation helps", () => {
    const d = shop("aws.lambda", FOUR_CALLS);
    const view = capacityView(d, explanationSimulation(d));
    expect(view.nodes.target.queued).toBe(true);
    expect(view.detail).toContain(t("admission.increase"));
    expect(explainNode(d, "target")).toMatchObject({ managed: "serverless", queued: true, growth: 4 });
    expect(finding(d)).toContain("backlog only grows");
  });

  it.each([
    ["sent to it directly", shop("aws.lambda", FOUR_CALLS, { broker: false })],
    ["over a rate limit", shop("generic.external-api", ONE_A_SECOND)],
    ["in a diagram from before p4-w3", shop("aws.lambda", FOUR_CALLS, { revision: "p4-w2" })],
  ])("work %s is still said to be rejected", (_, d) => {
    const view = capacityView(d, explanationSimulation(d));
    expect(view.nodes.target.queued).toBeUndefined();
    expect(view.detail).toContain(t("admission.reduce"));
    expect(finding(d)).toContain("may be rejected");
  });
});

describe("following a message a rate limit refuses", () => {
  const d = shop("generic.external-api", ONE_A_SECOND);
  const sim = createEngine({ seed: 7, traceHistory: 10 });
  sim.load(d);
  sim.inject("queue", 5);
  sim.step(20_000);
  const traces = sim.tracer.recent().map(({ rootId }) => sim.tracer.get(rootId)!);
  const refusals = (trace: (typeof traces)[number]) => trace.steps.filter((s) => s.kind === "reject").length;
  const trace = traces.sort((a, b) => refusals(b) - refusals(a))[0];

  it("lists each refusal and the delivery after it, and ends well", () => {
    expect(refusals(trace)).toBeGreaterThan(2);
    const journey = buildJourney(trace, d);
    expect(journey.rejected).toBeUndefined();
    expect(journey.done).toBe(true);
    const kinds = journey.rows.map((row) => row.kind);
    expect(kinds.filter((kind) => kind === "rejected")).toHaveLength(refusals(trace));
    expect(journey.rows.filter((row) => row.kind === "redeliver").map((row) => row.attempt)).toEqual(
      Array.from({ length: refusals(trace) }, (_, i) => i + 2),
    );
  });

  it("draws the way back to the queue with its count and how long it waits there", () => {
    const back = buildSequence(trace, d).items.filter((item) => item.kind === "arrow" && item.style === "retry");
    expect(back.map((item) => item.kind === "arrow" && item.label).slice(0, 2)).toEqual([
      t("traceCard.seqBackWait", { count: 1, time: "500 ms" }),
      t("traceCard.seqBackWait", { count: 2, time: "500 ms" }),
    ]);
  });

  it("plays on in slow motion: two refusals in full, the rest folded, then the work", () => {
    const script = buildScript({
      trace,
      diagram: d,
      roleOf: (id) => stencilRole(d.nodes.find((n) => n.id === id)!.stencil),
    });
    const captions = script.beats.filter((b) => b.kind === "fail").map((b) => b.caption);
    expect(captions).toEqual([
      expect.stringContaining(t("admission.rejected")),
      expect.stringContaining(t("admission.rejected")),
    ]);
    expect(script.beats.some((b) => b.kind === "collapse")).toBe(true);
    expect(script.beats.at(-1)!.kind).not.toBe("fail");
    expect(script.summary).not.toContain(t("admission.rejected"));
  });
});
