import { faultKey } from "../../model/faultRuntime";
import type { Fault } from "../../model/faults";
import type { DrillWindow } from "../../sim/drillReport";
import { advanceHeadless, createHeadlessRun, startWork, type VerificationContext } from "../../sim/headless";
import { loadScaling, requireScalingRuntime } from "../../sim/scalingBridge";
import { SIM_TICK_MS } from "../../sim/scheduler";
import { simulationSetup } from "../../sim/topology";
import { resolveScale, toRealUnits } from "../../sim/units";
import { stencilRole } from "../../stencils/roles";

/** Messages the replays of one report or comparison may play, and what one run may start. */
export const MESSAGES = 1_000_000;
export const START_WORK = 250_000;
/** Longest the page goes without answering: a slice of one replay. */
const SLICE_MS = 12;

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
  const { diagram, simulation } = context.origin;
  if (startWork(diagram, simulation) > START_WORK) return;
  await loadScaling();
  try {
    const run = createHeadlessRun(diagram, simulation, budget, context);
    const { engine } = run;
    const scale = resolveScale(simulation.scale);
    const recorder = requireScalingRuntime().drills(
      simulationSetup(diagram, simulation).diagram,
      diagram.nodes.filter((n) => stencilRole(n.stencil) === "source").map((n) => n.id),
      engine,
      (dots) => toRealUnits(dots, scale),
    );
    const timeline = [...(simulation.timeline ?? [])].sort((a, b) => a.atMs - b.atMs);
    // A drill measures times since its last fault. Any other run from its start, as the report's sources may not.
    if (!timeline.some(({ action }) => action.do === "fault")) engine.setLatencySinceFault("sources");
    // The engine's clock: while the timeline acts, the run's state is still that of the tick before.
    const now = () => engine.metrics().time;
    const presets = new Map(
      timeline.flatMap(({ action }) => (action.do === "fault" ? [[action.fault, action.drill]] : [])),
    );
    // What the timeline did at 0 s is done already, and nothing was lost by then.
    for (const { atMs, action } of timeline) {
      if (atMs > 0 || (action.do === "note" && action.pause)) break;
      if (action.do === "fault") recorder.fault(action.fault, action.drill, 0);
    }
    const setFault = engine.setFault.bind(engine);
    engine.setFault = (fault) => {
      if (!run.state().done) recorder.fault(fault, presets.get(fault), now());
      setFault(fault);
    };
    // Take down in the menu is a status. A timeline's own status step is no drill, by hand or not.
    const setStatus = engine.setNodeStatus.bind(engine);
    const byStatus = new Set<string>();
    engine.setNodeStatus = (node, status) => {
      const time = now();
      const byHand = context.controls.some(
        (c) => c.time === time && c.op.kind === "status" && c.op.node === node && c.op.status === status,
      );
      if (byHand && !run.state().done) {
        const fault: Fault = { kind: "node", node, down: status === "down" };
        if (fault.down) byStatus.add(`${faultKey(fault)}${time}`);
        recorder.fault(fault, undefined, time);
      }
      setStatus(node, status);
    };
    while (!run.state().done) {
      const slice = performance.now() + SLICE_MS;
      while (performance.now() < slice && !run.state().done) {
        advanceHeadless(run, now() + SIM_TICK_MS);
        recorder.sample(now(), run.state().done);
      }
      await new Promise((resolve) => setTimeout(resolve));
      if (stopped()) return;
    }
    return recorder.report().map((window) => {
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
