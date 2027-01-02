import { currentHealth } from "../live/healthWindow";
import type { DiagramFile } from "../model/types";
import type { RealSimSnapshot } from "../sim/types";

// The numbers of one component or connection, before they're words (./readings.ts). Without words, so a worker can read
// what a person would see (./practice/choose.ts).

export interface Measure {
  key: string;
  kind: "rate" | "count" | "duration";
  value: number;
  /** A count out of this many. */
  of?: number;
  /** The connection it waits on. */
  on?: string;
}
type Seen = Pick<RealSimSnapshot, "time" | "nodes" | "edges">;

/**
 * The engine counts what a cut connection loses as failures of the component it leads to, which never got it. For one
 * that fails nothing otherwise: then these are all there are. Ids come from files: "__proto__" is one like any other, so
 * nothing is written to what an id finds.
 */
export function uncounted<T extends { failed: number; dropped: number }>(
  nodes: Record<string, T>,
  id: string | undefined,
): Record<string, T> {
  if (id === undefined || !Object.hasOwn(nodes, id) || !(nodes[id].failed || nodes[id].dropped)) return nodes;
  const kept = Object.create(null) as Record<string, T>;
  for (const [key, node] of Object.entries(nodes)) kept[key] = key === id ? { ...node, failed: 0, dropped: 0 } : node;
  return kept;
}

const WINDOW = 10_000;
/** How many requests got across each connection in the last ten seconds: Live counts them from the start. */
export class Crossings {
  #seen: { time: number; delivered: Record<string, number> }[] = [];
  observe({ snapshot: { time, edges } }: { snapshot: Seen }): void {
    const last = this.#seen.at(-1);
    if (last && time < last.time) this.#seen = [];
    else if (last && time - last.time < 1_000) return;
    this.#seen.push({
      time,
      delivered: Object.fromEntries(Object.entries(edges).map(([id, edge]) => [id, edge.delivered])),
    });
    while (this.#seen.length > 1 && this.#seen[1].time <= time - WINDOW) this.#seen.shift();
  }
  recent(id: string, { snapshot }: { snapshot: Seen }): number {
    const delivered = snapshot.edges[id]?.delivered ?? 0;
    return Math.max(0, delivered - (this.#seen[0]?.delivered[id] ?? delivered));
  }
  /** From now on. The caller unsubscribes. */
  follow(source: { getState(): { snapshot: Seen }; subscribe(listener: () => void): () => void }): () => void {
    const observe = () => this.observe(source.getState());
    observe();
    return source.subscribe(observe);
  }
}

export function measures(diagram: DiagramFile, state: { snapshot: Seen }, crossings: Crossings, id: string): Measure[] {
  const { nodes, edges } = state.snapshot;
  const count = (key: string, value: number): Measure => ({ key, kind: "count", value });
  if (diagram.edges.some((e) => e.id === id)) {
    const calls = edges[id]?.calls;
    return [
      count("across", crossings.recent(id, state)),
      count("out", calls?.inFlight ?? 0),
      count("failed", currentHealth(calls).failed),
    ];
  }
  const s = nodes[id];
  if (!s) return [];
  const rate: Measure = { key: "rate", kind: "rate", value: s.throughput };
  const failed = count("failed", currentHealth(s).failed);
  if (s.role === "source") {
    const out = diagram.edges.reduce((sum, e) => sum + (e.from === id ? (edges[e.id]?.calls?.inFlight ?? 0) : 0), 0);
    return [
      rate,
      count("out", out),
      ...(s.latency?.samples ? [{ key: "time", kind: "duration", value: s.latency.p95 } as const] : []),
      failed,
    ];
  }
  const busy = s.threads ? s.threads.working + s.threads.waiting : s.inFlight;
  const of = s.threads?.slots ?? s.queryLimit ?? Infinity;
  return [
    rate,
    { ...count("busy", busy), ...(Number.isFinite(of) && { of }) },
    ...(s.threads?.waitingOn ?? []).map(([on, value]) => ({ ...count(`waiting-${on}`, value), on })),
    count("line", s.backlog),
    failed,
  ];
}
