import type { Particle, RealSimSnapshot, SimSnapshot } from "../../sim/types";
import type { currentHealth } from "../../live/healthWindow";
import type { DecorationInput } from "../../live/decorations";
import type { SlowFrame } from "../../live/slowmo/script";
import type { ChipState } from "../lowZoom";
import { GROUP_PREFIX, type DiagramFlowEdge, type FlowNode } from "../types";
import type { Summary } from "./project";
import { insides, TroubleInside, type CardTrouble } from "./trouble";

// Live on a summary. The run is always over the whole diagram: the engine, its events and its results never see any of
// this. Live asks for what it draws, once per frame, and gets it with every id as drawn: a connection's messages on its
// line, a component's losses on its card, and nothing for what happens inside a card. Everything Live gives this code
// comes as an argument, and only types are imported, so neither download needs the other.

type Spotlight = DecorationInput["spotlight"];

export interface LiveSummary {
  /**
   * The run as drawn. `real` is what Live last published, in real messages: from it, each card's trouble and each
   * line's rate. `runs` tells one stretch of a run from the next (a seek, a restart).
   */
  run(
    snapshot: SimSnapshot,
    real: RealSimSnapshot,
    health: typeof currentHealth,
    runs: WeakMap<SimSnapshot, object>,
  ): SimSnapshot;
  /** Components → what stands for them on screen, each once. */
  at(ids: Iterable<string>): string[];
  spot(spotlight: Spotlight): Spotlight;
  /** A slow-motion frame, as drawn. */
  slow(frame: SlowFrame | null): SlowFrame | null;
  /** For Checks: the line a connection is drawn as, or the card it or a component is in, or the thing itself. */
  drawnFor(id: string): string;
  trouble(card: string): CardTrouble | undefined;
  /** Messages a second on a line for several connections, over the last ten seconds of the run. */
  rate(line: string): number | undefined;
  subscribe(listener: () => void): () => void;
}
/** On the canvas's own store, as the zoomed-out tiles are, while something is collapsed. */
export type SummaryStore = ChipState & { ldSummary?: LiveSummary };

const RATE_WINDOW = 10_000;
const RATE_SAMPLE = 1_000;

/** What a run has shown so far. It outlives one summary: collapsing another boundary doesn't forget an outage. */
export class SummaryRun {
  #inside = new TroubleInside();
  #real?: RealSimSnapshot;
  #run: unknown;
  #samples: { time: number; edges: SimSnapshot["edges"] }[] = [];
  #listeners = new Set<() => void>();
  #known = "";
  trouble = new Map<string, CardTrouble>();
  nodes: readonly FlowNode[] = [];
  edges: readonly DiagramFlowEdge[] = [];

  /** The document, as it is now. */
  show(nodes: readonly FlowNode[], edges: readonly DiagramFlowEdge[]) {
    this.nodes = nodes;
    this.edges = edges;
  }

  observe(real: RealSimSnapshot, health: typeof currentHealth, run: unknown, inside: () => ReturnType<typeof insides>) {
    if (real === this.#real) return;
    this.#real = real;
    if (run !== this.#run) this.#samples = [];
    this.#run = run;
    const last = this.#samples.at(-1);
    if (!last || real.time - last.time >= RATE_SAMPLE) {
      this.#samples.push(real);
      while (this.#samples.length > 2 && this.#samples[1].time <= real.time - RATE_WINDOW) this.#samples.shift();
      this.#tell();
    }
    this.trouble = this.#inside.read(real, inside(), health, run);
    const now = JSON.stringify([...this.trouble]);
    if (now === this.#known) return;
    this.#known = now;
    this.#tell();
  }

  rate(own: readonly string[]): number | undefined {
    const [from, to] = [this.#samples[0], this.#samples.at(-1)];
    if (!from || !to || from === to) return undefined;
    const sum = (s: typeof from) => own.reduce((n, id) => n + (s.edges[id]?.delivered ?? 0), 0);
    return (Math.max(0, sum(to) - sum(from)) * 1000) / (to.time - from.time);
  }

  /** Live ended. */
  clear() {
    this.#real = undefined;
    this.#samples = [];
    this.trouble = new Map();
    this.#known = "";
    this.#inside = new TroubleInside();
    this.#tell();
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  #tell() {
    for (const listener of this.#listeners) listener();
  }
}

/** Same text, same drawing: a new name or a moved component keeps what Live has. */
export const drawnKey = ({ drawnAs, cardOf }: Pick<Summary, "drawnAs" | "cardOf">) =>
  JSON.stringify([...drawnAs, ...cardOf]);

export function liveSummary({ drawnAs, cardOf }: Pick<Summary, "drawnAs" | "cardOf">, seen: SummaryRun): LiveSummary {
  /** Line → its connections. */
  const lines = new Map<string, string[]>();
  for (const [id, line] of drawnAs) {
    const own = lines.get(line);
    if (own) own.push(id);
    else lines.set(line, [id]);
  }
  const place = (id: string) => (cardOf.has(id) ? GROUP_PREFIX + cardOf.get(id)! : id);
  const at = (ids: Iterable<string>) => [...new Set([...ids].map(place))];
  let named: { nodes: readonly FlowNode[]; inside: ReturnType<typeof insides> } | undefined;
  const inside = () => {
    const now = seen.nodes;
    if (named?.nodes !== now) named = { nodes: now, inside: insides(now, { cardOf }) };
    return named.inside;
  };

  const onLines = (snapshot: SimSnapshot) => {
    const out: SimSnapshot["edges"] = {};
    for (const [line, own] of lines) {
      const [first] = own;
      const e = snapshot.edges[first];
      if (own.length === 1) {
        if (e) out[line] = e;
        continue;
      }
      const sum = { id: line, delivered: 0, active: 0 };
      for (const id of own) {
        sum.delivered += snapshot.edges[id]?.delivered ?? 0;
        sum.active += snapshot.edges[id]?.active ?? 0;
      }
      out[line] = sum;
    }
    return out;
  };
  const onCards = (snapshot: SimSnapshot) => {
    // What's inside a card stays in the list: nothing is drawn for it, and when its boundary opens Live has seen its
    // counts, so old failures don't flash as new ones.
    const out = { ...snapshot.nodes };
    for (const [id, card] of cardOf) {
      const n = snapshot.nodes[id];
      if (!n) continue;
      const own = (out[GROUP_PREFIX + card] ??= {
        ...{ id: GROUP_PREFIX + card, role: "none", status: "up", backlog: 0, lag: {}, inFlight: 0, processed: 0 },
        ...{ failed: 0, deadLettered: 0, dropped: 0, throughput: 0 },
      } as SimSnapshot["nodes"][string]);
      own.failed += n.failed;
      own.deadLettered += n.deadLettered;
      own.dropped += n.dropped;
    }
    return out;
  };
  /** A line that stands for several is cut when all of them are. */
  const cuts = (faults: SimSnapshot["faults"]) => {
    const cut = new Set(faults?.flatMap((f) => (f.kind === "link" && f.cut ? [f.edge] : [])));
    if (!cut.size) return faults;
    return [
      ...faults!.filter((f) => f.kind !== "link"),
      ...[...lines].flatMap(([edge, own]) =>
        own.every((id) => cut.has(id)) ? [{ kind: "link" as const, edge, cut: true }] : [],
      ),
    ];
  };

  let was: SimSnapshot | undefined;
  let drawn: SimSnapshot;
  let stretch: { real?: object; own: object } = { own: {} };
  const draw = (snapshot: SimSnapshot): SimSnapshot => {
    const particles: Particle[] = [];
    for (const p of snapshot.particles) {
      const edgeId = drawnAs.get(p.edgeId);
      if (edgeId === p.edgeId) particles.push(p);
      else if (edgeId !== undefined) particles.push({ ...p, edgeId });
    }
    // Counts are added up when they're read: the frames between Live's updates only move particles.
    let perLine: SimSnapshot["edges"] | undefined;
    let perCard: SimSnapshot["nodes"] | undefined;
    return {
      ...snapshot,
      particles,
      faults: cuts(snapshot.faults),
      get edges() {
        return (perLine ??= onLines(snapshot));
      },
      get nodes() {
        return (perCard ??= onCards(snapshot));
      },
    };
  };

  let slow: { from: SlowFrame; to: SlowFrame } | undefined;
  const slowed = (f: SlowFrame): SlowFrame => {
    const line = <T extends { edge: string }>(x: T): T[] => {
      const edge = drawnAs.get(x.edge);
      return edge === undefined ? [] : [{ ...x, edge }];
    };
    const node = <T extends { node: string }>(x: T): T => ({ ...x, node: place(x.node) });
    /** Its last word per place: two components of one card were visited at different times. */
    const visited = new Map(f.visited.map((v) => [place(v.node), node(v)]));
    return {
      ...f,
      dots: f.dots.flatMap((d): SlowFrame["dots"] => {
        if (d.edge !== undefined) return line({ ...d, edge: d.edge });
        const [anchor] = d.anchor ? line(d.anchor) : [];
        return anchor ? [{ ...d, anchor }] : [];
      }),
      rings: f.rings.map(node),
      flashes: f.flashes.map(node),
      queues: f.queues.flatMap((q) => line(q.anchor).map((anchor) => ({ ...q, anchor }))),
      lit: f.lit.flatMap(line),
      landings: f.landings.flatMap(line),
      // Said at the card when it happens inside one.
      captions: f.captions.map((c) => {
        const edge = c.edge === undefined ? undefined : drawnAs.get(c.edge);
        const [anchor] = c.anchor ? line(c.anchor) : [];
        const by = c.edge ?? c.anchor?.edge;
        const inner = by !== undefined && !drawnAs.has(by) ? seen.edges.find((e) => e.id === by)?.source : undefined;
        const at = c.node ?? inner;
        return { ...c, edge, anchor, node: at === undefined ? undefined : place(at) };
      }),
      visited: [...visited.values()],
      frontier: at(f.frontier),
    };
  };
  return {
    run(snapshot, real, health, runs) {
      const run = runs.get(snapshot);
      seen.observe(real, health, run, inside);
      if (snapshot === was) return drawn;
      was = snapshot;
      drawn = draw(snapshot);
      if (run !== stretch.real) stretch = { real: run, own: {} };
      runs.set(drawn, stretch.own);
      return drawn;
    },
    at,
    spot: (s) =>
      s && {
        ...s,
        nodes: new Set(at(s.nodes)),
        edges: new Set([...s.edges].flatMap((id) => drawnAs.get(id) ?? [])),
      },
    slow(frame) {
      if (!frame) return null;
      if (slow?.from !== frame) slow = { from: frame, to: slowed(frame) };
      return slow.to;
    },
    drawnFor: (id) => drawnAs.get(id) ?? place(seen.edges.find((e) => e.id === id)?.source ?? id),
    trouble: (card) => seen.trouble.get(card),
    rate: (line) => seen.rate(lines.get(line) ?? []),
    subscribe: seen.subscribe,
  };
}
