import type { VerificationContext } from "../sim/replayControls";
import type { NodeSimState } from "../sim/types";

/**
 * Which run this was: what it started from, everything done by hand, and what it had counted when it ended. Equal counts
 * alone could be another run's, such as an idle one in which something went down and up.
 */
export const endMark = (
  { time, nodes }: { time: number; nodes: Record<string, NodeSimState> },
  { origin, controls }: Pick<VerificationContext, "origin" | "controls">,
): string =>
  JSON.stringify([
    time,
    Object.entries(nodes).map(([id, n]) => [id, n.status, n.processed, n.failed, n.dropped, n.backlog, n.inFlight]),
    controls,
    origin,
  ]);
