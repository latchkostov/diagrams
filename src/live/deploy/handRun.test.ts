import { afterEach, beforeAll, describe, expect, it } from "vitest";
import data from "../../examples/bad-release.json";
import type { DeployFault } from "../../model/faults";
import type { DiagramFile, Simulation } from "../../model/types";
import type { SimEvent } from "../../sim/types";
import { loadScaling } from "../../sim/scalingBridge";
import { createSimulationRun } from "../../sim/simulation";
import { LiveController } from "../controller";
import { compareStrategies } from "./compare";
import { AFTER_MS, ownNumbers, replayByHand, toldBefore } from "./handRun";
import { playInSlices } from "./replay";

const shop = data as DiagramFile;
let controller: LiveController;
beforeAll(() => loadScaling());
afterEach(() => controller?.dispose());

const never = () => false;
const bad: DeployFault = { kind: "deploy", node: "checkout", strategy: "canary", rate: 0.5, rollbackAt: 5 };
const slow: DeployFault = { kind: "deploy", node: "checkout", strategy: "canary", factor: 5, rollbackSlower: 1.5 };

/** Free play with traffic on: `acts` at their times, played to `until` in steps like a screen's. */
function play(acts: Record<number, (c: LiveController) => void>, until: number, diagram = shop) {
  controller = new LiveController(diagram);
  controller.setTraffic(true);
  for (let t = 0; t < until; t += 100) {
    acts[t]?.(controller);
    controller.advanceTo((t + 100) / 10);
  }
  controller.publish();
  const rollout = controller.getState().snapshot.nodes.checkout.rollout!;
  return { rollout, context: controller.verificationContext() };
}
async function report({ rollout, context }: ReturnType<typeof play>, fault: DeployFault) {
  const replay = replayByHand(context, { fault, startMs: rollout.startedAt }, { remaining: 1e6 });
  expect(await playInSlices(replay, rollout.endedAt! + AFTER_MS, never)).toBe(true);
  return replay.report()!;
}

describe("a deployment made by hand", () => {
  it("is told as it was seen, whatever else was done before and meanwhile", async () => {
    const played = play(
      {
        1000: (c) => c.setFault({ kind: "slow", node: "orders-db", factor: 5 }),
        3000: (c) => c.setFault({ kind: "slow", node: "orders-db", factor: 1 }),
        4000: (c) => c.setFault(slow),
        5000: (c) => c.inject("shoppers", 20),
      },
      16_000,
    );
    const { rollout } = played;
    expect(rollout).toMatchObject({ phase: "undone", cause: "slow" });
    const window = await report(played, slow);
    expect(window).toMatchObject({ fault: slow, startMs: 4000, endMs: rollout.endedAt, callers: [] });
    expect(window.deploy).toMatchObject({
      served: rollout.served,
      failed: rollout.failed,
      cause: "slow",
      slower: rollout.slower,
      noticedMs: rollout.noticedAt,
      undoneMs: rollout.undoneAt,
    });
  });

  it("has the report the same deployment has in a saved simulation", async () => {
    const played = play({ 5000: (c) => c.setFault(bad) }, 16_000);
    const window = await report(played, bad);
    const saved: Simulation = {
      id: "s",
      title: "",
      seed: played.context.origin.simulation.seed,
      scale: 1,
      durationMs: 15_600,
      traffic: [],
      timeline: [{ atMs: 5000, action: { do: "fault", fault: bad } }],
    };
    const run = createSimulationRun(shop, saved);
    run.engine.setTraffic(true);
    for (let i = 0; i < 2000 && !run.state().done; i++) run.step(10);
    const [drill] = run.state().drills!;
    expect(window.deploy).toEqual({ ...drill.deploy, elsewhere: window.deploy!.elsewhere });
    for (const key of ["lost", "endMs", "p95Before", "p95During"] as const) expect(window[key], key).toBe(drill[key]);
    expect(window.callers).toEqual(["shoppers"]);
  });

  it("counts what the engine's own events say", async () => {
    const seen = new Map<string, SimEvent>();
    const played = play(
      Object.fromEntries(
        Array.from({ length: 200 }, (_, i) => [
          i * 100,
          (c: LiveController) => {
            if (i === 50) c.setFault({ ...bad, strategy: "rolling" });
            for (const e of c["engine"].snapshot().events) seen.set(`${e.time}:${e.messageId}:${e.text}`, e);
          },
        ]),
      ),
      20_000,
    );
    const { deploy } = await report(played, { ...bad, strategy: "rolling" });
    const failures = [...seen.values()].filter((e) => e.nodeId === "checkout" && e.kind === "fail");
    expect(failures.length).toBeGreaterThan(20);
    expect(deploy!.failedAll).toBe(failures.length);
  });

  it("is compared with the other strategies, all played for as long", async () => {
    const played = play({ 5000: (c) => c.setFault(bad) }, 14_000);
    const window = await report(played, bad);
    const compared = await compareStrategies(played.context, window, never);
    expect(compared!.forMs).toBeGreaterThan(9000);
    const by = Object.fromEntries(compared!.rows.map((row) => [row.strategy, row]));
    expect(Object.keys(by)).toEqual(["rolling", "canary", "blue-green", "all-at-once"]);
    expect(by.canary).toEqual({
      strategy: "canary",
      met: window.deploy!.served,
      failed: window.deploy!.failedAll,
      gaveUp: 0,
      undoneMs: window.deploy!.undoneMs! - 5000,
    });
    expect(by["all-at-once"].failed).toBeGreaterThan(by.rolling.failed);
  });

  it("has a report of its own when a version that had stayed is rolled back by hand later", async () => {
    const stays: DeployFault = { kind: "deploy", node: "checkout", strategy: "rolling", rate: 0.5, startMs: 500 };
    const act = (c: LiveController) => c.setFault(stays);
    const out = play({ 3000: act }, 12_000);
    expect(out.rollout).toMatchObject({ phase: "done", bad: true });
    expect((await report(out, stays)).deploy).toMatchObject({ outMs: out.rollout.endedAt });
    controller.dispose();
    const undone = play(
      { 3000: act, 12_000: (c) => c.setFault({ kind: "deploy", node: "checkout", strategy: "undo" }) },
      25_000,
    );
    expect(undone.rollout).toMatchObject({ phase: "undone", startedAt: out.rollout.startedAt });
    expect(undone.rollout.endedAt).toBeGreaterThan(out.rollout.endedAt!);
    const { deploy } = await report(undone, stays);
    expect(deploy).toMatchObject({ undoneMs: undone.rollout.undoneAt, served: undone.rollout.served });
  });

  it("agrees with the component's own numbers, which do for a run that is too long", async () => {
    for (const fault of [bad, slow]) {
      const played = play({ 5000: (c) => c.setFault(fault) }, 16_000);
      const own = ownNumbers({ fault, startMs: 5000 }, played.rollout);
      expect((await report(played, fault)).deploy).toMatchObject(own.deploy!);
      controller.dispose();
    }
  });

  it("reports the last of two that started at one moment, with the response times it had", async () => {
    // Nothing old runs beside it: only the times from before tell that it is slow.
    const last: DeployFault = { ...slow, strategy: "all-at-once", startMs: 500, watchMs: 4000 };
    const both = (c: LiveController) => (c.setFault(bad), c.setFault(last));
    const played = play({ 3000: both }, 15_000);
    expect(played.rollout).toMatchObject({ phase: "undone", cause: "slow", strategy: "all-at-once" });
    const window = await report(played, last);
    expect(window.fault).toEqual(last);
    expect(window.deploy).toMatchObject(ownNumbers({ fault: last, startMs: 3000 }, played.rollout).deploy!);
    // Compared, it is this one that goes out another way.
    const { rows } = (await compareStrategies(played.context, window, never))!;
    expect(rows.find((r) => r.strategy === "all-at-once")).toMatchObject({ cause: "slow", met: window.deploy!.served });
    expect(rows.every((r) => r.cause === "slow")).toBe(true);
  });

  it.each([0, 200])("is told as it was seen beside another one that starts %i ms later", async (later) => {
    const steps = [5, 25, 50];
    const first: DeployFault = { kind: "deploy", node: "checkout", strategy: "canary", steps, startMs: 500 };
    // Nothing of its old version is left to compare it with: only its times from before the first one.
    const second: DeployFault = { kind: "deploy", node: "stock", strategy: "all-at-once", factor: 5, startMs: 500 };
    const faults = [
      { ...first, watchMs: 3000 },
      { ...second, rollbackSlower: 1.5, watchMs: 3000 },
    ];
    const acts: Parameters<typeof play>[0] = later
      ? { 4000: (c: LiveController) => c.setFault(faults[0]), 4200: (c: LiveController) => c.setFault(faults[1]) }
      : { 4000: (c: LiveController) => faults.forEach((f) => c.setFault(f)) };
    const { context } = play(acts, 30_000);
    const { nodes } = controller.getState().snapshot;
    expect(nodes.stock.rollout).toMatchObject({ phase: "undone", cause: "slow" });
    for (const fault of faults) {
      const rollout = nodes[fault.node].rollout!;
      const window = await report({ context, rollout }, fault);
      // Live goes on counting what a version that is out serves. Its report stops there.
      const { served: _, ...seen } = ownNumbers({ fault, startMs: rollout.startedAt }, rollout).deploy!;
      expect(window.deploy).toMatchObject(seen);
      expect(window.endMs).toBe(rollout.endedAt);
      // What the callers lost meanwhile is the same story, whichever of the two is played again.
      const both = replayByHand(context, { fault, startMs: rollout.startedAt }, { remaining: 1e6 });
      both.play(30_000, () => true);
      for (const { node } of faults) expect(both.endedAt(node)).toBe(nodes[node].rollout!.endedAt);
    }
  });

  it("has its callers' times since it started, not since the run did", async () => {
    const fine: DeployFault = { kind: "deploy", node: "checkout", strategy: "rolling", startMs: 500, watchMs: 1000 };
    const played = play(
      {
        0: (c) => c.setFault({ kind: "slow", node: "checkout", factor: 10 }),
        4000: (c) => c.setFault({ kind: "slow", node: "checkout", factor: 1 }),
        6000: (c) => c.setFault(fine),
      },
      20_000,
    );
    const window = await report(played, fine);
    expect(window.p95Before).toBeGreaterThan(250);
    expect(window.p95During).toBeLessThan(200);
  });

  it("was told before when a version that was fine is rolled back later", async () => {
    const fine: DeployFault = { kind: "deploy", node: "checkout", strategy: "rolling", startMs: 500, watchMs: 1000 };
    const start = (c: LiveController) => c.setFault(fine);
    const undo = (c: LiveController) => c.setFault({ kind: "deploy", node: "checkout", strategy: "undo" });
    const out = play({ 1000: start }, 9000);
    expect(toldBefore(await report(out, fine), out.rollout.endedAt!)).toBe(false);
    controller.dispose();
    const later = play({ 1000: start, 10_000: undo }, 16_000);
    expect(later.rollout.phase).toBe("undone");
    expect(toldBefore(await report(later, fine), later.rollout.endedAt!)).toBe(true);
    controller.dispose();
    // While it goes out, that is its story.
    const meanwhile = play({ 1000: start, 2000: undo }, 9000);
    expect(meanwhile.rollout.phase).toBe("undone");
    const window = await report(meanwhile, fine);
    expect(window.deploy!.undoneMs).toBe(meanwhile.rollout.undoneAt);
    expect(toldBefore(window, meanwhile.rollout.endedAt!)).toBe(false);
  });

  it.each([{}, { rate: 0.01 }])("is compared to its own end, however long it took: %j", async (bad) => {
    const steps = [10, 20, 30, 40, 50, 60, 70, 80, 90];
    const long: DeployFault = { kind: "deploy", node: "checkout", strategy: "canary", steps, startMs: 1000 };
    const fault = { ...long, ...bad, watchMs: 10_000 };
    const played = play({ 1000: (c) => c.setFault(fault) }, 102_000);
    expect(played.rollout).toMatchObject({ phase: "done" });
    expect(played.rollout.endedAt! - 1000).toBeGreaterThan(90_000);
    const window = await report(played, fault);
    const compared = (await compareStrategies(played.context, window, never))!;
    expect(compared.forMs).toBeGreaterThanOrEqual(played.rollout.endedAt! - 1000);
    // A bad version that stayed goes on having requests until the moment all of them are read.
    const { met } = compared.rows.find((r) => r.strategy === "canary" && !r.oneStep)!;
    const { served } = window.deploy!;
    if (bad.rate) expect(met).toBeGreaterThanOrEqual(served);
    else expect(met).toBe(served);
  });

  it("isn't played again when that would take too many messages, and stops when nobody wants it any more", async () => {
    const { context, rollout } = play({ 5000: (c) => c.setFault(bad) }, 14_000);
    const at = { fault: bad, startMs: rollout.startedAt };
    await expect(playInSlices(replayByHand(context, at, { remaining: 100 }), 20_000, never)).rejects.toThrow();
    expect(await playInSlices(replayByHand(context, at, { remaining: 1e6 }), 600_000, () => true)).toBe(false);
  });
});

describe("a slow version compared", () => {
  const simulation = (fault: DeployFault): Simulation => ({
    ...shop.simulations![0],
    timeline: [{ atMs: 5000, action: { do: "fault", fault } }],
  });
  const compared = async (fault: DeployFault, diagram = shop) => {
    controller = new LiveController(diagram);
    controller.selectSimulation(simulation(fault));
    controller.seek(30_000);
    const [window] = controller.getState().run!.drills!;
    return { window, rows: (await compareStrategies(controller.verificationContext(), window, never))!.rows };
  };

  it("has the canary with one step beside the one with several", async () => {
    const steps = [5, 25, 50];
    const { window, rows } = await compared({ ...slow, steps });
    expect(rows.map((r) => [r.strategy, r.oneStep])).toEqual([
      ["rolling", undefined],
      ["canary", undefined],
      ["canary", true],
      ["blue-green", undefined],
      ["all-at-once", undefined],
    ]);
    expect(rows[1].met).toBe(window.deploy!.served);
    expect(rows.every((r) => r.cause === "slow")).toBe(true);
    // 60 orders a second. One step: a tenth of them for five seconds, by hand 30.
    expect(Math.abs(rows[2].met - 30)).toBeLessThanOrEqual(3);
    // Blue-green gives it every order for those five seconds.
    expect(Math.abs(rows[3].met - 300)).toBeLessThanOrEqual(30);
  });

  it("counts the callers that gave up on it", async () => {
    const impatient = structuredClone(shop);
    impatient.edges[0].props!.caller = { wait: "blocking", deadlineMs: 200 };
    const { rows } = await compared(slow, impatient);
    const by = Object.fromEntries(rows.map((row) => [row.strategy, row]));
    expect(by.canary.failed).toBe(0);
    expect(by["blue-green"].gaveUp).toBeGreaterThan(5 * by.canary.gaveUp);
  });
});
