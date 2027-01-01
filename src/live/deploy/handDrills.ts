import { faultKey } from "../../model/faultRuntime";
import type { Fault } from "../../model/faults";
import type { DrillWindow } from "../../sim/drillReport";
import { startWork, type VerificationContext } from "../../sim/headless";
import { loadScaling } from "../../sim/scalingBridge";
import { playedDiagram } from "../../sim/playedDiagram";
import { simulationSetup } from "../../sim/topology";
import type { NodeStatus } from "../../sim/types";
import { playInSlices, replayLive } from "./replay";

/** Messages the replays of one report or comparison may play, and what one run may start. */
export const MESSAGES = 1_000_000;
export const START_WORK = 250_000;

/**
 * A saved simulation's run again, unseen: same seed, and whatever was changed while it ran. One recorder watches every
 * fault of it, the timeline's and those made by hand (docs/research/faults-by-hand.md). Undefined when it was stopped
 * or is too big for that.
 */
export async function drillsByHand(
  context: VerificationContext,
  stopped: () => boolean,
  budget = { remaining: MESSAGES },
): Promise<DrillWindow[] | undefined> {
  const { simulation } = context.origin;
  const diagram = playedDiagram(context);
  if (startWork(diagram, simulation) > START_WORK) return;
  await loadScaling();
  try {
    const replay = replayLive(context, budget);
    const { engine, recorder, time, done } = replay;
    const timeline = [...(simulation.timeline ?? [])].sort((a, b) => a.atMs - b.atMs);
    // A drill measures times since its last fault. Any other run from its start, as the report's sources may not.
    if (!timeline.some(({ action }) => action.do === "fault")) engine.setLatencySinceFault("sources");
    const presets = new Map(
      timeline.flatMap(({ action }) => (action.do === "fault" ? [[action.fault, action.drill]] : [])),
    );

    // Two things hold a component down by itself: an outage, and its status, which is what Take down in the menu sets.
    // It is one window for as long as either does, whoever set or ended them.
    const outages = new Set<string>();
    // As the engine starts it: as it is drawn, unless the simulation says otherwise.
    const downs = new Set(
      simulationSetup(diagram, simulation).diagram.nodes.flatMap(({ id, props }) =>
        (simulation.setup?.status?.[id] ?? props?.status) === "down" ? id : [],
      ),
    );
    /** Windows that began with a status. */
    const byStatus = new Set<string>();
    const nodeDown = (node: string, down: boolean) => ({ kind: "node" as const, node, down });
    const held = (node: string) => outages.has(node) || downs.has(node);
    /** Before the engine applies a fault, which it says: one that changes nothing is no part of the story. */
    const toFault = (fault: Fault) => {
      if (fault.kind === "node") {
        if (fault.down) {
          if (!held(fault.node)) byStatus.delete(`${faultKey(fault)}${time()}`);
          outages.add(fault.node);
        } else {
          outages.delete(fault.node);
          if (held(fault.node)) return;
        }
      }
      recorder.fault(fault, presets.get(fault), time());
    };
    const toStatus = (node: string, status: NodeStatus, byHand: boolean) => {
      const was = held(node);
      if (status === "down") downs.add(node);
      else downs.delete(node);
      const fault = nodeDown(node, held(node));
      if (was === fault.down) return;
      if (fault.down) {
        // A timeline's own status step is no drill.
        if (!byHand) return;
        byStatus.add(`${faultKey(fault)}${time()}`);
      }
      recorder.fault(fault, undefined, time());
    };

    // What the timeline did at 0 s is done already, and nothing was lost by then.
    for (const { atMs, action } of timeline) {
      if (atMs > 0 || (action.do === "note" && action.pause)) break;
      if (action.do === "fault") toFault(action.fault);
      else if (action.do === "status") toStatus(action.node, action.status, false);
    }
    let byHand = false;
    const { control } = replay;
    replay.control = (next) => {
      // Continue lets the timeline act.
      byHand = next.op.kind !== "resume";
      control(next);
      byHand = false;
    };
    const setFault = engine.setFault.bind(engine);
    engine.setFault = (fault, applying) =>
      setFault(fault, () => {
        if (!done()) toFault(fault);
        applying?.();
      });
    const setStatus = engine.setNodeStatus.bind(engine);
    engine.setNodeStatus = (node, status) => {
      if (!done()) toStatus(node, status, byHand);
      setStatus(node, status);
    };
    if (!(await playInSlices(replay, Infinity, stopped))) return;
    return recorder.report().flatMap((window) => {
      // Set and ended while paused: it never ran.
      if (window.endMs === window.startMs) return [];
      if (!byStatus.has(`${faultKey(window.fault)}${window.startMs}`)) return window;
      // A status doesn't make the engine measure times anew, so there are none of this outage alone.
      const { p95Before: _, p95During: __, ...rest } = window;
      return rest;
    });
  } catch {
    // Over the budget.
    return;
  }
}
