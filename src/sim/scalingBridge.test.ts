import { afterEach, describe, expect, it } from "vitest";
import type { Simulation } from "../model/types";
import { autoscalingFixture } from "../lab/autoscalingFixture";
import { hpaLesson } from "../model/autoscalingLessons";
import { createEngine } from "./engine";
import { installScalingRuntime, requireScalingRuntime, scalingDownload } from "./scalingBridge";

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

describe("what has to wait for the scaling policies", () => {
  it("only a diagram that scales, or whose simulations turn scaling on", () => {
    installScalingRuntime(undefined);
    expect(scalingDownload(autoscalingFixture())).toBeInstanceOf(Promise);
    expect(scalingDownload(fixed())).toBeUndefined();
    const setup = sim({ setup: { props: { worker: on } } });
    const timeline = sim({ timeline: [{ atMs: 10, action: { do: "props", node: "worker", props: on } }] });
    const neither = sim({
      setup: { props: { worker: off } },
      timeline: [
        { atMs: 10, action: { do: "props", node: "worker", props: { replicas: 2 } } },
        { atMs: 20, action: { do: "inject", node: "source", count: 1 } },
      ],
    });
    for (const simulation of [setup, timeline]) {
      expect(scalingDownload({ ...fixed(), simulations: [neither, simulation] })).toBeInstanceOf(Promise);
      // The simulations as the canvas has them count, whatever the diagram carries.
      expect(scalingDownload(fixed(), [simulation])).toBeInstanceOf(Promise);
    }
    expect(scalingDownload({ ...fixed(), simulations: [neither] })).toBeUndefined();
  });

  it("nothing, once they're here", () => {
    expect(scalingDownload(autoscalingFixture())).toBeUndefined();
  });

  it("a run that scales can't start without them, rather than play differently", () => {
    installScalingRuntime(undefined);
    expect(() => createEngine({ seed: 1 }).load(autoscalingFixture())).toThrow("Scaling runtime must be loaded");
    const fixedRun = createEngine({ seed: 1 });
    fixedRun.load(fixed());
    fixedRun.setTraffic(true);
    fixedRun.step(20_000);
    expect(fixedRun.snapshot().nodes.worker.processed).toBeGreaterThan(0);
  });
});
