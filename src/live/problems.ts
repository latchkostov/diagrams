import type { EdgeSimState, NodeSimState } from "../sim/types";
import { cacheReadout } from "./cacheReadout";
import { currentHealth, retryPressure, threadsFull } from "./healthWindow";

type Calls = NonNullable<EdgeSimState["calls"]>;

export type ProblemKey =
  | "down"
  | "timeout"
  | "threads"
  | "breaker"
  | "cold"
  | "retry"
  | "lag"
  | "loss"
  | "failed"
  | "memory"
  | "rejected"
  | "shed"
  | "unread"
  | "failover"
  | "paused"
  | "waiting";
/** What goes wrong with the work itself, as opposed to what makes it wait. */
export const FAILING: ReadonlySet<ProblemKey> = new Set(["down", "timeout", "loss", "failed", "rejected", "shed"]);

/** A fallback answered every call that failed lately. */
export const allAnswered = (c: EdgeSimState["calls"]) => currentHealth(c).answered > 0 && !currentHealth(c).unanswered;
/** Retries add load: as the health window settled it, or as it is now for calls nothing watches. */
export const retrying = (c: Calls) => currentHealth(c).pressed ?? retryPressure(c);

/**
 * What needs attention at a component now, worst first. The one verdict: cards, the inspector, zoomed-out tiles and
 * collapsed boundaries all ask it, and "Healthy" means it found nothing.
 */
export function nodeProblems(
  s: NodeSimState,
  calls = currentHealth(s).calls,
  growing = currentHealth(s).growing,
): { key: ProblemKey; count: number }[] {
  const recent = currentHealth(s);
  const broker = ["queue", "topic", "stream"].includes(s.role);
  const breakers = calls.filter((c) => currentHealth(c).breaker);
  // In the order they are told: a deliberate product priority. Counters describe recorded outcomes, never invented state.
  const found: Record<ProblemKey, number | boolean | undefined> = {
    down: s.status === "down",
    // Only what no fallback answered: a caller that kept answering has nothing to attend to.
    timeout: calls.reduce((n, c) => n + currentHealth(c).unansweredTimeouts, 0),
    threads: recent.pressed ?? threadsFull(s),
    breaker: !breakers.every(allAnswered),
    cold: cacheReadout(s)?.warming,
    retry: Math.max(0, ...calls.filter(retrying).map((c) => c.windowAttempts! / c.windowRequests!)),
    lag: growing && broker && !s.noConsumer,
    // Dead-lettered messages were moved, not lost: the dead-letter queue keeps them for reading or redrive.
    loss: recent.dropped,
    failed: recent.failed,
    memory: s.resources?.unsafe,
    // Queue shedding increments rejected too; report each refusal once, in the same health window.
    rejected: recent.rejected - recent.shed,
    shed: recent.shed,
    // What nobody reads is kept, not behind: a topic or stream is fine like that, a queue only until it fills up.
    unread: growing && s.noConsumer && s.role === "queue",
    failover: s.failingOver,
    paused: s.status === "paused",
    waiting: growing && !broker,
  };
  return Object.entries(found).flatMap(([key, n]) =>
    Number(n ?? 0) > 0 ? [{ key: key as ProblemKey, count: Number(n) }] : [],
  );
}

/** What a collapsed boundary reads of each component inside it. */
export const nodeHealth = (s: NodeSimState) => ({ ...currentHealth(s), attention: nodeProblems(s).length > 0 });
