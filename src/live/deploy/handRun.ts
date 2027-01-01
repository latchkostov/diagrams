import type { DeployFault } from "../../model/faults";
import type { DrillWindow } from "../../sim/drillReport";
import type { VerificationContext } from "../../sim/headless";
import { applyDue, dispatchReplayControl, type TimedReplayControl } from "../../sim/replayControls";
import type { RolloutReadout } from "../../sim/rollout";
import { requireScalingRuntime } from "../../sim/scalingBridge";
import { SIM_TICK_MS } from "../../sim/scheduler";
import { createSimulationRun } from "../../sim/simulation";
import { simulationSetup } from "../../sim/topology";
import { resolveScale, toRealUnits } from "../../sim/units";
import { stencilRole } from "../../stencils/roles";

/** Longest the page goes without answering: a slice of one replay. */
const SLICE_MS = 12;
/** After a deployment ended: until it is known whether losses stopped (RECOVERY_QUIET_MS, and a sample). */
export const AFTER_MS = 2500;

/** Whether a control begins a deployment, not one that rolls it back. */
export const starts = ({ op }: TimedReplayControl) =>
  op.kind === "fault" && op.fault.kind === "deploy" && op.fault.strategy !== "undo";

export interface HandReplay {
  /** Plays up to `until` on the simulation's clock, for as long as `clock` allows. Whether it got there. */
  play(until: number, clock: () => boolean): boolean;
  time(): number;
  /** When the deployment ended by itself or by hand; undefined while it goes on. */
  endedAt(of?: string): number | undefined;
  /** What it cost so far. The replay ends with this. */
  report(): DrillWindow | undefined;
}

/**
 * A run of Free play again, from its start: same seed, and whatever was changed while it ran. A saved simulation's
 * drill recorder watches one deployment that was started by hand, so its report is the one a drill would have.
 * `instead` goes out in its place.
 */
export function replayByHand(
  context: VerificationContext,
  { fault, startMs }: Pick<DrillWindow, "fault" | "startMs">,
  budget: { remaining: number },
  instead?: DeployFault,
): HandReplay {
  const { diagram, simulation, initialTraffic } = context.origin;
  const node = (fault as DeployFault).node;
  const run = createSimulationRun(diagram, simulation, { messageBudget: budget });
  run.setTraceActions(false);
  const { engine } = run;
  engine.setTraffic(initialTraffic);
  const recorder = requireScalingRuntime().drills(
    simulationSetup(diagram, simulation).diagram,
    diagram.nodes.filter((n) => stencilRole(n.stencil) === "source").map((n) => n.id),
    engine,
    (dots) => toRealUnits(dots, resolveScale(simulation.scale)),
  );
  const target = {
    engine,
    resume() {},
    inject: run.inject,
    setMultipliers: run.setMultipliers,
  };
  let cursor = 0;
  let time = 0;
  const its = ({ time: at, op }: TimedReplayControl) =>
    op.kind === "fault" && op.fault.kind === "deploy" && op.fault.node === node && at >= startMs;
  // Started twice at one moment, while paused: the last one is what ran.
  const start = context.controls.filter((c) => its(c) && c.time === startMs && starts(c)).at(-1);
  const controls = () => {
    cursor = applyDue(context.controls, cursor, time, (control) => {
      const { op } = control;
      const started = control === start;
      const again = started && instead ? { ...op, fault: instead } : op;
      if (its(control)) recorder.fault((again as typeof op & { kind: "fault" }).fault, undefined, time);
      // Free play measures times from its start. The report wants its sources' since the deployment. The others stay, as
      // they did while it ran: the limit for being slow of another deployment may read them.
      engine.setLatencySinceFault(started && "sources");
      dispatchReplayControl(again, target);
    });
  };
  return {
    play(until, clock) {
      while (time < until) {
        if (!clock()) return false;
        controls();
        engine.step(SIM_TICK_MS);
        time += SIM_TICK_MS;
        recorder.sample(time, false);
      }
      return true;
    },
    time: () => time,
    endedAt: (of = node) => engine.deployment(of)?.endedAt,
    report() {
      recorder.sample(time, true);
      return recorder
        .report()
        .filter((w) => w.startMs === startMs)
        .at(-1);
    },
  };
}

/** The new version was out and well, and somebody rolled it back later: its report ended with its going out. */
export const toldBefore = ({ deploy }: DrillWindow, endedAt: number) =>
  deploy?.outMs !== undefined && deploy.undoneMs === undefined && deploy.outMs !== endedAt;

/** What the component itself counted, for a run that is too long to play again: no callers, no times, no recovery. */
export function ownNumbers(at: Pick<DrillWindow, "fault" | "startMs">, r: RolloutReadout): DrillWindow {
  const { served, failed, others, noticedAt, undoneAt, endedAt, cause, slower, unjudged } = r;
  return {
    ...at,
    lost: failed + others,
    callers: [],
    deploy: {
      served,
      failed,
      failedAll: failed + others,
      ...(noticedAt !== undefined && { noticedMs: noticedAt }),
      ...(undoneAt === undefined ? { outMs: endedAt } : { undoneMs: undoneAt }),
      ...(cause && { cause }),
      ...(slower && { slower }),
      ...(unjudged && { unjudged }),
    },
  };
}

/** Plays `replay` until `until` in short slices, so the page keeps answering. False when it was stopped. */
export async function playInSlices(replay: HandReplay, until: number, stopped: () => boolean): Promise<boolean> {
  for (;;) {
    const slice = performance.now() + SLICE_MS;
    if (replay.play(until, () => performance.now() < slice)) return true;
    await new Promise((resolve) => setTimeout(resolve));
    if (stopped()) return false;
  }
}
