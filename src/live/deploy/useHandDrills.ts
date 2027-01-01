import { useEffect, useState } from "react";
import type { DrillWindow } from "../../sim/drillReport";
import type { ReplayControl, TimedReplayControl } from "../../sim/headless";
import { useLive } from "../context";
import type { LiveState } from "../controller";

/** Something was broken or restored: pausing a component, and its settings, are neither. */
const counts = (op: ReplayControl) =>
  op.kind === "fault"
    ? op.fault.kind !== "purge"
    : op.kind === "status"
      ? op.status !== "paused"
      : op.kind === "configuration" && Object.values(op.statuses ?? {}).some((status) => status !== "paused");

/**
 * The end of a saved simulation in which something was broken or restored by hand, with the drill report it has then: as it
 * is until the run has been played again (./handDrills.ts), and `withoutHand` when that can't be done. Exported files have
 * no report and leave this out (scripts/interactive-viewer.ts).
 */
export function useHandDrills(state: LiveState, wanted: boolean): LiveState & { withoutHand?: true } {
  const { controller } = useLive();
  const { run } = state;
  // While it catches up with a change, the run isn't yet what was done to it.
  const ended = wanted && run?.done && !state.needsRestart && !controller.busy ? run.time : 0;
  // What was done once it had ended is no part of it: the last thing before that says which run this was.
  const during = ended ? controller.verificationContext().controls.filter(({ time }) => time < ended) : [];
  const last = during.some(({ op }) => counts(op)) ? during.at(-1) : undefined;
  const [told, setTold] = useState<{ of: TimedReplayControl; drills?: DrillWindow[] }>();
  useEffect(() => {
    if (!last) return;
    let gone = false;
    const context = controller.verificationContext();
    const done = (drills?: DrillWindow[]) => {
      if (!gone) setTold({ of: last, drills });
    };
    import("./handDrills").then((m) => m.drillsByHand(context, () => gone)).then(done, () => done());
    return () => {
      gone = true;
    };
  }, [last, controller]);
  if (!last || !run || told?.of !== last) return state;
  return told.drills ? { ...state, run: { ...run, drills: told.drills } } : { ...state, withoutHand: true };
}
