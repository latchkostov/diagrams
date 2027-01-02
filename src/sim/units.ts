import type {
  EdgeSimState,
  NodeSimState,
  RealNodeMetrics,
  RealSimFrame,
  RealSimSnapshot,
  RouteCounts,
  SimFrame,
  SimSnapshot,
} from "./types";
export function resolveScale(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value >= 1 ? value : 1;
}
export function resolveMultiplier(value: number | undefined, fallback = 1): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}
/**
 * A dot carries `scale` real requests; a partial dot (split from one at a single instant) carries its own
 * `represented`. That is the one represented size: every admission, thread, pool and CPU sizing starts
 * from representedOf, and a counter adds unitsOf dots, so a split's parts always sum to its dot.
 */
export const representedOf = (m: { represented?: number } | undefined, scale: number): number =>
  m?.represented ?? scale;
export const unitsOf = (m: { represented?: number } | undefined, scale: number): number =>
  m?.represented === undefined ? 1 : m.represented / scale;
/** Partial dots leave roundoff in native counters; reports keep 1e-9 dots (and never -0). */
export const roundDots = (n: number): number => (Number.isInteger(n) ? n : Math.round(n * 1e9) / 1e9 || 0);
/**
 * Per-frame copies: fixed-shape counters field by field, dictionaries in one loop. Keys are user-authored
 * (route ids), so the copy is a null-prototype dictionary like the engine's own: "__proto__" stays a count.
 */
export function roundCounts(counts: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = Object.create(null);
  for (const key in counts) if (Object.hasOwn(counts, key)) out[key] = roundDots(counts[key]);
  return out;
}
export const roundCalls = (c: NonNullable<EdgeSimState["calls"]>): NonNullable<EdgeSimState["calls"]> => ({
  ...(c.requests === undefined
    ? {}
    : Object.fromEntries(Object.entries(c).map(([key, value]) => [key, roundDots(value)]))),
  inFlight: roundDots(c.inFlight),
  held: roundDots(c.held),
  timedOut: roundDots(c.timedOut),
  failed: roundDots(c.failed),
  late: roundDots(c.late),
});
export const roundRoute = (c: RouteCounts): RouteCounts => ({
  sent: roundDots(c.sent),
  rejected: roundDots(c.rejected),
  completed: roundDots(c.completed),
});
/** Counters, rates, queue depth and lag have the same sampling weight. */
export function toRealUnits(value: number, scale = 1): number {
  return value * resolveScale(scale);
}
export function toSimulatedUnits(value: number, scale = 1): number {
  return value / resolveScale(scale);
}
/** The counts of a node that sampling scales. An optional one that is absent stays absent. */
const NODE_COUNTS = [
  "backlog",
  "inFlight",
  "processed",
  "failed",
  "deadLettered",
  "dropped",
  "redelivering",
  "outageDropped",
  "blocked",
  "degraded",
  "repeated",
  "skipped",
  "shedLost",
  "queueDepth",
  "queryLimit",
  "shed",
  "rejected",
  "throughput",
] as const satisfies (keyof NodeSimState)[];
/** Every count of a record in real units. */
const realCounts = <T extends object>(record: T, scale: number) =>
  Object.fromEntries(Object.entries(record).map(([key, count]) => [key, count * scale])) as T;
export function realNodeMetrics(node: NodeSimState, scale = 1): RealNodeMetrics {
  if ("units" in node && node.units === "real") return node as RealNodeMetrics;
  scale = resolveScale(scale);
  const metrics: RealNodeMetrics = { ...node, units: "real", lag: realCounts(node.lag, scale) };
  for (const key of NODE_COUNTS) if (node[key] !== undefined) metrics[key] = node[key] * scale;
  if (node.rejectionReasons) metrics.rejectionReasons = realCounts(node.rejectionReasons, scale);
  if (node.routeRejections) metrics.routeRejections = realCounts(node.routeRejections, scale);
  if (node.threads) {
    const { waitingOn, ...slots } = node.threads;
    metrics.threads = {
      ...realCounts(slots, scale),
      waitingOn: waitingOn.map(([id, count]) => [id, count * scale]),
    };
  }
  if (node.rollout) {
    const { served, failed, others } = node.rollout;
    metrics.rollout = { ...node.rollout, ...realCounts({ served, failed, others }, scale) };
  }
  return metrics;
}
/** Keeps particles, time and replica counts in native units. Converted views are tagged and idempotent. */
export function realFrame(frame: SimFrame): RealSimFrame {
  if ("units" in frame && frame.units === "real") return frame as RealSimFrame;
  const scale = resolveScale(frame.scale);
  return {
    ...frame,
    units: "real",
    inSystem: toRealUnits(frame.inSystem, scale),
    ...(frame.routes === undefined
      ? {}
      : {
          routes: Object.fromEntries(Object.entries(frame.routes).map(([id, c]) => [id, realCounts(c, scale)])),
        }),
    nodes: Object.fromEntries(Object.entries(frame.nodes).map(([id, node]) => [id, realNodeMetrics(node, scale)])),
  };
}
export function realSnapshot(snapshot: SimSnapshot): RealSimSnapshot {
  if ("units" in snapshot && snapshot.units === "real") return snapshot as RealSimSnapshot;
  const scale = resolveScale(snapshot.scale);
  return {
    ...snapshot,
    ...realFrame(snapshot),
    edges: Object.fromEntries(
      Object.entries(snapshot.edges).map(([id, edge]) => [
        id,
        {
          ...edge,
          ...(edge.calls ? { calls: realCounts(edge.calls, scale) } : {}),
          delivered: toRealUnits(edge.delivered, scale),
          active: toRealUnits(edge.active, scale),
        },
      ]),
    ),
  };
}
