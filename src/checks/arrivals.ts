import type { Simulation } from "../model/types";
import type { HandledMessage } from "../sim/types";
import { isMonitoring } from "../model/outageEligibility";
import type { CompiledEdge } from "../sim/topology";
import { isBroker, type CheckContext } from "./context";

// Where traffic ends, for What breaks first. A message has arrived when a store has it, or when the last component on
// its way has handled it. A request whose caller waits has arrived when that caller has its answer, from a cache or not.
// A dead letter hasn't arrived (unless something sends it back to where traffic ends), and a copy for monitoring, or
// for a topic nobody reads, is beside the way. In a loop messages never leave there's no last component: each time
// round counts. Only questions about the diagram are answered here; what is counted comes from a run.

export interface Arrivals {
  /** For one run: how many times a message arrived by a component handling it. */
  counter(): (handled: HandledMessage) => number;
  /** Whether what gets to a component counts here: it's on a way to where traffic ends. */
  counts(node: string): boolean;
  /** Whether any place where traffic ends is on the way on from `node`, or from a caller that waits for it. */
  onTheWay(node: string, answers: boolean): boolean;
  /** Whether what is at one component can still get to another, along whatever connections. */
  leads(from: string, to: string): boolean;
}

type Graph = (id: string) => readonly CompiledEdge[];

function reach(starts: Iterable<string>, next: (id: string) => Iterable<string>): Set<string> {
  const seen = new Set<string>();
  const todo = [...starts];
  while (todo.length) {
    const id = todo.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const to of next(id)) if (!seen.has(to)) todo.push(to);
  }
  return seen;
}

/** Components on a loop no message leaves: each always passes on to another of them, never to a chance or a choice. */
function endlessLoops(ctx: CheckContext, main: Graph): Set<string> {
  const always = (e: CompiledEdge) => (e.share ?? 1) >= 1 && !e.filter;
  const stay = new Set(ctx.nodes.keys());
  for (let again = true; again;) {
    again = false;
    for (const id of stay) {
      const out = main(id);
      const role = ctx.role(id);
      const keeps =
        role === "gateway"
          ? out.length > 0 && out.every((e) => stay.has(e.to))
          : role !== "sink" && out.some((e) => always(e) && stay.has(e.to));
      if (!keeps) {
        stay.delete(id);
        again = true;
      }
    }
  }
  const within = (id: string) => main(id).flatMap((e) => (stay.has(e.to) ? [e.to] : []));
  return new Set([...stay].filter((id) => reach(within(id), within).has(id)));
}

export function arrivalsOf(ctx: CheckContext, traffic: Pick<Simulation, "traffic" | "timeline">): Arrivals {
  const live = ctx.topology.edges.filter((e) => !e.deny);
  const by = (key: "from" | "to") => {
    const map = new Map<string, CompiledEdge[]>();
    for (const e of live) {
      const list = map.get(e[key]);
      if (list) list.push(e);
      else map.set(e[key], [e]);
    }
    return (id: string): readonly CompiledEdge[] => map.get(id) ?? [];
  };
  const out = by("from");
  const into = by("to");

  const monitoring = new Set(ctx.diagram.nodes.filter((n) => isMonitoring(n.stencil)).map((n) => n.id));
  /** Where a broker's exhausted messages go: whatever reaches these is a dead letter. */
  const deadLetters = new Set(live.filter((e) => e.dlq && isBroker(ctx, e.to)).map((e) => e.to));
  // What only leads to monitoring is part of it: the job that fills a dashboard, and the topic only that job reads.
  const watching = new Set(monitoring);
  for (let size = 0; size < watching.size;) {
    size = watching.size;
    for (const id of ctx.nodes.keys()) {
      const on = ctx.role(id) === "store" ? [] : out(id).filter((e) => !e.dlq);
      if (on.length && on.every((e) => watching.has(e.to))) watching.add(id);
    }
  }
  const beside = (id: string) => watching.has(id) || (isBroker(ctx, id) && !out(id).some((e) => !e.dlq));
  const main = new Map(
    [...ctx.nodes.keys()].map((id) => {
      const on = out(id).filter((e) => !e.dlq && !monitoring.has(e.to) && !deadLetters.has(e.to));
      const real = on.filter((e) => !beside(e.to));
      // What is beside the way counts only where it's all there is to arrive at.
      return [id, real.length || ctx.role(id) === "store" ? real : on];
    }),
  );
  const mainOut = (id: string) => main.get(id) ?? [];
  const mainNext = (id: string) => mainOut(id).map((e) => e.to);
  const mainIds = new Set([...main.values()].flat().map((e) => e.id));

  const sources = [
    ...traffic.traffic.map((p) => p.node),
    ...(traffic.timeline ?? []).flatMap((s) => (s.action.do === "inject" ? [s.action.node] : [])),
  ];
  // Nor does a source that only feeds monitoring, unless that is all the traffic there is.
  const others = sources.filter((id) => !watching.has(id));
  const way = reach(others.length ? others : sources, mainNext);
  const endless = endlessLoops(ctx, mainOut);
  const ends = (id: string) => ctx.role(id) === "store" || endless.has(id) || !mainOut(id).length;
  const from = new Map<string, Set<string>>();
  const waitedOnBy = (id: string) => into(id).flatMap((e) => (e.sync && !e.dlq ? [e.from] : []));

  return {
    counter() {
      /** The stores that did their part of a job still at work, by the job's message. */
      const stored = new Map<number, Set<string>>();
      return (h) => {
        if (!way.has(h.node)) return 0;
        if (h.answers) {
          if (h.job === undefined || ctx.role(h.node) !== "store") return 0;
          const by = stored.get(h.job);
          if (by) by.add(h.node);
          else stored.set(h.job, new Set([h.node]));
          return 0;
        }
        const stores = stored.get(h.id)?.size ?? 0;
        stored.delete(h.id);
        if (isBroker(ctx, h.node) || ends(h.node)) return ends(h.node) ? 1 : 0;
        // A job that passes work on arrives where that ends, and in the stores that answered it on the way.
        return h.to.some((id) => mainIds.has(id)) ? stores : 1;
      };
    },
    counts: (node) => way.has(node),
    onTheWay: (node, answers) =>
      [...reach(answers ? reach([node], waitedOnBy) : [node], mainNext)].some((id) => way.has(id) && ends(id)),
    leads(id, to) {
      let known = from.get(id);
      if (!known) from.set(id, (known = reach([id], (at) => out(at).map((e) => e.to))));
      return known.has(to);
    },
  };
}
