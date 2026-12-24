import type { LogicalBranch } from "../attempt";
import { removeDue } from "../dueHeap";
import { fallbackCovers, fallbackDelay } from "../fallback";
import { recordRetryWindow, type OutcomeKind } from "../retryPolicy";
import type { SimEventKind, TraceStep, TraceStepKind } from "../types";
import type { Call, Edge, Logical, Message, Node } from "./model";

/** Event-log wording, English like the engine's other events. The trace carries the cause itself. */
const REASONS: Partial<Record<OutcomeKind, string>> = {
  "callee-down": "it is down",
  "upstream-timeout": "a call it makes timed out",
  shed: "it shed the request",
  quota: "throttled",
  deadline: "timed out",
  "breaker-open": "breaker open",
};

/**
 * Caller fallbacks (docs/SIMULATION.md, "Fallbacks"). A call that has finally failed keeps its branch open for the
 * fallback's own time, then answers it as a success. The failed attempt was already counted, and already fed the
 * breaker and the retry window. What the answer cost travels as a share: how much of a cohort was answered by a
 * fallback, here or further down, so partial dots count at their real size at every scale.
 */
export function createFallbacks(
  time: () => number,
  calls: () => ReadonlyMap<number, Call>,
  logical: () => Logical[],
  logicalIndices: () => Map<number, number>,
  nextLogical: () => number,
  schedule: (event: Logical) => void,
  dotsOf: (message?: { represented?: number }) => number,
  sizeOf: (message?: { represented?: number }) => number,
  cancelPending: (edge: Edge, callId: number) => void,
  holdCallEdge: (call: Call, edge: Edge) => void,
  settleAside: (call: Call, edge: Edge, ok: boolean, cause: OutcomeKind) => void,
  log: (kind: SimEventKind, node: Node, message?: Message, detail?: string) => void,
  step: (message: Message, kind: TraceStepKind, node: string, extra?: Partial<TraceStep>) => void,
) {
  /** The requests a branch started with: one for a fetch its whole cohort shares, else its caller's cohort. */
  function branchBase(call: Call, edge: Edge): number {
    const fetch = call.aside?.get(edge.id);
    return fetch?.key !== undefined ? fetch.size : sizeOf(call.work.message);
  }

  /** Adds a branch's share. Branches run for the same requests, so the join is as degraded as its worst branch. */
  function degrade(call: Call, branch: LogicalBranch, share: number): void {
    const total = (branch.degraded ?? 0) + share;
    branch.degraded = total > 1 - 1e-9 ? 1 : total;
    call.attempt.degraded = Math.max(call.attempt.degraded ?? 0, branch.degraded);
  }

  function count(edge: Edge, dots: number, units: number): void {
    edge.calls.fallback = (edge.calls.fallback ?? 0) + dots;
    recordRetryWindow(edge.retry!.window, time(), "fallback", units);
  }

  /** Work an answer made good: dropped below `edge`, but no request lost it. */
  function recover(edge: Edge, loss: { dots: number }): void {
    edge.from.recovered = (edge.from.recovered ?? 0) + loss.dots;
    loss.dots = 0;
  }

  /** Offers dropped work to every fallback up the chain of calls it was dropped under. */
  function lostBelow(message: Message, via: Edge | undefined, dots: number): void {
    const loss = { dots };
    while (loss.dots && via?.sync && message.returnCall !== undefined) {
      const call = calls().get(message.returnCall);
      const branch = call?.branches.get(via.id);
      if (!call || !branch) return;
      // One that already answered (a timeout, then work it no longer waits for) makes it good at once.
      if (via.fallback && branch.degraded === 1) recover(via, loss);
      else if (via.fallback) (branch.losses ??= []).push(loss);
      message = call.work.message;
      via = call.work.via;
    }
  }

  function report(edge: Edge, message: Message, cause: OutcomeKind): void {
    log("fallback", edge.from, message, `${edge.to.label}: ${REASONS[cause] ?? "failed"}`);
    if (message.family.trace) step(message, "fallback", edge.from.id, { edge: edge.id, reason: cause });
  }

  return [
    /**
     * Takes over a call that finally failed with `cause`; `dots` is what its failure counted. False leaves the
     * failure to its caller: nothing covers it, the caller itself is down, or a background refresh has no reader.
     */
    function startFallback(call: Call, edge: Edge, cause: OutcomeKind, dots?: number): boolean {
      const flight = call.work.cacheFlight;
      if (
        !edge.fallback ||
        !fallbackCovers(cause) ||
        call.attempt.outcome ||
        call.node.status === "down" ||
        (flight && !flight.waiters.length)
      )
        return false;
      const branch = call.branches.get(edge.id)!;
      // A deadline can expire while the call still waits for a connection.
      cancelPending(edge, call.id);
      branch.state = "fallback";
      // Released as charged, across live scale edits. A reader sharing another caller's fetch made no call of its own.
      branch.fallbackDots = dots;
      if (dots === undefined) holdCallEdge(call, edge);
      branch.fallbackEvent = nextLogical();
      schedule({
        id: branch.fallbackEvent,
        end: time() + fallbackDelay(edge.fallback),
        edge,
        call: call.id,
        ok: true,
        fallback: cause,
      });
      const fetch = call.aside?.get(edge.id);
      if (fetch) {
        // The fetch itself failed: nothing is stored, and each waiting reader answers for itself.
        (fetch.causes ??= new Map()).set(edge.id, cause);
        settleAside(call, edge, true, cause);
      }
      return true;
    },
    function answerFallback(call: Call, edge: Edge, cause: OutcomeKind): void {
      const branch = call.branches.get(edge.id)!;
      if (branch.fallbackDots !== undefined)
        count(edge, branch.fallbackDots, sizeOf(branch.represented === undefined ? call.work.message : branch));
      for (const loss of branch.losses ?? []) recover(edge, loss);
      branch.fallbackEvent = branch.fallbackDots = branch.losses = undefined;
      degrade(call, branch, 1);
      report(edge, call.work.message, cause);
    },
    /** Part of a cohort was refused while the rest went on: that part is answered at its real size, now. */
    function refusedPart(call: Call, edge: Edge, refused: Message, cause: OutcomeKind): void {
      if (!edge.fallback) return;
      count(edge, dotsOf(refused), sizeOf(refused));
      degrade(call, call.branches.get(edge.id)!, sizeOf(refused) / branchBase(call, edge));
      report(edge, refused, cause);
    },
    /** A reply whose own work was partly answered by a fallback further down. */
    function degradedReply(call: Call, edge: Edge, share: number): void {
      const branch = call.branches.get(edge.id)!;
      const size = branch.represented ?? sizeOf(call.work.message);
      degrade(call, branch, share * Math.min(1, size / branchBase(call, edge)));
    },
    lostBelow,
    function cancelFallback(call: Call, edge: Edge): void {
      const branch = call.branches.get(edge.id)!;
      if (branch.fallbackEvent === undefined) return;
      removeDue(logical(), branch.fallbackEvent, logicalIndices());
      branch.fallbackEvent = branch.fallbackDots = undefined;
      branch.state = "failed";
    },
  ] as const;
}
