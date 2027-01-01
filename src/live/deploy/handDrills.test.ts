import { afterEach, beforeAll, describe, expect, it } from "vitest";
import data from "../../examples/bad-release.json";
import type { DeployFault } from "../../model/faults";
import type { DiagramFile, Simulation } from "../../model/types";
import { loadScaling } from "../../sim/scalingBridge";
import { LiveController } from "../controller";
import { compareStrategies } from "./compare";
import { drillsByHand } from "./handDrills";

const shop = data as DiagramFile;
let controller: LiveController;
beforeAll(() => loadScaling());
afterEach(() => controller?.dispose());

const never = () => false;
const quiet: Simulation = {
  id: "quiet",
  title: "Quiet",
  scale: 1,
  durationMs: 20_000,
  traffic: [{ id: "load", node: "shoppers", shape: { kind: "constant", ratePerSec: 60, durationMs: 20_000 } }],
};
const outage: Simulation = {
  ...quiet,
  id: "outage",
  timeline: [
    {
      atMs: 4000,
      action: { do: "fault", fault: { kind: "node", node: "stock", down: true }, drill: "dependency-outage" },
    },
    { atMs: 12_000, action: { do: "fault", fault: { kind: "node", node: "stock", down: false } } },
  ],
};

/** A saved simulation to its end, with `acts` at their times, in steps like a screen's. */
function play(simulation: Simulation, acts: Record<number, (c: LiveController) => void> = {}, diagram = shop) {
  controller = new LiveController({ ...diagram, simulations: [simulation] });
  controller.selectSimulation(simulation);
  controller.setPlaying(true);
  for (let t = 0; !controller.getState().run!.done; t += 100) {
    acts[t]?.(controller);
    controller.advanceTo((t + 100) / 10);
    controller.publish();
  }
  return controller;
}
const told = async (c: LiveController) => (await drillsByHand(c.verificationContext(), never))!;

describe("what was done by hand in a saved simulation", () => {
  it.each([outage, ...shop.simulations!])("leaves the report of a run nobody touched as it is: $id", async (sim) => {
    const own = play(sim).getState().run!.drills;
    expect(own!.length).toBeGreaterThan(0);
    expect(await told(controller)).toEqual(own);
  });

  it("has a window for a component taken down and restored, and none of its times", async () => {
    const c = play(quiet, {
      5000: (c) => c.setNodeStatus("stock", "down"),
      9000: (c) => c.setNodeStatus("stock", "up"),
    });
    expect(c.getState().run!.drills).toBeUndefined();
    const windows = await told(c);
    expect(windows).toHaveLength(1);
    const [window] = windows;
    expect(window).toMatchObject({
      fault: { kind: "node", node: "stock", down: true },
      startMs: 5000,
      endMs: 9000,
      callers: ["checkout"],
      recoveredMs: expect.any(Number),
    });
    expect(window.lost).toBeGreaterThan(50);
    expect(window.p95During).toBeUndefined();
  });

  it("has the window a timeline with the same fault has", async () => {
    const slow = { kind: "slow" as const, node: "checkout", factor: 5 as const };
    const fine = { ...slow, factor: 1 as const };
    const c = play(quiet, { 5000: (c) => c.setFault(slow), 9000: (c) => c.setFault(fine) });
    const [window] = await told(c);
    c.dispose();
    const scripted = play({
      ...quiet,
      timeline: [
        { atMs: 5000, action: { do: "fault", fault: slow } },
        { atMs: 9000, action: { do: "fault", fault: fine } },
      ],
    }).getState().run!.drills![0];
    expect(window.p95During).toBeGreaterThan(window.p95Before!);
    expect({ ...window, drill: undefined }).toEqual({ ...scripted, drill: undefined });
  });

  it("ends the timeline's window where it was restored by hand, and tells both", async () => {
    const c = play(outage, {
      6000: (c) => c.setFault({ kind: "node", node: "stock", down: false }),
      8000: (c) => c.setFault({ kind: "fail", node: "orders-db", rate: 0.5 }),
    });
    const windows = await told(c);
    expect(windows.map(({ fault, drill, startMs, endMs }) => [fault.kind, drill, startMs, endMs])).toEqual([
      ["node", "dependency-outage", 4000, 6000],
      ["fail", undefined, 8000, undefined],
    ]);
  });

  it("forgets what was done after the moment somebody went back to", async () => {
    const c = play(quiet, { 5000: (c) => c.setNodeStatus("stock", "down") });
    c.seek(3000);
    c.seek(20_000);
    expect(c.getState().run!.done).toBe(true);
    expect(await told(c)).toEqual([]);
  });

  it("tells a deployment by hand, and compares it in the same simulation", async () => {
    const bad: DeployFault = { kind: "deploy", node: "checkout", strategy: "rolling", rate: 0.5, rollbackAt: 5 };
    const c = play(quiet, { 5000: (c) => c.setFault({ ...bad, startMs: 500, watchMs: 1000 }) });
    const rollout = c.getState().snapshot.nodes.checkout.rollout!;
    const [window] = await told(c);
    expect(window).toMatchObject({
      startMs: 5000,
      endMs: rollout.endedAt,
      deploy: { failed: rollout.failed, served: rollout.served, undoneMs: rollout.undoneAt },
    });
    const { rows, forMs } = (await compareStrategies(c.verificationContext(), window, never))!;
    expect(forMs).toBeUndefined();
    expect(rows.map((r) => r.strategy)).toEqual(["rolling", "canary", "blue-green", "all-at-once"]);
    expect(rows[0]).toMatchObject({ met: window.deploy!.served, failed: window.deploy!.failedAll });
    expect(rows[1].failed).toBeLessThan(rows[3].failed);
  });

  const down = (c: LiveController) => c.setNodeStatus("stock", "down");
  const at = (atMs: number, action: NonNullable<Simulation["timeline"]>[number]["action"]) => ({ atMs, action });
  const spans = async (c: LiveController) => (await told(c)).map((w) => [w.fault.kind, w.startMs, w.endMs]);

  it("keeps a component's outage open for as long as anything holds it down", async () => {
    // Taken down by hand before the timeline's outage, which ends and leaves it down.
    expect(await spans(play(outage, { 2000: down }))).toEqual([["node", 2000, undefined]]);
    expect(controller.getState().snapshot.nodes.stock.status).toBe("down");
  });

  it("leaves a component down that is drawn so, when the timeline's outage of it ends", async () => {
    const drawnDown = {
      ...shop,
      nodes: shop.nodes.map((n) => (n.id === "stock" ? { ...n, props: { ...n.props, status: "down" } } : n)),
    };
    const c = play(outage, { 1000: (c) => c.setFault({ kind: "slow", node: "checkout", factor: 2 }) }, drawnDown);
    expect(c.getState().snapshot.nodes.stock.status).toBe("down");
    expect(await spans(c)).toEqual([
      ["slow", 1000, undefined],
      ["node", 4000, undefined],
    ]);
    c.dispose();
    // The simulation's own word goes first, as in the engine.
    const up: Simulation = { ...outage, setup: { status: { stock: "up" } } };
    const other = play(up, { 1000: (c) => c.setFault({ kind: "slow", node: "checkout", factor: 2 }) }, drawnDown);
    expect(other.getState().snapshot.nodes.stock.status).toBe("up");
    expect((await spans(other))[1]).toEqual(["node", 4000, 12_000]);
  });

  it("ends an outage by hand with whatever brings the component back", async () => {
    const status: Simulation = { ...quiet, timeline: [at(8000, { do: "status", node: "stock", status: "up" })] };
    expect(await spans(play(status, { 2000: down }))).toEqual([["node", 2000, 8000]]);
    controller.dispose();
    // An edit of the diagram that says it is up.
    const own = (value: string): DiagramFile => ({
      ...shop,
      simulations: [quiet],
      nodes: shop.nodes.map((n) => (n.id === "stock" ? { ...n, props: { ...n.props, status: value } } : n)),
    });
    const edited = play(quiet, {
      2000: (c) => c.updateDiagram(own("down")),
      8000: (c) => c.updateDiagram(own("up")),
    });
    expect(edited.verificationContext().controls.map((c) => c.op.kind)).toEqual(["configuration", "configuration"]);
    expect(await spans(edited)).toEqual([["node", 2000, 8000]]);
  });

  it("doesn't take a pause during an outage for its end", async () => {
    const c = play(outage, { 6000: (c) => c.setNodeStatus("stock", "paused") });
    expect(await spans(c)).toEqual([["node", 4000, 12_000]]);
  });

  it("has nothing for what was set and ended while paused", async () => {
    const c = play(quiet, {
      4000: (c) => {
        c.setFault({ kind: "slow", node: "checkout", factor: 5 });
        c.setFault({ kind: "slow", node: "checkout", factor: 1 });
        c.setNodeStatus("stock", "down");
        c.setNodeStatus("stock", "up");
      },
    });
    expect(c.verificationContext().controls).toHaveLength(4);
    expect(await told(c)).toEqual([]);
  });

  it.each(["rolling", "all-at-once", "canary", "blue-green"] as const)(
    "has nothing for a deployment undone before it did anything: %s",
    async (strategy) => {
      const c = play(quiet, {
        4000: (c) => {
          c.setFault({ kind: "deploy", node: "checkout", strategy, rate: 0.5 });
          c.setFault({ kind: "deploy", node: "checkout", strategy: "undo" });
        },
      });
      expect(c.getState().snapshot.nodes.checkout.rollout).toMatchObject({
        phase: "undone",
        startedAt: 4000,
        endedAt: 4000,
      });
      expect(await told(c)).toEqual([]);
    },
  );

  it("isn't changed by a fault that changes nothing", async () => {
    const slow = { kind: "slow" as const, node: "stock", factor: 5 as const };
    const bad: DeployFault = { kind: "deploy", node: "checkout", strategy: "rolling", rate: 0.5, rollbackAt: 5 };
    const first = { 1000: (c: LiveController) => c.setFault(slow), 3000: (c: LiveController) => c.setFault(bad) };
    const { endedAt } = play(quiet, first).getState().snapshot.nodes.checkout.rollout!;
    const own = await told(controller);
    expect(own[1].recoveredMs).toEqual(expect.any(Number));
    controller.dispose();
    const after = 100 * Math.ceil(endedAt! / 100) + 100;
    const again = play(quiet, {
      ...first,
      [after]: (c) => {
        c.setFault(slow);
        c.setFault({ kind: "fail", node: "stock", rate: 0 });
        c.setFault({ kind: "slow", node: "gone", factor: 5 });
      },
    });
    expect(again.verificationContext().controls).toHaveLength(5);
    expect(await told(again)).toEqual(own);
    again.dispose();
    // Nor is the report Live makes itself, of a timeline that says a thing twice.
    const twice = (more: boolean): Simulation => ({
      ...quiet,
      timeline: [
        at(1000, { do: "fault", fault: slow }),
        at(3000, { do: "fault", fault: bad }),
        ...(more ? [at(after, { do: "fault", fault: slow })] : []),
      ],
    });
    const once = play(twice(false)).getState().run!.drills;
    controller.dispose();
    expect(play(twice(true)).getState().run!.drills).toEqual(once);
  });

  const quick: DeployFault = { kind: "deploy", node: "checkout", strategy: "rolling", startMs: 500, watchMs: 1000 };
  it("has a deployment end before what was done on the tick it ended", async () => {
    const alone = play(quiet, { 2000: (c) => c.setFault(quick) });
    const { endedAt } = alone.getState().snapshot.nodes.checkout.rollout!;
    const [own] = await told(alone);
    alone.dispose();
    for (const next of [quick, { kind: "slow", node: "checkout", factor: 5 } as const]) {
      const c = new LiveController({ ...shop, simulations: [quiet] });
      controller = c;
      c.selectSimulation(quiet);
      c.setPlaying(true);
      c.advanceTo(200);
      c.setFault(quick);
      c.advanceTo(endedAt! / 10);
      c.setFault(next);
      c.seek(20_000);
      const [first, second] = await told(c);
      expect(first).toMatchObject({ startMs: 2000, endMs: endedAt, deploy: { outMs: endedAt } });
      expect(first.deploy!.replaced).toBeUndefined();
      expect(first.deploy!.served).toBe(own.deploy!.served);
      expect(second).toMatchObject({ startMs: endedAt, fault: { kind: next.kind } });
      c.dispose();
    }
  });

  it("compares the timeline's deployment that another by hand replaced", async () => {
    const bad: DeployFault = { kind: "deploy", node: "checkout", strategy: "rolling", rate: 0.5, startMs: 2000 };
    const scripted: Simulation = { ...quiet, timeline: [at(4000, { do: "fault", fault: bad })] };
    const c = play(scripted, { 6200: (c) => c.setFault({ ...quick, strategy: "all-at-once" }) });
    const [first] = await told(c);
    expect(first).toMatchObject({ startMs: 4000, endMs: 6200, deploy: { replaced: true } });
    const { rows } = (await compareStrategies(c.verificationContext(), first, never))!;
    expect(rows[0]).toMatchObject({
      strategy: "rolling",
      met: first.deploy!.served,
      failed: first.deploy!.failedAll,
    });
    // Cut short as it was, and still the worst way for it to go out.
    expect(rows.at(-1)!.failed).toBeGreaterThan(rows[0].failed);
  });

  it("gives up when the run is too big, or when nobody waits for it", async () => {
    const context = play(quiet, { 5000: (c) => c.setNodeStatus("stock", "down") }).verificationContext();
    expect(await drillsByHand(context, never, { remaining: 100 })).toBeUndefined();
    expect(await drillsByHand(context, () => true)).toBeUndefined();
  });
});
