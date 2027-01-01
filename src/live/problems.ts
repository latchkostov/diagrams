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

/** A topic or a stream nobody reads keeps its messages and is fine; a queue nobody reads only until it fills up. */
export const fallsBehind = (s: NodeSimState) => currentHealth(s).growing && (!s.noConsumer || s.role === "queue");

export type Problem = { key: ProblemKey; count: number };
const known = new WeakMap<object, readonly Problem[]>();
/**
 * What needs attention at a component now, worst first. The one verdict: cards, the inspector, zoomed-out tiles and
 * collapsed boundaries all ask it, and "Healthy" means it found nothing. A component that was watched is judged once
 * per look at the run, however many places ask and however long the run stands still.
 */
export function nodeProblems(s: NodeSimState, own?: NonNullable<EdgeSimState["calls"]>[]): readonly Problem[] {
  const recent = currentHealth(s);
  // A new look at the run makes a new reading, which forgets what was said of the one before.
  const judged = own ? undefined : known.get(recent);
  if (judged) return judged;
  const calls = own ?? recent.calls;
  const broker = ["queue", "topic", "stream"].includes(s.role);
  const behind = fallsBehind(s);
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
    lag: behind && broker && !s.noConsumer,
    // Dead-lettered messages were moved, not lost: the dead-letter queue keeps them for reading or redrive.
    loss: recent.dropped,
    failed: recent.failed,
    memory: s.resources?.unsafe,
    // Queue shedding increments rejected too; report each refusal once, in the same health window.
    rejected: recent.rejected - recent.shed,
    shed: recent.shed,
    unread: behind && s.noConsumer,
    failover: s.failingOver,
    paused: s.status === "paused",
    waiting: behind && !broker,
  };
  const problems: Problem[] = [];
  for (const key in found) {
    const count = Number(found[key as ProblemKey] ?? 0);
    if (count > 0) problems.push({ key: key as ProblemKey, count });
  }
  if (!own && recent !== currentHealth(undefined)) known.set(recent, problems);
  return problems;
}
