import type { Particle, RealSimSnapshot, SimSnapshot } from "../../sim/types";
import type { nodeProblems } from "../../live/problems";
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
    problems: typeof nodeProblems,
    runs: WeakMap<SimSnapshot, object>,
  ): SimSnapshot;
  /** Components → what stands for them on screen, each once. */
  at(ids: Iterable<string>): string[];
  spot(spotlight: Spotlight): Spotlight;
  /** A slow-motion frame, as drawn. */
  slow(frame: SlowFrame | null): SlowFrame | null;
  trouble(card: string): CardTrouble | undefined;
  /** Cards say nothing of trouble meanwhile: for a picture of the diagram alone. */
  hush(on: boolean): void;
  /** Messages a second on a line for several connections, over the last ten seconds of the run. */
  rate(line: string): number | undefined;
  subscribe(listener: () => void): () => void;
}
/** On the canvas's own store, as the zoomed-out tiles are, while something is collapsed. */
export type SummaryStore = ChipState & { ldSummary?: LiveSummary };

const RATE_WINDOW = 10_000;
const RATE_SAMPLE = 1_000;

const runs = new WeakMap<object, SummaryRun>();
/** A canvas's own (by its store): opening the last card and closing it again doesn't forget an outage either. */
export function summaryRun(store: object): SummaryRun {
  let run = runs.get(store);
  if (!run) runs.set(store, (run = new SummaryRun()));
  return run;
}

/** What a run has shown so far. It outlives one summary: collapsing another boundary doesn't forget an outage. */
export class SummaryRun {
  #inside = new TroubleInside();
  /** What was read, and for which cards: a boundary closed while Live is paused is read from the same snapshot. */
  #read = new WeakMap<RealSimSnapshot, ReturnType<typeof insides>>();
  #run: unknown;
  /** Deliveries only: a whole snapshot would stay in memory with each. */
  #samples: { time: number; delivered: Map<string, number> }[] = [];
  #listeners = new Set<() => void>();
  trouble = new Map<string, CardTrouble>();
  hushed = false;
  nodes: readonly FlowNode[] = [];
  edges: readonly DiagramFlowEdge[] = [];

  /** The document, as it is now. */
  show(nodes: readonly FlowNode[], edges: readonly DiagramFlowEdge[]) {
    this.nodes = nodes;
    this.edges = edges;
  }

  observe(
    real: RealSimSnapshot,
    problems: typeof nodeProblems,
    run: unknown,
    inside: () => ReturnType<typeof insides>,
  ) {
    const inner = inside();
    if (this.#read.get(real) === inner) return;
    this.#read.set(real, inner);
    if (run !== this.#run || real.time < (this.#samples.at(-1)?.time ?? 0)) this.#samples = [];
    this.#run = run;
    const last = this.#samples.at(-1);
    let news = !last || real.time - last.time >= RATE_SAMPLE;
    if (news) {
      const delivered = new Map(Object.entries(real.edges).map(([id, e]) => [id, e.delivered]));
      this.#samples.push({ time: real.time, delivered });
      while (this.#samples.length > 2 && this.#samples[1].time <= real.time - RATE_WINDOW) this.#samples.shift();
    }
    const before = this.trouble;
    this.trouble = this.#inside.read(real, inner, problems, run);
    news ||= before.size !== this.trouble.size;
    // A card whose trouble reads the same keeps it, and isn't drawn again.
    for (const [card, now] of this.trouble) {
      const was = before.get(card);
      if (was && (Object.keys(now) as (keyof CardTrouble)[]).every((k) => was[k] === now[k]))
        this.trouble.set(card, was);
      else news = true;
    }
    if (news) this.#tell();
  }

  rate(own: readonly string[]): number | undefined {
    const [from, to] = [this.#samples[0], this.#samples.at(-1)];
    if (!from || !to || from === to) return undefined;
    const sum = (s: typeof from) => own.reduce((n, id) => n + (s.delivered.get(id) ?? 0), 0);
    return (Math.max(0, sum(to) - sum(from)) * 1000) / (to.time - from.time);
  }

  hush(on: boolean) {
    this.hushed = on;
    this.#tell();
  }

  /** Live ended. */
  clear() {
    this.#read = new WeakMap();
    this.#samples = [];
    this.hushed = false;
    this.trouble = new Map();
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
    // Every frame reads this: nothing is said of what's inside a card but what the card has of it.
    const out: SimSnapshot["nodes"] = {};
    for (const id in snapshot.nodes) {
      const n = snapshot.nodes[id];
      const card = cardOf.get(id);
      if (card === undefined) {
        out[id] = n;
        continue;
      }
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
    // Counts are added up when they're read, once a frame.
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
    trouble: (card) => (seen.hushed ? undefined : seen.trouble.get(card)),
    hush: (on) => seen.hush(on),
    rate: (line) => seen.rate(lines.get(line) ?? []),
    subscribe: seen.subscribe,
  };
}
