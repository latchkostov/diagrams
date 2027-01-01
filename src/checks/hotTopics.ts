import type { CapacityAnalysis, NodeCapacity } from "../sim/capacity";
import { analyzePlanningCapacity } from "../sim/capacityPlanning";
import type { CheckContext } from "./context";

/** A topic that falls behind because of its hot key, and only because of it. */
export interface HotTopic {
  topic: NodeCapacity;
  /** What it could take with its messages spread evenly over its partitions. */
  even: number;
  /** A reader scales by itself: these numbers are with the most replicas it may have. */
  scales: boolean;
  /** Something before it can't keep up either, so less than this may arrive. */
  heldBack: boolean;
  /** The topic, and its readers that are over their limit for the same reason. */
  nodes: string[];
}

/**
 * Topics whose key decides which service gets how much, as several services read for one group. Each takes an analysis of
 * its own. Past this many, the capacity check reports the busiest, as without a key.
 */
const MAX_SPLITS = 3;
const cache = new WeakMap<CheckContext, HotTopic[]>();

/**
 * The one place that decides whether a hot key is why: Show capacity's sums say that the topic gets more than it can
 * handle, and the same sums without that key say that it doesn't.
 */
export function hotTopics(ctx: CheckContext): HotTopic[] {
  const known = cache.get(ctx);
  if (known) return known;
  const found: HotTopic[] = [];
  cache.set(ctx, found);
  const now = ctx.capacity();
  const over = (n: NodeCapacity) => n.utilization > 1 + 1e-9;
  const suspects = Object.values(now.nodes).filter((n) => n.hotKey && over(n));
  if (!suspects.length) return found;
  // An autoscaled reader may still grow: only what its largest fleet can't follow either is certain.
  const ready = Object.fromEntries(
    Object.values(now.nodes).flatMap((n) => (n.resourcePlan?.max ? [[n.id, n.resourcePlan.max]] : [])),
  );
  const most = Object.keys(ready).length ? ctx.capacity(ready) : now;
  const sim = ctx.planning();
  const without = (ids: readonly string[]) => {
    const props = { ...sim.setup?.props };
    for (const id of ids) props[id] = { ...props[id], hotKeyShare: 0 };
    return analyzePlanningCapacity(
      ctx.diagram,
      { ...sim, setup: { ...sim.setup, props } },
      { topology: ctx.topology, readyReplicas: ready },
    );
  };
  // Any other key moves no messages to other components, so one analysis without all of those answers for each.
  const splits = (id: string) => !!ctx.topology.groups.get(id)?.some(({ members }) => members.length > 1);
  const plain = Object.values(most.nodes).flatMap((n) => (n.hotKey && !splits(n.id) ? [n.id] : []));
  let together: CapacityAnalysis | undefined;
  let alone = 0;
  const behind = (id: string) => [now, most].some(({ nodes }) => nodes[id].utilization >= 1 || nodes[id].mayLag);
  const heldBack = (id: string) => {
    const seen = new Set([id]);
    for (const at of seen)
      for (const { from, deny } of ctx.incoming(at)) {
        if (deny || seen.has(from)) continue;
        if (behind(from)) return true;
        seen.add(from);
      }
    return false;
  };
  for (const { id } of suspects) {
    const topic = most.nodes[id];
    // Threads that other groups use too: these sums don't know how far the reader falls behind.
    if (!over(topic) || topic.mayLag || !Number.isFinite(topic.utilization)) continue;
    if (splits(id) && ++alone > MAX_SPLITS) continue;
    const spread = splits(id) ? without([...plain, id]) : (together ??= without(plain));
    const even = spread.nodes[id];
    // Messages that come back in a circle change with what its readers take, so the two can't be compared.
    if (!most.converged || !spread.converged || Math.abs(even.offered / topic.offered - 1) > 1e-6) continue;
    const readers = [...new Set(ctx.routes(id).flatMap((e) => (e.deny ? [] : [e.to])))];
    if (even.utilization >= 1 || readers.some((to) => spread.nodes[to].utilization >= 1)) continue;
    found.push({
      topic,
      even: even.capacity,
      scales: readers.some((to) => ready[to] > now.nodes[to].replicas),
      heldBack: heldBack(id),
      nodes: [id, ...readers.filter((to) => most.nodes[to].utilization >= 1)],
    });
  }
  return found;
}
