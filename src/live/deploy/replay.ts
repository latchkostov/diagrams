import type { VerificationContext } from "../../sim/headless";
import { applyDue, dispatchReplayControl, type TimedReplayControl } from "../../sim/replayControls";
import type { Addition } from "../../sim/additions";
import { requireScalingRuntime } from "../../sim/scalingBridge";
import { SIM_TICK_MS } from "../../sim/scheduler";
import { createSimulationRun } from "../../sim/simulation";
import { simulationSetup } from "../../sim/topology";
import { resolveScale, toRealUnits } from "../../sim/units";
import { stencilRole } from "../../stencils/roles";

/** What the controller calls a run of Free play. */
export const FREE_PLAY = "free-play";
/** Longest the page goes without answering: a slice of one replay. */
const SLICE_MS = 12;

/**
 * A run again, unseen, tick by tick in the order Live played it: same seed, what was done at a moment in the order it was
 * done (Continue among it), then one tick, then the drill recorder's look at it. So what is done on the tick a
 * deployment ends comes after its end, as it did. Every report and comparison of something done by hand plays this.
 */
export function replayLive(context: VerificationContext, budget: { remaining: number }) {
  const { diagram, simulation, initialTraffic } = context.origin;
  const run = createSimulationRun(diagram, simulation, { messageBudget: budget });
  run.setTraceActions(false);
  const { engine } = run;
  engine.setTraffic(initialTraffic);
  const scale = resolveScale(simulation.scale);
  const recorder = requireScalingRuntime().drills(
    simulationSetup(diagram, simulation).diagram,
    diagram.nodes.filter((n) => stencilRole(n.stencil) === "source").map((n) => n.id),
    engine,
    (dots) => toRealUnits(dots, scale),
  );
  // The engine's clock: while the timeline acts, the run's own state is still that of the tick before.
  const time = () => engine.metrics().time;
  // Free play has no script and no end: Live steps its engine, not a run.
  const free = simulation.id === FREE_PLAY;
  // Read once a tick, as it copies the run's markers and expectations. Free play has none that count.
  let state = run.state();
  const done = () => !free && state.done;
  const sample = () => {
    if (!free) state = run.state();
    recorder.sample(time(), done());
  };
  const resume = () => {
    if (!state.waiting) return;
    run.resume();
    sample();
  };
  let played = diagram;
  const extend = (added: Addition) => {
    run.extend(added);
    played = { ...played, nodes: [...played.nodes, ...added.nodes], edges: [...played.edges, ...added.edges] };
    recorder.extend(simulationSetup(played, simulation).diagram);
  };
  const target = { engine, resume, inject: run.inject, setMultipliers: run.setMultipliers, extend };
  let cursor = 0;
  const replay = {
    engine,
    recorder,
    time,
    done,
    /** Does one thing somebody did. A replay that changes one of them, or looks at it first, sets its own. */
    control: (control: TimedReplayControl) => dispatchReplayControl(control.op, target),
    /** Plays until `until` on the simulation's clock or the run's end, for as long as `clock` allows. Whether it got there. */
    play(until: number, clock: () => boolean): boolean {
      while (time() < until && !done()) {
        if (!clock()) return false;
        cursor = applyDue(context.controls, cursor, time(), (control) => replay.control(control));
        // A note nobody continued from was passed on the way to somewhere else.
        while (state.waiting) resume();
        if (done()) break;
        if (free) engine.step(SIM_TICK_MS);
        else run.step(SIM_TICK_MS);
        sample();
      }
      return true;
    },
  };
  return replay;
}

/** Plays `replay` until `until` in short slices, so the page keeps answering. False when it was stopped. */
export async function playInSlices(
  replay: { play(until: number, clock: () => boolean): boolean },
  until: number,
  stopped: () => boolean,
): Promise<boolean> {
  for (;;) {
    const slice = performance.now() + SLICE_MS;
    if (replay.play(until, () => performance.now() < slice)) return true;
    await new Promise((resolve) => setTimeout(resolve));
    if (stopped()) return false;
  }
}
