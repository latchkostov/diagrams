import type { NodeCapacity } from "./capacity";

/**
 * The most used first. On a tie, what works before what hands it over: a queue in front of a service, or of a managed
 * component whose room its messages wait for (p4-w3), is only as quick as that is, and that's what to change. A log
 * that its partitions limit is used more than its reader, so it's named itself.
 */
export const byUse = (a: NodeCapacity, b: NodeCapacity): number =>
  (b.utilization === a.utilization ? 0 : b.utilization > a.utilization ? 1 : -1) || Number(works(b)) - Number(works(a));

const works = (n: NodeCapacity) => n.role === "processor" || !!n.queryLimit || !!n.queued || n.laneRate !== undefined;
