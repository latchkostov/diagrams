import type { RetryPolicy } from "../model/admission";
import type { Attempt, LogicalBranch } from "./attempt";
import type { EdgeSimState } from "./types";

export interface ResilienceState {
  breakerDispatches: readonly { state: string; sent: number; probes: number; units: number }[];
  queues?: readonly { queued: number; accounted?: number; limit?: number }[];
  time: number;
  inSystem: number;
  edges: Iterable<{
    id: string;
    retry?: { policy: RetryPolicy };
    breaker?: { state: { inFlight: number } };
    fallback?: object;
    calls: NonNullable<EdgeSimState["calls"]>;
  }>;
  calls: Iterable<{
    branches: ReadonlyMap<string, LogicalBranch>;
    outstanding?: ReadonlySet<string>;
    node?: { status: string };
    attempt?: Pick<Attempt, "degraded" | "outcome">;
  }>;
  logical: readonly { id: number; retry?: boolean; fallback?: string }[];
  nodes?: Iterable<{ degraded?: number; processed: number; undecided?: number }>;
  budgetDecisions: readonly {
    requests: number;
    retried: number;
    units: number;
    budget: NonNullable<RetryPolicy["budget"]>;
  }[];
}

/** Independent, opt-in oracle. R2 checks every admitted retry at its decision
 * time: expiring request buckets cannot retrospectively revoke an allowance. */
export function assertResilienceInvariants(state: ResilienceState): void {
  const check = (ok: boolean, rule: string) => {
    if (!ok) throw new Error(`${rule} @${state.time}`);
  };
  for (const q of state.queues ?? []) {
    check(q.accounted === undefined || Math.abs(q.queued - q.accounted) < 1e-8, "R4 queue accounting");
    check(q.queued >= -1e-8 && q.queued <= (q.limit ?? Infinity) + 1e-8, "R4 queue limit");
    if (!state.inSystem) check(q.queued === 0, "R6 idle queue");
  }
  const edges = new Map([...state.edges].map((e) => [e.id, e]));
  const events = new Set(state.logical.filter((e) => e.retry).map((e) => e.id));
  const answers = new Set(state.logical.filter((e) => e.fallback).map((e) => e.id));
  let backingOff = 0;
  const held = new Map<string, number>();
  for (const call of state.calls) {
    // F2: a cohort can't be more than wholly degraded, and is at least as degraded as each of its branches.
    const degraded = call.attempt?.degraded ?? 0;
    check(degraded >= 0 && degraded <= 1, "F2 degraded share");
    for (const [id, branch] of call.branches) {
      if (branch.held) {
        check(call.outstanding?.has(id) !== false, "R7 finished branch holds");
        held.set(id, (held.get(id) ?? 0) + branch.held.dots);
      }
      check((branch.degraded ?? 0) <= degraded, "F2 branch share");
      // F1: a branch its fallback is answering has exactly one answer on its way, and holds no other wait.
      if (branch.fallbackEvent !== undefined) {
        check(answers.delete(branch.fallbackEvent), "F1 missing fallback answer");
        check(branch.state === "fallback" && !!edges.get(id)?.fallback, "F1 fallback state");
        check(call.outstanding?.has(id) !== false && !call.attempt?.outcome, "F1 answered twice");
        check(call.node?.status !== "down", "F1 fallback of a down caller");
        check(branch.deadlineEvent === undefined && !branch.breakerPermit, "F1 fallback holds its attempt");
      } else check(branch.state !== "fallback" || !call.outstanding?.has(id), "F1 stuck fallback");
      const policy = edges.get(id)?.retry?.policy;
      if (!policy) continue;
      check(branch.attempt! >= 1 && branch.attempt! <= Math.min(10, policy.maxAttempts), "R1 attempts");
      if (branch.state === "backoff") {
        backingOff++;
        check(branch.retryEvent !== undefined && events.delete(branch.retryEvent), "R6 missing retry event");
      } else check(branch.retryEvent === undefined, "R6 stale retry event");
    }
  }
  check(answers.size === 0, "F1 orphan fallback answer");
  for (const node of state.nodes ?? []) {
    // F3: a degraded completion is a completion.
    check((node.degraded ?? 0) <= node.processed + 1e-7, "F3 degraded without completing");
    // F5: dropped work waits for a caller only while one is still running; an idle system has decided every loss.
    const undecided = node.undecided ?? 0;
    check(state.inSystem ? undecided >= -1e-7 : Math.abs(undecided) < 1e-7, "F5 undecided loss");
  }
  check(events.size === 0, "R6 orphan retry event");
  for (const gate of state.breakerDispatches) {
    check(gate.state !== "open", "R3 dispatch while open");
    if (gate.state === "half-open") {
      check(gate.probes - (gate.sent - gate.units) + 1e-9 >= Math.min(1, gate.units), "R3 probe gate");
      // A half-open breaker narrows a larger cohort to its remaining test calls: a batch never exceeds them.
      check(gate.sent <= gate.probes + 1e-9, "R3 probe batch");
    }
  }
  for (const gate of state.budgetDecisions) {
    const allowance = Math.max((gate.budget.minPerSec ?? 10) * 10, (gate.budget.percent / 100) * gate.requests);
    check(gate.retried + gate.units <= allowance + 1e-8, "R2 retry budget");
  }
  // R7: each edge's held gauge is what its open branches hold, no more and no less.
  for (const edge of edges.values())
    check(Math.abs(edge.calls.held - (held.get(edge.id) ?? 0)) < 1e-7, "R7 held gauge");
  for (const edge of edges.values())
    if (edge.retry) {
      const c = edge.calls;
      check(Math.abs(c.requests! + c.retried! - c.attempts! - c.shortCircuited!) < 1e-7, "R5 conservation");
      check(c.backingOff! >= -1e-8, "R6 negative backoff");
      // F4: only a finally failed call is answered by a fallback: every retry had a failure of its own.
      const settled = (c.fallback ?? 0) + (c.unanswered ?? 0);
      if (edge.fallback) check(settled <= c.failed - c.retried! + 1e-7, "F4 fallback without a final failure");
      else check(c.fallback === undefined, "F4 fallback without a policy");
      check((c.unansweredTimeouts ?? 0) <= Math.min(c.unanswered ?? 0, c.timedOut) + 1e-7, "F4 unanswered timeouts");
      if (!state.inSystem) {
        check(c.backingOff === 0 && c.held === 0, "R6 idle holds");
        // F4: once idle, every final failure was answered or counted as unanswered.
        if (edge.fallback)
          check(Math.abs(settled - c.failed + c.retried!) < 1e-7, "F4 a final failure neither answered nor not");
        check(!edge.breaker?.state.inFlight, "R6 idle probes");
      }
    }
  if (!state.inSystem) check(backingOff === 0, "R6 idle retry events");
}
