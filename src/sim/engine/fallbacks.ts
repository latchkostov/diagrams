import type { LogicalBranch } from "../attempt";
import { removeDue } from "../dueHeap";
import { fallbackCovers, fallbackDelay } from "../fallback";
import { recordRetryWindow, type OutcomeKind } from "../retryPolicy";
import type { SimEventKind, TraceStep, TraceStepKind } from "../types";
import type { Cover } from "../covers";
import type { Call, Edge, Logical, Message, Node, Work } from "./model";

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
    answered(edge, dots);
  }

  /** A final failure on a call with a fallback that nothing answers: not covered, or its caller ended first. */
  function unanswered(edge: Edge, dots: number, cause: OutcomeKind): void {
    if (!edge.fallback) return;
    edge.calls.unanswered = (edge.calls.unanswered ?? 0) + dots;
    if (cause === "deadline") edge.calls.unansweredTimeouts = (edge.calls.unansweredTimeouts ?? 0) + dots;
  }

  /** Whether the caller's fallback answers this failure: one it covers, for a caller that is still there to answer,
   * and not a background refresh, which has no reader. */
  function answers(call: Call, edge: Edge, cause: OutcomeKind): boolean {
    const flight = call.work.cacheFlight;
    return (
      !!edge.fallback &&
      fallbackCovers(cause) &&
      !call.attempt.outcome &&
      call.node.status !== "down" &&
      (!flight || flight.waiters.length > 0)
    );
  }

  function answered(edge: Edge, dots: number): void {
    edge.from.fallbacks = (edge.from.fallbacks ?? 0) + dots;
  }

  function report(edge: Edge, message: Message, cause: OutcomeKind): void {
    log("fallback", edge.from, message, `${edge.to.label}: ${REASONS[cause] ?? "failed"}`);
    if (message.family.trace) step(message, "fallback", edge.from.id, { edge: edge.id, reason: cause });
  }

  /** The refused parts a paused caller put off: answered now that it runs again, or not at all if its call failed. */
  function settleParts(call: Call): void {
    if (!call.refused) return;
    const parts = call.refused;
    call.refused = undefined;
    for (const { edge, message, cause, dots } of parts)
      if (call.node.status === "down" || call.attempt.outcome?.ok === false) unanswered(edge, dots, cause);
      else answerPart(call, edge, message, cause, dots);
  }

  function answerPart(call: Call, edge: Edge, refused: Message, cause: OutcomeKind, dots: number): void {
    count(edge, dots, sizeOf(refused));
    degrade(call, call.branches.get(edge.id)!, sizeOf(refused) / branchBase(call, edge));
    report(edge, refused, cause);
  }

  function coverOf(work: Work, fallback: boolean): Cover | undefined {
    return fallback ? (work.cover ??= { up: [work.message.cover], losses: [] }) : work.message.cover;
  }

  return [
    /**
     * Takes over a call that finally failed with `cause`; `dots` is what its failure counted. False leaves the
     * failure to its caller: nothing covers it, the caller itself is down, or a background refresh has no reader.
     */
    function startFallback(call: Call, edge: Edge, cause: OutcomeKind, dots?: number): boolean {
      if (!answers(call, edge, cause)) {
        if (dots !== undefined) unanswered(edge, dots, cause);
        return false;
      }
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
        end: time() + fallbackDelay(edge.fallback!),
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
      // A reader sharing another caller's fetch made no call here to count, but its caller did answer it.
      if (branch.fallbackDots === undefined) answered(edge, dotsOf(call.work.message));
      else count(edge, branch.fallbackDots, sizeOf(branch.represented === undefined ? call.work.message : branch));
      branch.fallbackEvent = branch.fallbackDots = undefined;
      degrade(call, branch, 1);
      report(edge, call.work.message, cause);
    },
    /** Part of a cohort was refused while the rest went on: that part is answered at its real size, now or, like the
     * whole call's answer, once a paused caller resumes. */
    function refusedPart(call: Call, edge: Edge, refused: Message, cause: OutcomeKind): void {
      const dots = dotsOf(refused);
      if (!answers(call, edge, cause)) unanswered(edge, dots, cause);
      else if (call.node.status === "paused") (call.refused ??= []).push({ edge, message: refused, cause, dots });
      else answerPart(call, edge, refused, cause, dots);
    },
    /** A reply whose own work was partly answered by a fallback further down. */
    function degradedReply(call: Call, edge: Edge, share: number): void {
      const branch = call.branches.get(edge.id)!;
      const size = branch.represented ?? sizeOf(call.work.message);
      degrade(call, branch, share * Math.min(1, size / branchBase(call, edge)));
    },
    function cancelFallback(call: Call, edge: Edge): void {
      const branch = call.branches.get(edge.id)!;
      if (branch.fallbackEvent === undefined) return;
      const event = removeDue(logical(), branch.fallbackEvent, logicalIndices())!;
      if (branch.fallbackDots !== undefined) unanswered(edge, branch.fallbackDots, event.fallback!);
      branch.fallbackEvent = branch.fallbackDots = undefined;
      branch.state = "failed";
    },
    /** An answer due while its caller is paused waits, still cancellable, until the caller resumes. */
    function pauseFallback(event: Logical): void {
      schedule({ ...event, end: Infinity });
    },
    function resumeFallbacks(call: Call): void {
      settleParts(call);
      for (const { fallbackEvent } of call.branches.values()) {
        const index = fallbackEvent === undefined ? undefined : logicalIndices().get(fallbackEvent);
        if (index === undefined || logical()[index].end !== Infinity) continue;
        schedule({ ...removeDue(logical(), fallbackEvent!, logicalIndices())!, end: time() });
      }
    },
    settleParts,
    /** The cover a request goes out under: its caller's own if the request has a fallback. */
    coverOf,
    /**
     * What a caller answers for below a shared fetch, by the fetch's request. Readers in the fetching service send the
     * same requests, so each counts by its own connection's fallback. Another service has other connections, and any
     * of them without a fallback would fail its request: it answers only if all of them have one.
     */
    function readerCover(work: Work, requests: Edge[]) {
      return (id: string) =>
        coverOf(
          work,
          !!(requests.find((edge) => edge.id === id) ?? requests.find((e) => !e.fallback) ?? requests[0]).fallback,
        );
    },
  ] as const;
}
