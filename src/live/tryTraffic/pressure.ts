import type { SimEngine } from "../../sim/types";
import type { Books } from "./books";

// When too much was asked of a component, for Try it in the simulation. A message that is lost while nothing waits, and no
// limit turns anything away, isn't lost to traffic: it would have been lost by itself.

/** How long after an answer is overdue the loss may still be noticed further up. */
const NOTICE_MS = 1000;
const FIELDS = ["rejected", "dropped", "failed", "deadLettered"] as const;
type Field = (typeof FIELDS)[number];
/** What a component did that can be too much traffic's doing, and the counters that say so. */
export type Loss = "refused" | "lost" | "dead";

/** To be told of every step. `deadlineMs`: the longest any caller waits. */
export function watchPressure(engine: SimEngine, { nodes, topology, calls, dependsOn }: Books, deadlineMs: number) {
  const zero = () => ({ rejected: 0, dropped: 0, failed: 0, deadLettered: 0 });
  const watched = nodes.map(({ id, broker, shares }) => ({
    id,
    broker,
    shares,
    groups: broker ? (topology.groups.get(id) ?? []).map((g) => g.name) : [],
    calls: calls.filter((e) => e.from === id).map((e) => e.id),
    /** So far, and how much of it came while there was pressure here, or at what it depends on. */
    seen: zero(),
    pressed: zero(),
    broken: 0,
    /** Whether work waited here a step ago: what has just come does for one step, with slots free too. */
    waited: false,
    /** When there was last any here. */
    at: -Infinity,
  }));
  const byId = new Map(watched.map((w) => [w.id, w]));
  const behind = new Map(nodes.map(({ id }) => [id, [id, ...dependsOn(id)].flatMap((n) => byId.get(n) ?? [])]));
  const since = new Map<string, number>();
  const measure = (node: string, field: Field | "backlog" | "inFlight" | "shortCircuited") =>
    engine.measure({ node, field }) ?? 0;
  return {
    step(at: number) {
      const now = watched.map((w) => {
        const counts = zero();
        for (const field of FIELDS) counts[field] = measure(w.id, field);
        const broken = w.calls.length ? measure(w.id, "shortCircuited") : 0;
        const waits =
          (w.broker
            ? w.groups.some((group) => engine.measure({ node: w.id, field: "lag", group })! > 1e-6)
            : measure(w.id, "backlog") > 1e-6) || w.calls.some((id) => engine.queuedCalls(id) > 0);
        // Work waits for a slot or for a connection, a limit turned some away, or a breaker let none through.
        if (
          (waits && w.waited) ||
          counts.rejected > w.seen.rejected ||
          broken > w.broken ||
          // Or several share the processor time of one replica.
          (w.shares && measure(w.id, "inFlight") > (engine.fleet(w.id)?.ready ?? Infinity))
        )
          w.at = at;
        w.waited = waits;
        w.broken = broken;
        return counts;
      });
      watched.forEach((w, i) => {
        const counts = now[i];
        const more = (field: Field) => counts[field] - w.seen[field];
        if (
          FIELDS.some((field) => more(field) > 1e-6) &&
          behind.get(w.id)!.some((b) => at - b.at <= deadlineMs + NOTICE_MS)
        ) {
          const note = (what: Loss, is: boolean) =>
            is && !since.has(`${what} ${w.id}`) && since.set(`${what} ${w.id}`, at);
          note("refused", more("rejected") > 1e-6);
          note("lost", more("dropped") > 1e-6);
          note("dead", more("deadLettered") > 1e-6 || (!!w.broker && more("dropped") > 1e-6));
          for (const field of FIELDS) w.pressed[field] += more(field);
        }
        w.seen = counts;
      });
    },
    /** When it first lost something like that under pressure. */
    since: (what: Loss, id: string) => since.get(`${what} ${id}`),
    /** What it lost under pressure, at the most. */
    pressed(id: string) {
      const { rejected, dropped, failed, deadLettered } = byId.get(id)?.pressed ?? zero();
      return rejected + deadLettered + Math.max(dropped, failed);
    },
  };
}
