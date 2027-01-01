import { describe, expect, it, vi } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import kafka from "../examples/kafka-order-pipeline.json";
import { LiveController } from "./controller";
import type { OpOrigin } from "./controlLog";
import { LiveSync } from "./session/liveSync";

const diagram = kafka as unknown as DiagramFile;
const steady: Simulation = {
  id: "steady",
  title: "Steady checkouts",
  seed: 5,
  durationMs: 60_000,
  traffic: [
    {
      id: "checkouts",
      node: "shopper",
      messageType: "OrderRequest",
      shape: { kind: "constant", ratePerSec: 100, durationMs: 60_000 },
    },
  ],
};
const withNodeProps = (d: DiagramFile, id: string, props: Record<string, unknown>): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});

describe("LiveSync: the document's changes into the run, following-aware", () => {
  it("ending following reconciles the latest deferred document changes, once each, as sync", () => {
    const c = new LiveController(diagram, { replayDelayMs: 0 });
    c.selectSimulation(steady);
    const sync = new LiveSync(c);
    sync.simulations([steady], () => undefined);
    const ops: string[] = [];
    c.onOp((e, origin: OpOrigin) => ops.push(`${e.op.kind}:${origin}`));
    sync.setFollowing(true);
    // While following: an edit, then a newer one; the saved simulation edited. None reaches the run.
    let doc = withNodeProps(diagram, "payments", { failureRate: 0.5 });
    sync.diagram(() => doc);
    doc = withNodeProps(diagram, "payments", { failureRate: 0.2 });
    sync.diagram(() => doc);
    const edited: Simulation = { ...steady, seed: 9 };
    sync.simulations([edited], () => undefined);
    expect(ops).toEqual([]);
    expect(c.effectiveProps("payments").failureRate).toBeUndefined();
    expect(c.getState().simulation).toEqual(steady);
    // Following ends: the latest of each, once.
    sync.setFollowing(false);
    expect(ops).toEqual(["patch:sync", "base:sync"]);
    expect(c.effectiveProps("payments").failureRate).toBe(0.2);
    expect(c.getState().simulation).toEqual(edited);
    sync.setFollowing(false);
    expect(ops).toHaveLength(2);
  });

  it("once it ended, saves and chooses nothing, also while following, and no document waits", () => {
    for (const following of [false, true]) {
      const c = new LiveController(diagram, { replayDelayMs: 0 });
      const sync = new LiveSync(c);
      sync.setFollowing(following);
      sync.dispose();
      const [save, run] = [vi.fn(), vi.fn()];
      sync.save(save);
      sync.choose(() => steady, run);
      sync.diagram(() => withNodeProps(diagram, "payments", { failureRate: 0.5 }));
      expect([save, run].flatMap((f) => f.mock.calls)).toEqual([]);
      expect(c.documentWaits?.()).toBe(false);
      // Mounted again, it goes on: with what changed meanwhile, and not with what was asked of a session that was over.
      const end = sync.mount();
      sync.setFollowing(false);
      expect(c.effectiveProps("payments").failureRate).toBe(0.5);
      expect([save, run].flatMap((f) => f.mock.calls)).toEqual([]);
      end();
      c.dispose();
    }
  });

  it("while following, passes on what the run doesn't take: prices, cost inputs, simulations to compare with", () => {
    const c = new LiveController(diagram, { replayDelayMs: 0 });
    const sync = new LiveSync(c);
    sync.setFollowing(true);
    let published = 0;
    c.subscribe(() => published++);
    const prices = { currency: "EUR", asOf: "2026-12-24", stencils: {} };
    const costInputs = { memoryMB: 512 };
    const doc = {
      ...withNodeProps(diagram, "payments", { failureRate: 0.5, costInputs }),
      prices,
      simulations: [steady],
    };
    sync.diagram(() => doc);
    const seen = () => c.currentDiagram.nodes.find((n) => n.id === "payments")!.props!;
    expect(c.currentDiagram.prices).toBe(prices);
    expect(c.currentDiagram.simulations).toEqual([steady]);
    expect(seen().costInputs).toEqual(costInputs);
    expect(published).toBe(1);
    // The run itself still waits for the host's op, which leaves what this document says of the cost alone.
    expect(seen().failureRate).toBeUndefined();
    const payments = { failureRate: 0.5 };
    c.applyRemote({ tick: c.tick, op: { kind: "patch", patches: { payments }, statuses: {}, nodes: { payments } } });
    expect(seen()).toMatchObject({ failureRate: 0.5, costInputs });
    sync.setFollowing(false);
    expect(c.currentDiagram).toBe(doc);
    c.dispose();
  });
});
