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
  /** Nodes: every thread was busy at half the window's samples, and lately. Calls: retries add load. */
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
  /** Nodes: the queue grew lately. `rising`: it still does, by the latest sample and what it holds now. */
  growing: boolean;
  rising: boolean;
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
  rising: false,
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
      | "processed"
      | "failed"
      | "dropped"
      | "rejected"
      | "backlog"
      | "shed"
      | "degraded"
      | "cacheDetails"
      | "threads"
      | "queryLimit"
    > &
      Partial<Pick<NodeSimState, "inFlight">>
  >;
  edges: Record<string, Pick<EdgeSimState, "calls" | "breaker">>;
};
type Sample = { time: number; nodes: Record<string, number[]>; edges: Record<string, number[]> };
const NONE: number[] = Array<number>(11).fill(0);
/** The counters first; then what settles, as it was at this sample, so that seeking back restores it. */
const nodeCounts = (n: Frame["nodes"][string], ...settled: number[]) => [
  n.failed,
  n.dropped,
  n.rejected ?? 0,
  n.backlog,
  n.shed ?? 0,
  n.degraded ?? 0,
  n.processed,
  ...settled,
];
const callCounts = (c: EdgeSimState["calls"], pressed: boolean) => [
  c?.failed ?? 0,
  c?.timedOut ?? 0,
  c?.succeeded ?? 0,
  c?.unanswered ?? 0,
  c?.unansweredTimeouts ?? 0,
  Number(pressed),
  c?.fallback ?? 0,
];
/** Every thread is busy now, and work waits for one or a call holds one: a full pool that keeps up is only at work.
 * So are all the queries a database works on at once, while others wait. */
export const threadsFull = ({
  threads: t,
  backlog,
  queryLimit,
  inFlight = 0,
}: Pick<NodeSimState, "threads" | "backlog" | "queryLimit"> & { inFlight?: number }) =>
  queryLimit
    ? backlog > 0 && inFlight >= queryLimit - 1e-6
    : !!t && t.slots > 0 && t.working + t.waiting >= t.slots && t.waiting + backlog > 0;

/** What was true this lately still holds: a verdict doesn't flip back and forth at a threshold. */
const HOLD_MS = 3_000;

/** One bounded history per Live controller, shared by cards, badges, Properties and trouble announcements.
 * Rebuilds start a new interval; checkpoints preserve observations while seeking. Unknown history never invents an incident.
 *
 * What depends on a threshold settles: busy threads need half of the window's samples (three at least) to start and two fifths to go on,
 * retries 1.2 attempts a request to start and under 1.1 to end, and threads stop being "busy", and a queue "growing",
 * three seconds after they last were. They end at once without replicas or requests, and when the run ended with a free
 * thread, nothing waiting for one, or an empty queue: while it goes on a pool and a queue are often empty for a moment,
 * and ending there made verdicts flicker. What is said of them goes by the numbers of the moment (hoverSummary.ts).
 *
 * `settles` false: only the ten seconds and the rules themselves, for replays that judge recovery by them. */
export class HealthWindow {
  #samples: Sample[] = [];
  #generation: unknown;
  constructor(private readonly settles = true) {}
  checkpoint(): Sample[] {
    return [...this.#samples];
  }

  /** When the next sample is due: a replay that stops there samples alike, however small its steps are. */
  get due(): number {
    return (this.#samples.at(-1)?.time ?? 0) + HEALTH_SAMPLE_MS;
  }

  restore(samples: Sample[], generation: unknown): void {
    this.#samples = [...samples];
    this.#generation = generation;
  }

  /** `edges`: the diagram's, to know whose calls they are. `over`: the run ended, and this is how it stays. */
  observe(frame: Frame, generation: unknown, edges: readonly { id: string; from: string }[] = [], over = false): void {
    const { time, scale = 1 } = frame;
    const before = this.#samples.at(-1);
    if (generation !== this.#generation || (before && (time < before.time || time - before.time > HEALTH_WINDOW_MS)))
      this.#samples = [];
    this.#generation = generation;
    const samples = this.#samples;
    const span = this.settles ? 2 * HEALTH_WINDOW_MS : HEALTH_WINDOW_MS;
    while (samples.length > 1 && samples[1].time <= time - span) samples.shift();
    let first = 0;
    while (first + 1 < samples.length && samples[first + 1].time <= time - HEALTH_WINDOW_MS) first++;
    const [long, oldest, last] = [samples[0], samples[first], samples.at(-1)];
    const size = samples.length - first;
    const middle = samples[first + Math.floor(size / 2)];
    const recent = size > 1 ? samples.at(-2) : undefined;
    const sample =
      !last || time - last.time >= HEALTH_SAMPLE_MS ? ({ time, nodes: {}, edges: {} } as Sample) : undefined;
    const held = (at: number) => at >= 0 && time - at < (this.settles ? HOLD_MS : 1);
    const delta = (now: number, was: number | undefined) => (was === undefined ? 0 : Math.max(0, now - was));
    const few = LITTLE_TRAFFIC * scale;
    // One that an earlier sample doesn't have joined the run later: all its counters began at zero then.
    const nodeAt = (at: Sample | undefined, id: string) => at && (at.nodes[id] ?? NONE);
    const edgeAt = (at: Sample | undefined, id: string, from?: string) =>
      at && (at.edges[id] ?? (from && !at.nodes[from] ? NONE : undefined));
    for (const id in frame.nodes) {
      const n = frame.nodes[id];
      const real = oldest?.nodes[id];
      const then = nodeAt(oldest, id);
      const prev = last?.nodes[id];
      // Where its window starts: a window back, or two when hardly anything finished in them.
      const far = nodeAt(long, id);
      const start =
        far &&
        delta(n.processed, far[6]) +
          Math.max(delta(n.failed, far[0]), delta(n.dropped, far[1])) +
          delta(n.rejected ?? 0, far[2]) <=
          few
          ? far
          : then;
      const mid = middle?.nodes[id]?.[3] ?? 0;
      const grew =
        real &&
        (sample || !this.settles) &&
        time - oldest.time >= HEALTH_WINDOW_MS - HEALTH_SAMPLE_MS &&
        n.backlog - real[3] >= queueGrowthThreshold(real[3], scale) &&
        mid >= real[3] &&
        n.backlog >= mid &&
        n.backlog > (recent?.nodes[id]?.[3] ?? n.backlog) &&
        n.backlog >= (prev?.[3] ?? 0)
          ? time
          : (prev?.[10] ?? -1);
      let [full, busy, pressed] = [prev?.[7] ?? 0, prev?.[8] ?? -1, prev?.[9] ?? 0];
      if (sample) {
        if (threadsFull(n)) {
          full++;
          busy = time;
        }
        pressed = Number(held(busy) && delta(full, then?.[7]) >= (pressed ? 0.4 : 0.5) * Math.max(5, size));
        sample.nodes[id] = nodeCounts(n, full, busy, pressed, grew);
      }
      readings.set(n, {
        ...neutral,
        processed: delta(n.processed, start?.[6]),
        failed: delta(n.failed, start?.[0]),
        dropped: delta(n.dropped, start?.[1]),
        rejected: delta(n.rejected ?? 0, start?.[2]),
        shed: delta(n.shed ?? 0, start?.[4]),
        degraded: delta(n.degraded ?? 0, start?.[5]),
        growing: held(grew) && !(over && !n.backlog),
        rising: held(grew) && grew >= (sample ?? last)!.time && n.backlog >= (prev?.[3] ?? 0),
        pressed: !!pressed && !!(n.threads?.slots || n.queryLimit) && !(over && !threadsFull(n)),
        ...(n.cacheDetails ? { cache: n.cacheDetails } : {}),
      });
    }
    const callers = new Map(edges.map((e) => [e.id, e.from]));
    for (const id in frame.edges) {
      const { calls: c, breaker } = frame.edges[id];
      if (!c) {
        if (sample) sample.edges[id] = callCounts(c, false);
        continue;
      }
      let pressed = !!last?.edges[id]?.[5];
      // No requests: whatever is sent again now adds to nothing.
      if (!c.windowRequests) pressed = false;
      else if (sample) pressed = pressed ? c.windowAttempts! >= 1.1 * c.windowRequests : retryPressure(c);
      if (sample) sample.edges[id] = callCounts(c, pressed);
      const then = edgeAt(oldest, id, callers.get(id));
      const far = edgeAt(long, id, callers.get(id));
      const little = !!far && far !== then && delta(c.succeeded ?? 0, far[2]) + delta(c.failed, far[0]) <= few;
      const start = little ? far : then;
      const failed = delta(c.failed, start?.[0]);
      const timedOut = delta(c.timedOut, start?.[1]);
      const covered = c.fallback !== undefined;
      readings.set(c, {
        ...neutral,
        failed,
        timedOut,
        // In the usual ten seconds the engine's own counts of them.
        answered: little ? delta(c.fallback ?? 0, far[6]) : (c.windowFallback ?? 0),
        unanswered: covered ? delta(c.unanswered ?? 0, start?.[3]) : failed,
        unansweredTimeouts: covered ? delta(c.unansweredTimeouts ?? 0, start?.[4]) : timedOut,
        succeeded: (little || !this.settles ? undefined : c.windowSucceeded) ?? delta(c.succeeded ?? 0, start?.[2]),
        breaker: !!breaker && breaker.state !== "closed",
        pressed,
      });
    }
    for (const { id, from } of edges) {
      const c = frame.edges[id]?.calls;
      const caller = c && readings.get(frame.nodes[from]);
      if (caller) caller.calls = [...caller.calls, c];
    }
    if (sample) samples.push(sample);
  }
}
