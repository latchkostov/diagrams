import type { NodeSimState } from "../sim/types";

/** What a run had counted when it ended: a second run that ends with the same is the same run. */
export const endMark = ({ time, nodes }: { time: number; nodes: Record<string, NodeSimState> }): string =>
  JSON.stringify([
    time,
    Object.entries(nodes).map(([id, n]) => [id, n.status, n.processed, n.failed, n.dropped, n.backlog, n.inFlight]),
  ]);
