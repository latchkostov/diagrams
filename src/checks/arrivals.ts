import type { Simulation } from "../model/types";
import type { HandledMessage } from "../sim/types";
import { stencilRelation } from "../stencils/relations";
import type { CompiledEdge } from "../sim/topology";
import { isBroker, type CheckContext } from "./context";

// Where traffic ends, for What breaks first. A message has arrived when a store has it, or when the last component on
// its way has handled it. A request whose caller waits has arrived when that caller has its answer, from a cache or not.
// A dead letter hasn't arrived (unless something sends it back to where traffic ends), and a copy for monitoring, or
// for a topic nobody reads, is beside the way. In a loop messages never leave there's no last component: each time
// round counts. Only questions about the diagram are answered here; what is counted comes from a run.

export const isMonitoring = (stencil: string) => stencilRelation(stencil).in === "telemetry";

export interface Arrivals {
  /** Whether this message's way ended at the component that handled it. */
  arrived(handled: HandledMessage): boolean;
  /** Queues and topics nobody reads that are all a message goes to: being put there is arriving. */
  shelves: readonly string[];
  /**
   * Nodes an outage of `node` can reach: everything after it and after whatever sends to it, and what shares those with
   * it: callers that wait for one (`answering`), and queues read by one.
   */
  touched(node: string, answering: ReadonlySet<string>): ReadonlySet<string>;
  /** Whether everything that arrives at `end` comes by `node`, or has to call it. `calls`: callers wait for `node`. */
  dependsOn(end: string, node: string, calls: boolean): boolean;
  /** Whether any of `ends` is on the way on from `node`, or from a caller that waits for it. */
  onTheWay(node: string, ends: ReadonlySet<string>, calls: boolean): boolean;
  /**
   * Ends that stand in for each other when `node` is down: the other targets of its load balancer, the consumers it
   * shares a queue with, a cache and what's behind it. A message that arrived at another of them did arrive.
   */
  standIns(node: string, caches: ReadonlySet<string>): ReadonlySet<string>[];
}

type Graph = (id: string) => readonly CompiledEdge[];

function reach(starts: Iterable<string>, next: (id: string) => Iterable<string>, without?: string): Set<string> {
  const seen = new Set<string>();
  const todo = [...starts];
  while (todo.length) {
    const id = todo.pop()!;
    if (seen.has(id) || id === without) continue;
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
  const unread = (id: string) => isBroker(ctx, id) && !out(id).some((e) => !e.dlq);
  const onward = (e: CompiledEdge) => !e.dlq && !monitoring.has(e.to) && !deadLetters.has(e.to);
  const main = new Set(
    live.filter((e) => onward(e) && !(unread(e.to) && out(e.from).some((o) => onward(o) && !unread(o.to)))),
  );
  const mainOut = (id: string) => out(id).filter((e) => main.has(e));
  const mainNext = (id: string) => mainOut(id).map((e) => e.to);
  const mainIds = new Set([...main].map((e) => e.id));

  const starts = [
    ...traffic.traffic.map((p) => p.node),
    ...(traffic.timeline ?? []).flatMap((s) => (s.action.do === "inject" ? [s.action.node] : [])),
  ];
  const way = reach(starts, mainNext);
  const endless = endlessLoops(ctx, mainOut);

  const next = (id: string) => out(id).map((e) => e.to);
  const back = (id: string) => into(id).map((e) => e.from);
  const waitsFor = (id: string) => out(id).flatMap((e) => (e.sync && !e.dlq ? [e.to] : []));
  const waitedOnBy = (id: string) => into(id).flatMap((e) => (e.sync && !e.dlq ? [e.from] : []));

  return {
    arrived: (h) =>
      !h.answers &&
      way.has(h.node) &&
      (ctx.role(h.node) === "store" || endless.has(h.node) || !h.to.some((id) => mainIds.has(id))),
    shelves: [...way].filter((id) => unread(id)),
    touched: (node, answering) =>
      reach(reach([node], back), (id) => [
        ...next(id),
        ...(answering.has(id) ? waitedOnBy(id) : []),
        ...back(id).filter((from) => isBroker(ctx, from)),
      ]),
    dependsOn: (end, node, calls) =>
      !reach(starts, mainNext, node).has(end) || (calls && reach([end], waitsFor).has(node)),
    onTheWay: (node, ends, calls) =>
      [...reach(calls ? reach([node], waitedOnBy) : [node], mainNext)].some((id) => ends.has(id)),
    standIns(node, caches) {
      const sets: Set<string>[] = [];
      for (const e of into(node)) if (ctx.role(e.from) === "gateway") sets.push(reach(mainNext(e.from), mainNext));
      for (const group of [...ctx.topology.groups.values()].flat()) {
        const consumers = group.edges.filter((e) => !e.deny).map((e) => e.to);
        if (new Set(consumers).size > 1 && reach(consumers, next).has(node)) sets.push(reach(consumers, mainNext));
      }
      for (const cache of caches) if (reach([cache], next).has(node)) sets.push(reach([cache], mainNext));
      return sets;
    },
  };
}
