import { t } from "../i18n";
import type { LiveController, LiveState } from "../live/controller";
import { formatCount, formatRate } from "../live/format";
import { currentHealth } from "../live/healthWindow";
import { latencyDuration } from "../live/latencyFormat";
import type { DiagramFile } from "../model/types";

// What Live measures at one component or connection, in the words of someone on call. The same counts as Live's badges
// and cards (docs/SIMULATION.md), and nothing worked out from settings: a reading is evidence.

export interface Reading {
  key: string;
  label: string;
  value: string;
}

const WINDOW = 10_000;
/** How many requests got across each connection in the last ten seconds: Live counts them from the start. */
export class Crossings {
  #seen: { time: number; delivered: Record<string, number> }[] = [];
  observe({ snapshot }: LiveState): void {
    const { time, edges } = snapshot;
    const last = this.#seen.at(-1);
    if (last && time < last.time) this.#seen = [];
    else if (last && time - last.time < 1_000) return;
    this.#seen.push({
      time,
      delivered: Object.fromEntries(Object.entries(edges).map(([id, edge]) => [id, edge.delivered])),
    });
    while (this.#seen.length > 1 && this.#seen[1].time <= time - WINDOW) this.#seen.shift();
  }
  recent(id: string, { snapshot }: LiveState): number {
    const delivered = snapshot.edges[id]?.delivered ?? 0;
    return Math.max(0, delivered - (this.#seen[0]?.delivered[id] ?? delivered));
  }
  /** From now on. The caller unsubscribes. */
  follow(controller: LiveController): () => void {
    const observe = () => this.observe(controller.getState());
    observe();
    return controller.subscribe(observe);
  }
}

export function readings(diagram: DiagramFile, state: LiveState, crossings: Crossings, id: string): Reading[] {
  const edge = diagram.edges.find((e) => e.id === id);
  if (edge) {
    const calls = state.snapshot.edges[id]?.calls;
    return [
      { key: "across", label: t("challenge.onCall.across"), value: formatCount(crossings.recent(id, state)) },
      { key: "out", label: t("challenge.onCall.out"), value: formatCount(calls?.inFlight ?? 0) },
      { key: "failed", label: t("challenge.onCall.failed"), value: formatCount(currentHealth(calls).failed) },
    ];
  }
  const s = state.snapshot.nodes[id];
  if (!s) return [];
  const failed = { key: "failed", label: t("challenge.onCall.failed"), value: formatCount(currentHealth(s).failed) };
  if (s.role === "source") {
    const out = diagram.edges.reduce(
      (sum, e) => sum + (e.from === id ? (state.snapshot.edges[e.id]?.calls?.inFlight ?? 0) : 0),
      0,
    );
    return [
      { key: "rate", label: t("challenge.onCall.answered"), value: formatRate(s.throughput) },
      { key: "out", label: t("challenge.onCall.out"), value: formatCount(out) },
      ...(s.latency?.samples
        ? [{ key: "time", label: t("challenge.onCall.time"), value: latencyDuration(s.latency.p95) }]
        : []),
      failed,
    ];
  }
  const busy = s.threads ? s.threads.working + s.threads.waiting : s.inFlight;
  const name = (edgeId: string) => {
    const to = diagram.edges.find((e) => e.id === edgeId)?.to;
    return diagram.nodes.find((n) => n.id === to)?.label ?? to ?? edgeId;
  };
  return [
    { key: "rate", label: t("challenge.onCall.handled"), value: formatRate(s.throughput) },
    {
      key: "busy",
      label: t("challenge.onCall.busy"),
      value:
        s.threads && Number.isFinite(s.threads.slots)
          ? t("challenge.onCall.of", { count: formatCount(busy), max: formatCount(s.threads.slots) })
          : formatCount(busy),
    },
    ...(s.threads?.waitingOn ?? []).map(([to, count]) => ({
      key: `waiting-${to}`,
      label: t("challenge.onCall.waiting", { name: name(to) }),
      value: formatCount(count),
    })),
    { key: "line", label: t("challenge.onCall.line"), value: formatCount(s.backlog) },
    failed,
  ];
}
