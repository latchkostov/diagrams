import type { EdgeSimState, NodeSimState } from "../sim/types";

/** Health is observational, in simulation time. Outcomes remain cumulative since restart. */
export const HEALTH_WINDOW_MS = 10_000;
export const HEALTH_SAMPLE_MS = 1_000;
export const queueGrowthThreshold = (before: number, scale = 1) => Math.max(10, 3 * scale, 0.2 * before);
export const retryPressure = (c: Partial<NonNullable<EdgeSimState["calls"]>>) =>
  (c.windowRequests ?? 0) > 0 && (c.windowAttempts ?? 0) / c.windowRequests! >= 1.2 && (c.windowRetried ?? 0) >= 10;

type Recent = {
  /** Nodes: what they finished, in the same ten seconds as the counts below. */
  processed: number;
  failed: number;
  timedOut: number;
  dropped: number;
  rejected: number;
  shed: number;
  succeeded: number;
  /** Calls: answered from the caller's fallback, and the failures neither that nor a retry made good (every failure
   * on a connection without a fallback). An answer still on its way is not one yet. */
  answered: number;
  unanswered: number;
  unansweredTimeouts: number;
  /** Nodes: requests completed with a fallback's answer. */
  degraded: number;
  growing: boolean;
  breaker: boolean;
  cache?: NodeSimState["cacheDetails"];
};
const neutral: Recent = {
  processed: 0,
  failed: 0,
  timedOut: 0,
  dropped: 0,
  rejected: 0,
  shed: 0,
  succeeded: 0,
  answered: 0,
  unanswered: 0,
  unansweredTimeouts: 0,
  degraded: 0,
  growing: false,
  breaker: false,
};
const readings = new WeakMap<object, Recent>();
export const currentHealth = (metrics: object | undefined): Readonly<Recent> =>
  (metrics && readings.get(metrics)) || neutral;

export function callsSucceeding(calls: EdgeSimState["calls"]): boolean {
  const recent = currentHealth(calls);
  return recent.succeeded > 0 && recent.failed === 0 && recent.timedOut === 0 && recent.answered === 0;
}

type Frame = {
  time: number;
  scale?: number;
  nodes: Record<
    string,
    Pick<
      NodeSimState,
      "processed" | "failed" | "dropped" | "rejected" | "backlog" | "shed" | "degraded" | "cacheDetails"
    >
  >;
  edges: Record<string, Pick<EdgeSimState, "calls" | "breaker">>;
};
type Sample = { time: number; nodes: Record<string, number[]>; edges: Record<string, number[]> };
const nodeCounts = (n: Frame["nodes"][string]) => [
  n.failed,
  n.dropped,
  n.rejected ?? 0,
  n.backlog,
  n.shed ?? 0,
  n.degraded ?? 0,
  n.processed,
];
const callCounts = (c: EdgeSimState["calls"]) => [
  c?.failed ?? 0,
  c?.timedOut ?? 0,
  c?.succeeded ?? 0,
  c?.unanswered ?? 0,
  c?.unansweredTimeouts ?? 0,
];

/** One bounded history per Live controller, shared by cards, badges, Properties and trouble announcements.
 * Rebuilds start a new interval; checkpoints preserve observations while seeking. Unknown history never invents an incident. */
export class HealthWindow {
  #samples: Sample[] = [];
  #generation: unknown;
  checkpoint(): Sample[] {
    return [...this.#samples];
  }

  restore(samples: Sample[], generation: unknown): void {
    this.#samples = [...samples];
    this.#generation = generation;
  }

  observe(frame: Frame, generation: unknown, countScale = 1): void {
    const last = this.#samples.at(-1);
    if (
      generation !== this.#generation ||
      (last && (frame.time < last.time || frame.time - last.time > HEALTH_WINDOW_MS))
    )
      this.#samples = [];
    this.#generation = generation;
    while (this.#samples.length > 1 && this.#samples[1].time <= frame.time - HEALTH_WINDOW_MS) this.#samples.shift();
    const oldest = this.#samples[0];
    const middle = this.#samples[Math.floor(this.#samples.length / 2)];
    const recent = this.#samples.at(-2);
    const delta = (now: number, before: number | undefined) => (before === undefined ? 0 : Math.max(0, now - before));
    for (const [id, n] of Object.entries(frame.nodes)) {
      const before = oldest?.nodes[id];
      const growing =
        !!before &&
        frame.time - oldest.time >= HEALTH_WINDOW_MS - HEALTH_SAMPLE_MS &&
        n.backlog - before[3] >= queueGrowthThreshold(before[3] * countScale, frame.scale) / countScale &&
        (middle?.nodes[id]?.[3] ?? 0) >= before[3] &&
        n.backlog >= (middle?.nodes[id]?.[3] ?? 0) &&
        n.backlog > (recent?.nodes[id]?.[3] ?? n.backlog) &&
        n.backlog >= (last?.nodes[id]?.[3] ?? 0);
      readings.set(n, {
        ...neutral,
        processed: delta(n.processed, before?.[6]),
        failed: delta(n.failed, before?.[0]),
        dropped: delta(n.dropped, before?.[1]),
        rejected: delta(n.rejected ?? 0, before?.[2]),
        shed: delta(n.shed ?? 0, before?.[4]),
        degraded: delta(n.degraded ?? 0, before?.[5]),
        growing,
        ...(n.cacheDetails ? { cache: n.cacheDetails } : {}),
      });
    }
    for (const [id, e] of Object.entries(frame.edges)) {
      if (!e.calls) continue;
      const before = oldest?.edges[id];
      const failed = delta(e.calls.failed, before?.[0]);
      const timedOut = delta(e.calls.timedOut, before?.[1]);
      const covered = e.calls.fallback !== undefined;
      readings.set(e.calls, {
        ...neutral,
        failed,
        timedOut,
        // The call pill's own count, so the two never disagree about the same ten seconds.
        answered: e.calls.windowFallback ?? 0,
        unanswered: covered ? delta(e.calls.unanswered ?? 0, before?.[3]) : failed,
        unansweredTimeouts: covered ? delta(e.calls.unansweredTimeouts ?? 0, before?.[4]) : timedOut,
        succeeded: delta(e.calls.succeeded ?? 0, before?.[2]),
        breaker: !!e.breaker && e.breaker.state !== "closed",
      });
    }
    if (!this.#samples.length || frame.time - this.#samples.at(-1)!.time >= HEALTH_SAMPLE_MS)
      this.#samples.push({
        time: frame.time,
        nodes: Object.fromEntries(Object.entries(frame.nodes).map(([id, n]) => [id, nodeCounts(n)])),
        edges: Object.fromEntries(Object.entries(frame.edges).map(([id, e]) => [id, callCounts(e.calls)])),
      });
  }
}
