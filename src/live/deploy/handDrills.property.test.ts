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

/** With something that fails together: the components the shop's checkout needs. */
const shop: DiagramFile = {
  ...(data as DiagramFile),
  groups: [{ id: "zone", label: "Zone" }] as DiagramFile["groups"],
  nodes: (data as DiagramFile).nodes.map((n) => (["stock", "orders-db"].includes(n.id) ? { ...n, group: "zone" } : n)),
};
const END = 6000;
type Act = { at: number } & (
  | { fault: Fault }
  | { node: string; status: NodeStatus }
  /** An edit of the diagram: how the component is drawn. */
  | { node: string; drawn: NodeStatus }
);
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
      () => ({ at, fault: { kind: "boundary", boundary: "zone", down: random() < 0.6 } }),
      () => ({ at, node, status: pick(["down", "down", "up", "paused"] as const) }),
      () =>
        byHand
          ? { at, node, drawn: pick(["down", "up", "paused"] as const) }
          : { at, node, status: pick(["down", "up"] as const) },
    ])();
  }).sort((a, b) => a.at - b.at);
}

it.each(Array.from({ length: 24 }, (_, i) => i + 1))("tells what the engine went through: %i", async (seed) => {
  const random = prng(seed);
  // Each on a tick of its own, as what several did on one can't be told from how the engine is after it.
  const scripted = acts(random, 5, false).map((act, i) => ({ ...act, at: act.at + 20 * i }));
  const timeline = scripted.map(({ at, ...act }) => ({
    atMs: at,
    action:
      "fault" in act
        ? { do: "fault" as const, fault: act.fault }
        : { do: "status" as const, node: act.node, status: "status" in act ? act.status : act.drawn },
  }));
  const simulation: Simulation = {
    id: "random",
    title: "Random",
    scale: 1,
    seed,
    durationMs: END,
    traffic: [{ id: "load", node: "shoppers", shape: { kind: "constant", ratePerSec: 20, durationMs: END } }],
    setup:
      random() < 0.3 ? { status: { [random() < 0.5 ? "checkout" : "stock"]: random() < 0.5 ? "down" : "up" } } : {},
    timeline: [...timeline, { atMs: 1500, action: { do: "note", text: "Wait", pause: true } }],
  };
  const hands = acts(random, 7, true);
  const first = random() < 0.4 ? (random() < 0.5 ? "checkout" : "stock") : undefined;
  const draw = (d: DiagramFile, id: string, status: NodeStatus): DiagramFile => ({
    ...d,
    nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, status } } : n)),
  });
  let drawn: DiagramFile = { ...shop, simulations: [simulation] };
  if (first) drawn = draw(drawn, first, "down");
  controller = new LiveController(drawn);
  controller.selectSimulation(simulation);
  controller.setPlaying(true);
  const { engine } = controller as unknown as { engine: LiveController["engine"] };

  /** What holds now, as the engine has it. */
  const spans: Span[] = [];
  const open = new Map<string, Span>();
  const deploys = new Map<string, RolloutReadout>();
  /** The status of each component beneath any outage, and whether its being down has a window. */
  const statuses = new Map<string, NodeStatus>(
    drawn.nodes.map((n) => [n.id, simulation.setup?.status?.[n.id] ?? (n.props?.status as NodeStatus) ?? "up"]),
  );
  const reported = new Set<string>();
  const look = (now: number, byHand?: string) => {
    const { nodes, faults = [] } = engine.snapshot();
    const on = new Set<string>();
    for (const fault of faults)
      if (faultActive(fault) && fault.kind !== "deploy" && fault.kind !== "node") on.add(faultKey(fault));
    for (const [node, { status }] of Object.entries(nodes)) {
      const r = engine.deployment(node);
      const key = faultKey({ kind: "node", node, down: true });
      const outage = faults.some((f) => faultKey(f) === key);
      const held = outage || statuses.get(node) === "down";
      const zone = ["stock", "orders-db"].includes(node) && faults.some((f) => f.kind === "boundary");
      // While no instance of either version runs, it is the deployment's doing.
      const swapping = r && r.endedAt === undefined && !r.old && !r.fresh;
      if (!swapping) expect(status === "down", `${node} at ${now}`).toBe(held || zone);
      // Something a timeline's status step, or its drawing, holds down is no drill: an outage or a hand makes it one.
      if (!held) reported.delete(node);
      else if (outage || byHand === node) reported.add(node);
      if (reported.has(node)) on.add(key);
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
  const waits = [...scripted];
  /** The timeline's statuses that have come. */
  const catchUp = (now: number) => {
    while (waits.length && waits[0].at <= now) {
      const act = waits.shift()!;
      if (!("fault" in act)) statuses.set(act.node, "status" in act ? act.status : act.drawn);
    }
  };
  for (let now = 0; ; now += 10) {
    controller.advanceTo(now / 10);
    catchUp(now);
    look(now);
    controller.publish();
    if (controller.getState().run!.done) break;
    for (const act of hands) {
      if (act.at !== now) continue;
      let taken: string | undefined;
      if ("fault" in act) controller.setFault(act.fault);
      else {
        const before = drawn.nodes.find((n) => n.id === act.node)!.props?.status;
        const status = "status" in act ? act.status : act.drawn;
        if ("status" in act) controller.setNodeStatus(act.node, status);
        else controller.updateDiagram((drawn = draw(drawn, act.node, status)));
        // An edit that leaves it as it was drawn does nothing.
        if ("status" in act || before !== status) {
          const key = faultKey({ kind: "node", node: act.node, down: true });
          const was = statuses.get(act.node) === "down" || engine.snapshot().faults?.some((f) => faultKey(f) === key);
          statuses.set(act.node, status);
          if (!was && status === "down") taken = act.node;
        }
      }
      look(now, taken);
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
  // One that was undone before it did anything has no window.
  const ran = [...deploys].filter(([, r]) => r.endedAt !== r.startedAt).map(([key]) => key);
  expect(versions.map((w) => `${(w.fault as { node: string }).node}:${w.startMs}`).sort()).toEqual(ran.sort());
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
