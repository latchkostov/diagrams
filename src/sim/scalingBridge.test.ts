import { afterEach, describe, expect, it, vi } from "vitest";
import type { Simulation } from "../model/types";
import { autoscalingFixture } from "../lab/autoscalingFixture";
import { hpaLesson } from "../model/autoscalingLessons";
import { emptyInputs } from "../live/capacityModel";
import { LiveController } from "../live/controller";
import { snapshotDigest } from "./digest";
import { createEngine } from "./engine";
import { installScalingRuntime, loadScaling, needsScaling, requireScalingRuntime } from "./scalingBridge";
import { createSimulationRun } from "./simulation";

// The app loads the policies on demand; the test setup installs them for every test.
const policies = requireScalingRuntime();
afterEach(() => installScalingRuntime(policies));

const sim = (extra: Partial<Simulation>): Simulation => ({
  id: "s",
  title: "S",
  durationMs: 10_000,
  traffic: [],
  ...extra,
});
const on = { autoscaling: hpaLesson() };
const off = { autoscaling: { mode: "off" } };
function fixed() {
  const d = autoscalingFixture();
  d.nodes[1].props = { ...d.nodes[1].props, ...off };
  return d;
}

const setup = sim({ setup: { props: { worker: on } } });
const later = sim({ timeline: [{ atMs: 10, action: { do: "props", node: "worker", props: on } }] });
const REFUSED = "Scaling runtime must be loaded";

describe("what needs the scaling policies", () => {
  it("only a diagram that scales, or whose simulations turn scaling on", () => {
    installScalingRuntime(undefined);
    expect(needsScaling(autoscalingFixture())).toBe(true);
    expect(needsScaling(fixed())).toBe(false);
    const neither = sim({
      setup: { props: { worker: off } },
      timeline: [
        { atMs: 10, action: { do: "props", node: "worker", props: { replicas: 2 } } },
        { atMs: 20, action: { do: "inject", node: "source", count: 1 } },
      ],
    });
    for (const simulation of [setup, later]) {
      expect(needsScaling({ ...fixed(), simulations: [neither, simulation] })).toBe(true);
      // The simulations as the canvas has them count, whatever the diagram carries.
      expect(needsScaling(fixed(), [simulation])).toBe(true);
      expect(needsScaling({ ...fixed(), simulations: [simulation] }, [])).toBe(false);
    }
    expect(needsScaling({ ...fixed(), simulations: [neither] })).toBe(false);
  });

  it("nothing, once they're here", () => {
    expect(needsScaling(autoscalingFixture())).toBe(false);
  });
});

describe("the policies' download", () => {
  afterEach(() => {
    vi.doUnmock("./scalingRuntime");
    vi.resetModules();
  });

  it("asking whether they're needed starts none; loads share one attempt; a failed one starts again", async () => {
    vi.resetModules();
    let attempts = 0;
    let offline = true;
    vi.doMock("./scalingRuntime", () => {
      attempts++;
      if (offline) throw new Error("offline");
      return {};
    });
    const bridge = await import("./scalingBridge");
    expect(bridge.needsScaling(autoscalingFixture())).toBe(true);
    await Promise.resolve();
    expect(attempts).toBe(0);
    const first = bridge.loadScaling();
    expect(bridge.loadScaling()).toBe(first);
    await expect(first).rejects.toThrow();
    expect(attempts).toBe(1);
    offline = false;
    await bridge.loadScaling();
    expect(attempts).toBe(2);
    expect(bridge.loadScaling()).toBe(bridge.loadScaling());
  });

  it("brings the engine what it needs", async () => {
    await loadScaling();
    expect(needsScaling(autoscalingFixture())).toBe(false);
  });
});

describe("without the policies, what needs them is refused whole", () => {
  function running() {
    const engine = createEngine({ seed: 1 });
    engine.load(fixed());
    engine.setTraffic(true);
    engine.step(5_000);
    return engine;
  }
  const state = (engine: ReturnType<typeof createEngine>) => snapshotDigest(engine.snapshot(), 0);

  it("the engine: a diagram, a prop change (none of a batch), and the run goes on as if never asked", () => {
    installScalingRuntime(undefined);
    const engine = running();
    const before = state(engine);
    expect(() => engine.load(autoscalingFixture())).toThrow(REFUSED);
    expect(() => engine.setNodePropsBatch({ source: { ratePerSec: 1 }, worker: on })).toThrow(REFUSED);
    expect(() => engine.setNodeProps("worker", { ...on, replicas: 9 })).toThrow(REFUSED);
    expect(state(engine)).toBe(before);
    const other = running();
    for (const e of [engine, other]) e.step(5_000);
    expect(state(engine)).toBe(state(other));
    expect(engine.snapshot().nodes.worker.processed).toBeGreaterThan(0);
  });

  it("a simulation: at its start, not at the later step that turns scaling on", () => {
    installScalingRuntime(undefined);
    for (const simulation of [setup, later]) {
      const engine = running();
      const before = state(engine);
      expect(() => createSimulationRun(fixed(), simulation, { engine })).toThrow(REFUSED);
      expect(state(engine)).toBe(before);
    }
  });

  it("the live controller: its run, diagram, simulation and Inputs stay as they were", () => {
    installScalingRuntime(undefined);
    const plain = sim({ seed: 3 });
    const controller = new LiveController(fixed());
    controller.selectSimulation(plain);
    controller.setPlaying(true);
    for (let i = 0; i < 50; i++) controller.advance(16);
    const kept = () => {
      const { snapshot, draws } = controller.digestInputs();
      const { simulation, inputs, playing, generation } = controller.getState();
      const log = controller.controlLog().length;
      return {
        digest: snapshotDigest(snapshot, draws),
        simulation,
        inputs,
        playing,
        generation,
        log,
        run: controller.runId,
      };
    };
    const before = kept();
    for (const refused of [
      () => controller.selectSimulation(setup),
      () => controller.setBase(later),
      () => controller.commitInputs(setup),
      () => controller.commitInputs(null, autoscalingFixture()),
      () => controller.updateDiagram(autoscalingFixture()),
    ])
      expect(refused).toThrow(REFUSED);
    expect(kept()).toEqual(before);
    // While it replays an Inputs change too, and in free play.
    const heard = vi.fn();
    controller.onOp(heard);
    const scaling = { ...emptyInputs(), props: { worker: on } };
    const tries = [() => controller.setInputs(scaling), () => controller.setNodeProps("worker", on)];
    for (const refused of tries) expect(refused).toThrow(REFUSED);
    controller.setInputs({ ...emptyInputs(), rates: { source: 30 } });
    expect(controller.busy).toBe(true);
    heard.mockClear();
    const replaying = { inputs: controller.getState().inputs, log: controller.controlLog().length };
    for (const refused of tries) expect(refused).toThrow(REFUSED);
    expect({ inputs: controller.getState().inputs, log: controller.controlLog().length }).toEqual(replaying);
    controller.flush();
    expect(heard).not.toHaveBeenCalled();
    const free = new LiveController(fixed());
    free.setInputs({ ...emptyInputs(), rates: { source: 30 } });
    expect(() => free.setInputs(scaling)).toThrow(REFUSED);
    expect(free.getState().inputs.props).toEqual({});
  });

  it("the canvas's own edit of the playing simulation comes with the document, once they're here", () => {
    installScalingRuntime(undefined);
    const plain = sim({ seed: 3 });
    const controller = new LiveController(fixed());
    controller.selectSimulation(plain);
    const kept = () => controller.getState().simulation;
    const before = kept();
    // The canvas's own edit of the playing simulation: the document brings it, once they're here.
    controller.editBase(setup);
    expect(kept()).toEqual(before);
  });
});
