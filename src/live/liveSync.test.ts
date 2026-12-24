import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile, Simulation } from "../model/types";
import kafka from "../examples/kafka-order-pipeline.json";
import { LiveController } from "./controller";
import type { OpOrigin } from "./controlLog";
import { LiveSync } from "./session/liveSync";
import { loadFailed, loadRecovered } from "../lib/lazyLoad";
import type { scalingDownload } from "../sim/scalingBridge";

const download = vi.hoisted(() => vi.fn<typeof scalingDownload>());
vi.mock("../sim/scalingBridge", async (original) => ({
  ...(await original<typeof import("../sim/scalingBridge")>()),
  scalingDownload: download,
}));
vi.mock("../lib/lazyLoad", () => ({ loadFailed: vi.fn(), loadRecovered: vi.fn() }));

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
});

describe("LiveSync: scaling turned on in a running session", () => {
  const scaling = withNodeProps(diagram, "payments", { scaled: true });
  const isScaling = (d: { nodes: readonly { props?: object }[] }) =>
    d.nodes.some((n) => n.props && "scaled" in n.props);
  /** The policies' download, held until it's settled here. */
  function downloads() {
    let here = false;
    const asked: { arrive(): Promise<void>; fail(): Promise<void> }[] = [];
    download.mockImplementation((d, simulations = []) => {
      if (here || !(isScaling(d) || simulations.some((s) => s.title === "Scaling"))) return undefined;
      return new Promise<void>((resolve, reject) =>
        asked.push({
          arrive: async () => {
            here = true;
            resolve();
            await Promise.resolve();
          },
          fail: async () => {
            reject(new Error("offline"));
            await Promise.resolve();
          },
        }),
      );
    });
    return asked;
  }
  function running() {
    const c = new LiveController(diagram, { replayDelayMs: 0 });
    c.setPlaying(true);
    const reloaded = vi.fn();
    const sync = new LiveSync(c, reloaded);
    return { c, sync, reloaded };
  }
  afterEach(() => {
    download.mockReset();
    vi.mocked(loadFailed).mockClear();
    vi.mocked(loadRecovered).mockClear();
  });

  it("the run goes on as it was until the policies arrive, then takes the document as it is by then", async () => {
    const asked = downloads();
    const { c, sync } = running();
    let doc = scaling;
    sync.diagram(() => doc);
    expect(asked).toHaveLength(1);
    expect(c.currentDiagram).toBe(diagram);
    c.advance(100);
    expect(c.tick).toBeGreaterThan(0);
    doc = withNodeProps(scaling, "payments", { failureRate: 0.5 });
    await asked[0].arrive();
    expect(c.currentDiagram).toBe(doc);
    expect(c.effectiveProps("payments").failureRate).toBe(0.5);
    expect(c.isPlaying).toBe(true);
    expect(loadFailed).not.toHaveBeenCalled();
  });

  it("a failed download offers Retry, which brings the change in", async () => {
    const asked = downloads();
    const { c, sync } = running();
    sync.diagram(() => scaling);
    await asked[0].fail();
    expect(loadFailed).toHaveBeenCalledTimes(1);
    expect(c.currentDiagram).toBe(diagram);
    const retry = vi.mocked(loadFailed).mock.calls[0][0];
    retry();
    expect(asked).toHaveLength(2);
    expect(loadRecovered).toHaveBeenLastCalledWith(retry);
    await asked[1].arrive();
    expect(c.currentDiagram).toBe(scaling);
    expect(loadFailed).toHaveBeenCalledTimes(1);
  });

  it("turned off again before they arrive: nothing waits, and a late failure says nothing", async () => {
    const asked = downloads();
    const { c, sync } = running();
    sync.diagram(() => scaling);
    const edited = withNodeProps(diagram, "payments", { failureRate: 0.2 });
    sync.diagram(() => edited);
    expect(c.currentDiagram).toBe(edited);
    await asked[0].fail();
    expect(loadFailed).not.toHaveBeenCalled();
    expect(c.currentDiagram).toBe(edited);
  });

  it("a session that ended takes nothing", async () => {
    const asked = downloads();
    const { c, sync } = running();
    sync.diagram(() => scaling);
    sync.dispose();
    await asked[0].arrive();
    expect(c.currentDiagram).toBe(diagram);
  });

  it("a saved simulation that turns it on waits too, and can't be chosen before", async () => {
    const asked = downloads();
    const { c, sync } = running();
    c.selectSimulation(steady);
    const edited: Simulation = { ...steady, title: "Scaling" };
    sync.simulations([edited], () => undefined);
    expect(c.getState().simulation).toEqual(steady);
    expect(c.selectSimulation(edited)).toBe("rejected");
    expect(c.getState().simulation).toEqual(steady);
    await asked[0].arrive();
    expect(c.getState().simulation).toEqual(edited);
    expect(c.selectSimulation(edited)).toBe("selected");
  });

  it("while following, the change waits for the end of following, then for the policies", async () => {
    const asked = downloads();
    const { c, sync } = running();
    sync.setFollowing(true);
    sync.diagram(() => scaling);
    expect(asked).toHaveLength(0);
    sync.setFollowing(false);
    expect(asked).toHaveLength(1);
    sync.setFollowing(true);
    await asked[0].arrive();
    expect(c.currentDiagram).toBe(diagram);
    sync.setFollowing(false);
    expect(c.currentDiagram).toBe(scaling);
  });
});
