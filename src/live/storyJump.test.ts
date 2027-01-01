import { beforeAll, describe, expect, it } from "vitest";
import { faultDrillFixture } from "../lab/faultDrillFixture";
import type { Simulation } from "../model/types";
import { loadScaling } from "../sim/scalingBridge";
import type { LiveOpKind } from "./controlLog";
import { LiveController } from "./controller";
import { jumpable, touched } from "./storyJump";

// One rule: a line is a button only in a run that nobody touched. Every control of Live against it.

beforeAll(() => loadScaling());
const simulation: Simulation = {
  id: "run",
  title: "Run",
  seed: 7,
  scale: 1,
  durationMs: 4000,
  traffic: [{ id: "load", node: "caller", shape: { kind: "constant", ratePerSec: 5, durationMs: 4000 } }],
  timeline: [
    { atMs: 1000, action: { do: "fault", fault: { kind: "node", node: "worker", down: true } } },
    { atMs: 1000, action: { do: "note", text: "Look", pause: true } },
  ],
};
const diagram = { ...faultDrillFixture(), simulations: [simulation] };
const edited = (props: Record<string, unknown>) => ({
  ...diagram,
  nodes: diagram.nodes.map((n) => (n.id === "worker" ? { ...n, props: { ...n.props, ...props } } : n)),
});
const line = { atMs: 1000, kind: "status", node: "worker", status: "down" } as const;

/** Each kind of thing that can be done, and whether it leaves the run as it is. Nothing joins a saved simulation. */
const CONTROLS: Record<Exclude<LiveOpKind, "extend">, [leaves: boolean, act: (c: LiveController) => void]> = {
  play: [true, (c) => c.setPlaying(true)],
  speed: [true, (c) => c.setSpeed(4)],
  step: [true, (c) => c.step(250)],
  seek: [true, (c) => c.seek(300)],
  resume: [true, (c) => (c.seek(1000), c.resume())],
  restart: [true, (c) => c.restart()],
  select: [true, (c) => c.selectSimulation({ ...simulation, seed: 8 })],
  reload: [
    true,
    (c) =>
      c.updateDiagram({
        ...diagram,
        nodes: [...diagram.nodes, { id: "extra", stencil: "generic.service", label: "Extra", x: 0, y: 900 }],
      }),
  ],
  inputs: [false, (c) => c.setInputs({ ...c.getState().inputs, traffic: 2 })],
  base: [false, (c) => c.setBase({ ...simulation, multipliers: { traffic: 2 } })],
  commit: [false, (c) => c.commitInputs({ ...simulation, multipliers: { traffic: 2 } })],
  patch: [false, (c) => c.updateDiagram(edited({ latencyMs: 333 }))],
  traffic: [false, (c) => c.setTraffic(true)],
  inject: [false, (c) => c.inject("caller", 3)],
  injectSources: [false, (c) => c.injectAtSources(3)],
  sendOne: [false, (c) => c.sendOne("caller")],
  fault: [false, (c) => c.setFault({ kind: "slow", node: "worker", factor: 2 })],
  status: [false, (c) => c.setNodeStatus("worker", "up")],
  props: [false, (c) => c.setNodeProps("worker", { latencyMs: 5 })],
};

async function ended(act?: (c: LiveController) => void) {
  const c = new LiveController(diagram, { replayDelayMs: 0 });
  c.selectSimulation(simulation);
  const settled = () => expect.poll(() => c.busy).toBe(false);
  c.seek(500);
  const kinds: LiveOpKind[] = [];
  c.onOp((e) => kinds.push(e.op.kind));
  act?.(c);
  await settled();
  c.seek(4000);
  await settled();
  expect(c.getState().run!.done).toBe(true);
  return { c, kinds };
}

describe("a line is a button only in a run nobody touched", () => {
  it.each(Object.entries(CONTROLS))("%s", async (kind, [leaves, act]) => {
    const { c, kinds } = await ended(act);
    expect(kinds).toContain(kind);
    expect(touched(c)).toBe(!leaves);
    expect(jumpable(c)(line)).toBe(leaves);
    // Going back over it doesn't help while it is still in force, and is no change itself.
    c.seek(3900);
    c.seek(4000);
    expect(jumpable(c)(line)).toBe(leaves);
    c.dispose();
  });

  it("the traffic that was on when the run began is no touch, and switching it on and off again is one", async () => {
    const c = new LiveController(diagram, { replayDelayMs: 0 });
    c.setTraffic(true);
    c.selectSimulation(simulation);
    c.seek(4000);
    c.seek(2000);
    c.seek(4000);
    expect(jumpable(c)(line)).toBe(true);
    c.dispose();
    const twice = await ended((x) => {
      x.setTraffic(true);
      x.setTraffic(false);
    });
    expect(jumpable(twice.c)(line)).toBe(false);
  });

  it("a touch that was gone back over is gone, but not the traffic it left on", async () => {
    const after = async (act: (c: LiveController) => void) => {
      const c = new LiveController(diagram, { replayDelayMs: 0 });
      c.selectSimulation(simulation);
      c.seek(3000);
      act(c);
      c.seek(200);
      c.seek(4000);
      return jumpable(c)(line);
    };
    expect(await after((c) => c.setNodeStatus("worker", "up"))).toBe(true);
    expect(await after((c) => c.setTraffic(true))).toBe(false);
  });
});
