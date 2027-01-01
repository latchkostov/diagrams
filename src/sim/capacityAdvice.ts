import { englishAssignmentLabel } from "../model/brokers";
import type { ConsumerGroup, Entry, NodeCapacity } from "./capacity";
import { partitionShare } from "./hotKeys";

/** What `analyzeCapacity` knows when it's done. */
interface Facts {
  bottleneck: NodeCapacity | undefined;
  nodes: Record<string, NodeCapacity>;
  groups: ReadonlyMap<string, ConsumerGroup[]>;
  entries: ReadonlyMap<string, Entry>;
  /** Some topic has a hot key. */
  hot: boolean;
  /** What such a topic's group can take, and the consumer whose busiest reader is full first. */
  limit: (group: ConsumerGroup, offered: number) => { limit: number; slowest?: string };
  resized: (
    group: ConsumerGroup,
    partitions: number,
    replicas: (id: string) => number,
    others?: number,
  ) => ConsumerGroup;
  /** Each broker says its own word for partitions (p2). */
  named: boolean;
  converged: boolean;
}
/** The most partitions or replicas that advice may ask for. */
const MAX_COUNT = 10_000;

/**
 * What to do about a hot key's reader that can't keep up: undefined when it isn't what holds messages up. More
 * instances or partitions only take the other messages away from it, so each answer is one that these sums bear out.
 */
function hotAdvice(node: NodeCapacity, { groups, nodes, entries, limit, resized }: Facts): string | undefined {
  const found = [...groups.values()].flat().flatMap((group) => {
    const { id } = group.broker.input;
    if (!group.broker.props.hotKeyShare || !(node.id === id || group.allocations.has(node.id))) return [];
    const { offered } = nodes[id];
    return [{ group, offered, ...limit(group, offered) }];
  });
  const worst = found.sort((a, b) => a.limit / a.offered - b.limit / b.offered)[0];
  if (!worst?.slowest || !(worst.offered >= worst.limit)) return undefined;
  const { group, offered, slowest } = worst;
  const { input, props } = group.broker;
  const reader = entries.get(slowest)!;
  const limitAt = (partitions: number, replicas: number, others?: number) =>
    limit(
      resized(group, partitions, (id) => (id === slowest ? replicas : (others ?? entries.get(id)!.replicas)), others),
      offered,
    ).limit;
  /** The smallest that passes, when `high` does. */
  const least = (low: number, high: number, test: (n: number) => boolean) => {
    while (low < high) {
      const middle = (low + high) >> 1;
      if (test(middle)) high = middle;
      else low = middle + 1;
    }
    return high;
  };
  const topic = input.sublabel ?? input.label;
  const now = reader.replicas;
  const from = props.partitions;
  const raise = (to: number) => `replicas from ${now} to ${to}`;
  // Something that isn't a service has a reader for every partition by itself.
  const counts = reader.role === "processor" && !reader.props.admission?.lanes;
  // With a little to spare if that's possible: what piled up has to go too.
  for (const spare of [1.02, 1.0001]) {
    const enough = (partitions: number, replicas: number) => limitAt(partitions, replicas) >= offered * spare;
    if (counts && now < from && enough(from, from))
      return `${reader.input.label}: raise ${raise(least(now + 1, from, (n) => enough(from, n)))}.`;
    const wide = (n: number) => enough(n, Math.max(n, now));
    let partitions = from;
    while (partitions < MAX_COUNT && !wide(partitions)) partitions = Math.min(MAX_COUNT, partitions * 2);
    if (!wide(partitions)) continue;
    partitions = least(from, partitions, wide);
    const to = counts ? least(now, Math.max(partitions, now), (n) => enough(partitions, n)) : now;
    return `${topic}: raise partitions from ${from} to ${partitions}${to > now ? ` and ${reader.input.label} ${raise(to)}` : ""}.`;
  }
  // Another of its services may need more as well, or another topic that it shares a service with.
  if (limitAt(MAX_COUNT, MAX_COUNT, MAX_COUNT) > offered) return undefined;
  return `${topic}: one partition gets ${Math.round(partitionShare(0, props.hotKeyShare!, from) * 100)}% of the messages, and one reader has to keep up with it. Spread the key, or make that reader faster: more partitions and instances aren't enough.`;
}

/** One sentence about the busiest component (CapacityAnalysis.suggestion). Exported files don't have it: nothing there shows it. */
export function capacityAdvice(facts: Facts): string {
  const { bottleneck, nodes, groups, entries, converged, resized } = facts;
  let suggestion = bottleneck
    ? `${bottleneck.label}: ${Math.round(bottleneck.utilization * 100)}% utilized`
    : "Add entry traffic to analyze capacity.";
  const hot = bottleneck && facts.hot && !(bottleneck.utilization < 1) ? hotAdvice(bottleneck, facts) : undefined;
  if (hot) suggestion = hot;
  else if (bottleneck && bottleneck.idleReplicas) {
    const constraint = [...groups.values()]
      .flat()
      .find(
        (group) =>
          group.broker.props.broker?.partitioned &&
          group.edges.some((edge) => edge.to === bottleneck.id) &&
          (group.allocations.get(bottleneck.id) ?? 0) < bottleneck.replicas,
      );
    const desired = [...(constraint?.allocations.keys() ?? [])].reduce((sum, id) => sum + entries.get(id)!.replicas, 0);
    const limit = (group: ConsumerGroup) => facts.limit(group, nodes[group.broker.input.id].offered).limit;
    // Partitions that only the hot key's reader has to wait for wouldn't put the idle ones to work that counts.
    const helps = (group: ConsumerGroup) =>
      !group.broker.props.hotKeyShare ||
      limit(resized(group, desired, (id) => entries.get(id)!.replicas)) > limit(group) * (1 + 1e-9);
    if (constraint && helps(constraint)) {
      const broker = constraint.broker;
      suggestion = facts.named
        ? `${broker.input.sublabel ?? broker.input.label}: ${englishAssignmentLabel(broker.props.broker)} → ${desired}`
        : `${bottleneck.label}: ${bottleneck.idleReplicas} of ${bottleneck.replicas} replicas idle - add partitions to ${broker.input.sublabel ?? broker.input.label} (${broker.props.partitions} -> ${desired})`;
    }
  } else if (bottleneck && bottleneck.utilization >= 1) {
    if (bottleneck.managed) suggestion = `${bottleneck.label}: Increase allocation or Reduce calls.`;
    else if (!Number.isFinite(bottleneck.utilization))
      suggestion = `${bottleneck.label}: resume the node or add a ready consumer.`;
    else if (bottleneck.role === "processor") {
      const desired = Math.max(bottleneck.replicas + 1, Math.ceil(bottleneck.replicas * bottleneck.utilization));
      suggestion = `${bottleneck.label}: raise replicas from ${bottleneck.replicas} to ${desired}.`;
    } else if (entries.get(bottleneck.id)?.props.device)
      suggestion = `${bottleneck.label}: pick a bigger size, or add units to an active-active cluster.`;
    else suggestion = `${bottleneck.label}: reduce latency or increase downstream consumer capacity.`;
  }
  if (!converged) suggestion += " Cycle demand did not converge; inspect feedback routes.";
  return suggestion;
}
