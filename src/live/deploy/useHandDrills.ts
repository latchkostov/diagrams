import { useEffect, useState } from "react";
import type { DrillWindow } from "../../sim/drillReport";
import type { VerificationContext } from "../../sim/headless";
import { useLive } from "../context";
import type { LiveState } from "../controller";

/**
 * The drill report at the end of a saved simulation in which something was broken or restored by hand: nothing until the
 * run has been played again (./handDrills.ts), and `missing` when that can't be done. Exported files have no report and
 * leave this out (scripts/interactive-viewer.ts).
 */
export function useHandDrills(state: LiveState, wanted: boolean): { drills?: DrillWindow[]; missing?: boolean } {
  const { controller } = useLive();
  const played = wanted && state.run?.done && !state.needsRestart ? controller.verificationContext() : undefined;
  const byHand = played?.controls.some(
    ({ op }) => (op.kind === "fault" && op.fault.kind !== "purge") || (op.kind === "status" && op.status === "down"),
  )
    ? played
    : undefined;
  const [told, setTold] = useState<{ of: VerificationContext; drills?: DrillWindow[] }>();
  useEffect(() => {
    if (!byHand) return;
    let gone = false;
    const done = (drills?: DrillWindow[]) => {
      if (!gone) setTold({ of: byHand, drills });
    };
    import("./handDrills").then((m) => m.drillsByHand(byHand, () => gone)).then(done, () => done());
    return () => {
      gone = true;
    };
  }, [byHand]);
  return byHand && told?.of === byHand ? { drills: told.drills, missing: !told.drills } : {};
}
