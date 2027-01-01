import { afterEach, beforeAll, expect, it } from "vitest";
import data from "../../examples/bad-release.json";
import { prng } from "../../lab/generators";
import { faultActive, faultKey } from "../../model/faultRuntime";
import type { Fault } from "../../model/faults";
import type { DiagramFile, Simulation } from "../../model/types";
import type { RolloutReadout } from "../../sim/rollout";
import { loadScaling } from "../../sim/scalingBridge";
import type { NodeStatus } from "../../sim/types";
import { LiveController } from "../controller";
import { drillsByHand } from "./handDrills";

// Whatever the timeline and somebody did, the report's windows are what Live's own engine went through, tick by tick.

let controller: LiveController;
beforeAll(() => loadScaling());
afterEach(() => controller?.dispose());

const shop = data as DiagramFile;
const END = 6000;
type Act = { at: number } & ({ fault: Fault } | { node: string; status: NodeStatus });
interface Span {
  key: string;
  startMs: number;
  endMs?: number;
}

/** Random faults and statuses, several on one tick at times, as hands that find the same moment do. */
function acts(random: () => number, count: number, byHand: boolean): Act[] {
  const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)];
  return Array.from({ length: count }, (): Act => {
    const at = 10 * Math.floor(random() * 11) * 50 + pick([0, 0, 10]);
    const node = pick(["checkout", "stock"]);
    return pick<() => Act>([
      () => ({ at, fault: { kind: "node", node, down: random() < 0.6 } }),
      () => ({ at, fault: { kind: "slow", node, factor: pick([1, 2, 5] as const) } }),
      () => ({ at, fault: { kind: "fail", node, rate: pick([0, 0.5] as const) } }),
      () => ({ at, fault: { kind: "link", edge: "reserve", cut: random() < 0.6 } }),
      () => ({
        at,
        fault: {
          kind: "deploy",
          node,
          strategy: pick(["rolling", "all-at-once"] as const),
          startMs: 200,
          watchMs: 500,
          ...pick([{}, { rate: 0.5 }, { rate: 0.5, rollbackAt: 5 }] as const),
        },
      }),
      () => ({ at, fault: { kind: "deploy", node, strategy: "undo" } }),
      // A timeline that takes something down by its status is no drill, so it has no window.
      () => ({
        at,
        node,
        status: byHand ? pick(["down", "down", "up", "paused"] as const) : pick(["up", "paused"] as const),
      }),
    ])();
  }).sort((a, b) => a.at - b.at);
}

it.each(Array.from({ length: 24 }, (_, i) => i + 1))("tells what the engine went through: %i", async (seed) => {
  const random = prng(seed);
  const scripted = acts(random, 4, false);
  const timeline = scripted.map(({ at, ...act }) => ({
    atMs: at,
    action: "fault" in act ? { do: "fault" as const, fault: act.fault } : { do: "status" as const, ...act },
  }));
  const simulation: Simulation = {
    id: "random",
    title: "Random",
    scale: 1,
    seed,
    durationMs: END,
    traffic: [{ id: "load", node: "shoppers", shape: { kind: "constant", ratePerSec: 20, durationMs: END } }],
    timeline: [...timeline, { atMs: 1500, action: { do: "note", text: "Wait", pause: true } }],
  };
  const hands = acts(random, 6, true);
  controller = new LiveController({ ...shop, simulations: [simulation] });
  controller.selectSimulation(simulation);
  controller.setPlaying(true);
  const { engine } = controller as unknown as { engine: LiveController["engine"] };

  /** What holds now, as the engine has it. */
  const spans: Span[] = [];
  const open = new Map<string, Span>();
  const deploys = new Map<string, RolloutReadout>();
  const look = (now: number) => {
    const { nodes, faults = [] } = engine.snapshot();
    const on = new Set<string>();
    for (const fault of faults)
      if (faultActive(fault) && fault.kind !== "deploy" && fault.kind !== "node") on.add(faultKey(fault));
    for (const [node, { status }] of Object.entries(nodes)) {
      const r = engine.deployment(node);
      // While nothing runs but for the version that is on its way, it is the deployment's doing.
      if (status === "down" && !r?.gap) on.add(faultKey({ kind: "node", node, down: true }));
      const before = r && deploys.get(`${node}:${r.startedAt}`);
      // What a version does once it is out and fine is no longer the deployment's. One that was undone had requests in hand.
      if (r && (before?.phase !== "done" || before.bad)) deploys.set(`${node}:${r.startedAt}`, { ...r });
    }
    for (const [key, span] of open)
      if (!on.has(key)) {
        span.endMs = now;
        open.delete(key);
      }
    for (const key of on)
      if (!open.has(key)) {
        const span = { key, startMs: now };
        spans.push(span);
        open.set(key, span);
      }
  };
  for (let now = 0; ; now += 10) {
    controller.advanceTo(now / 10);
    look(now);
    controller.publish();
    if (controller.getState().run!.done) break;
    for (const act of hands)
      if (act.at === now) {
        if ("fault" in act) controller.setFault(act.fault);
        else controller.setNodeStatus(act.node, act.status);
      }
    // Somebody continues after what they did at the pausing note.
    if (controller.getState().run!.waiting) controller.resume();
    look(now);
  }

  const windows = (await drillsByHand(controller.verificationContext(), () => false))!;
  const told = windows
    .filter((w) => w.fault.kind !== "deploy")
    .map(({ fault, startMs, endMs }) => ({ key: faultKey(fault), startMs, endMs }));
  // Ended and begun again on one tick may be told as two, and is nothing the engine went through.
  const inOrder = (list: Span[]) => {
    const joined: Span[] = [];
    for (const span of [...list].sort((a, b) => a.startMs - b.startMs)) {
      if (span.startMs === span.endMs) continue;
      const before = joined.find((s) => s.key === span.key && s.endMs === span.startMs);
      if (before) before.endMs = span.endMs;
      else joined.push({ ...span });
    }
    return joined.map((s) => `${s.startMs}-${s.endMs ?? ""} ${s.key}`).sort();
  };
  expect(inOrder(told)).toEqual(inOrder(spans));

  const versions = windows.filter((w) => w.deploy);
  expect(versions.map((w) => `${(w.fault as { node: string }).node}:${w.startMs}`).sort()).toEqual(
    [...deploys.keys()].sort(),
  );
  for (const window of versions) {
    const seen = deploys.get(`${(window.fault as { node: string }).node}:${window.startMs}`)!;
    if (window.deploy!.replaced) continue;
    expect(window.endMs).toBe(seen.bad ? undefined : seen.endedAt);
    // What fails after the next fault was set is that one's, or nobody can tell.
    const cut = [...scripted, ...hands].some(
      (act) => "fault" in act && faultActive(act.fault) && act.at >= (window.endMs ?? Infinity),
    );
    for (const count of ["served", "failed"] as const)
      if (cut) expect(window.deploy![count]).toBeLessThanOrEqual(seen[count]);
      else expect(window.deploy![count]).toBe(seen[count]);
    expect(window.deploy!.undoneMs).toBe(seen.undoneAt);
  }
});
