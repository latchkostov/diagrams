import type { EdgeSimState, NodeSimState } from "../sim/types";

/** Health is observational, in simulation time. Outcomes remain cumulative since restart. */
export const HEALTH_WINDOW_MS = 10_000;
export const HEALTH_SAMPLE_MS = 1_000;
/** At most this many dots finished in the last two windows: too few for one window, so both count. */
const LITTLE_TRAFFIC = 3;
export const queueGrowthThreshold = (before: number, scale = 1) => Math.max(10, 3 * scale, 0.2 * before);
export const retryPressure = (c: Partial<NonNullable<EdgeSimState["calls"]>>) =>
  (c.windowRequests ?? 0) > 0 && (c.windowAttempts ?? 0) / c.windowRequests! >= 1.2 && (c.windowRetried ?? 0) >= 10;

type Calls = NonNullable<EdgeSimState["calls"]>;
type Recent = {
  /** Nodes: their outgoing calls, in the connections' order. */
  calls: Calls[];
  /** Nodes: every thread was busy for half the window, and lately. Calls: retries add load. */
  pressed?: boolean;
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
  calls: [],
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
      "processed" | "failed" | "dropped" | "rejected" | "backlog" | "shed" | "degraded" | "cacheDetails" | "threads"
    >
  >;
  edges: Record<string, Pick<EdgeSimState, "calls" | "breaker">>;
};
type Sample = { time: number; nodes: Record<string, number[]>; edges: Record<string, number[]> };
/** The counters first; then what settles, as it was at this sample, so that seeking back restores it. */
const nodeCounts = (n: Frame["nodes"][string], settled: number[]) => [
  n.failed,
  n.dropped,
  n.rejected ?? 0,
  n.backlog,
  n.shed ?? 0,
  n.degraded ?? 0,
  n.processed,
  ...settled,
];
const callCounts = (c: EdgeSimState["calls"], pressed?: boolean) => [
  c?.failed ?? 0,
  c?.timedOut ?? 0,
  c?.succeeded ?? 0,
  c?.unanswered ?? 0,
  c?.unansweredTimeouts ?? 0,
  Number(!!pressed),
];
/** Every thread is busy now, and work waits for one or a call holds one: a full pool that keeps up is only at work. */
export const threadsFull = ({ threads: t, backlog }: Pick<NodeSimState, "threads" | "backlog">) =>
  !!t && t.working + t.waiting >= Math.max(1, t.slots) && t.waiting + backlog > 0;

/** One bounded history per Live controller, shared by cards, badges, Properties and trouble announcements.
 * Rebuilds start a new interval; checkpoints preserve observations while seeking. Unknown history never invents an incident.
 *
 * What depends on a threshold settles, once a simulated second, so that no verdict flips back and forth at one: busy
 * threads need half the window to start, retries 1.2 attempts a request to start and under 1.1 to end, and threads stop
 * being "busy", and a queue "growing", after three seconds in which they weren't. */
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

  /** `edges`: the diagram's, to know whose calls they are. */
  observe(frame: Frame, generation: unknown, edges: readonly { id: string; from: string }[] = []): void {
    const { time, scale = 1 } = frame;
    const last = this.#samples.at(-1);
    if (generation !== this.#generation || (last && (time < last.time || time - last.time > HEALTH_WINDOW_MS)))
      this.#samples = [];
    this.#generation = generation;
    const samples = this.#samples;
    while (samples.length > 1 && samples[1].time <= time - 2 * HEALTH_WINDOW_MS) samples.shift();
    let first = 0;
    while (first + 1 < samples.length && samples[first + 1].time <= time - HEALTH_WINDOW_MS) first++;
    // Past the window one sample in five seconds is enough; checkpoints keep them all.
    for (let i = first - 1; i > 0; i--)
      if (samples[i].time - samples[i - 1].time < HEALTH_WINDOW_MS / 2) {
        samples.splice(i, 1);
        first--;
      }
    const [long, oldest] = [samples[0], samples[first]];
    const middle = samples[Math.floor((first + samples.length) / 2)];
    const recent = samples.length - first > 1 ? samples.at(-2) : undefined;
    const due = !last || samples.length === 0 || time - last.time >= HEALTH_SAMPLE_MS;
    const delta = (now: number, before: number | undefined) => (before === undefined ? 0 : Math.max(0, now - before));
    /** Where an item's window starts: a window back, or two when hardly anything finished in them. */
    const start = (of: (sample: Sample) => number[] | undefined, finished: (before: number[]) => number) => {
      const before = long && of(long);
      return before && finished(before) <= LITTLE_TRAFFIC * scale ? before : oldest && of(oldest);
    };
    const sample: Sample = { time, nodes: {}, edges: {} };
    for (const [id, n] of Object.entries(frame.nodes)) {
      const then = oldest?.nodes[id];
      const before = start(
        (s) => s.nodes[id],
        (b) =>
          delta(n.processed, b[6]) +
          Math.max(delta(n.failed, b[0]), delta(n.dropped, b[1])) +
          delta(n.rejected ?? 0, b[2]),
      );
      let [full, pressed, grew] = last && samples.length ? (last.nodes[id]?.slice(7) ?? [0, 0, -1]) : [0, 0, -1];
      if (due) {
        if (threadsFull(n)) full++;
        const lately = full > (samples.at(-3)?.nodes[id]?.[7] ?? 0);
        pressed = Number(lately && (pressed || 2 * delta(full, then?.[7]) >= Math.max(1, samples.length - first)));
        const mid = middle?.nodes[id]?.[3] ?? 0;
        if (
          then &&
          time - oldest.time >= HEALTH_WINDOW_MS - HEALTH_SAMPLE_MS &&
          n.backlog - then[3] >= queueGrowthThreshold(then[3], scale) &&
          mid >= then[3] &&
          n.backlog >= mid &&
          n.backlog > (recent?.nodes[id]?.[3] ?? n.backlog) &&
          n.backlog >= (last?.nodes[id]?.[3] ?? 0)
        )
          grew = time;
        else if (time - grew >= 3 * HEALTH_SAMPLE_MS) grew = -1;
        sample.nodes[id] = nodeCounts(n, [full, pressed, grew]);
      }
      readings.set(n, {
        ...neutral,
        calls: [],
        processed: delta(n.processed, before?.[6]),
        failed: delta(n.failed, before?.[0]),
        dropped: delta(n.dropped, before?.[1]),
        rejected: delta(n.rejected ?? 0, before?.[2]),
        shed: delta(n.shed ?? 0, before?.[4]),
        degraded: delta(n.degraded ?? 0, before?.[5]),
        growing: grew >= 0,
        pressed: !!pressed,
        ...(n.cacheDetails ? { cache: n.cacheDetails } : {}),
      });
    }
    for (const [id, e] of Object.entries(frame.edges)) {
      const c = e.calls;
      let pressed = !!last?.edges[id]?.[5] && samples.length > 0;
      if (due) {
        if (c) pressed = pressed ? (c.windowAttempts ?? 0) >= 1.1 * (c.windowRequests || 1) : retryPressure(c);
        sample.edges[id] = callCounts(c, pressed);
      }
      if (!c) continue;
      const before = start(
        (s) => s.edges[id],
        (b) => delta(c.succeeded ?? 0, b[2]) + delta(c.failed, b[0]),
      );
      const failed = delta(c.failed, before?.[0]);
      const timedOut = delta(c.timedOut, before?.[1]);
      const covered = c.fallback !== undefined;
      readings.set(c, {
        ...neutral,
        failed,
        timedOut,
        // The call pill's own count, so the two never disagree about the same ten seconds.
        answered: c.windowFallback ?? 0,
        unanswered: covered ? delta(c.unanswered ?? 0, before?.[3]) : failed,
        unansweredTimeouts: covered ? delta(c.unansweredTimeouts ?? 0, before?.[4]) : timedOut,
        succeeded: delta(c.succeeded ?? 0, before?.[2]),
        breaker: !!e.breaker && e.breaker.state !== "closed",
        pressed,
      });
    }
    for (const { id, from } of edges) {
      const c = frame.edges[id]?.calls;
      if (c) readings.get(frame.nodes[from])?.calls.push(c);
    }
    if (due) samples.push(sample);
  }
}
