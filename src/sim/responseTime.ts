// What plans and checks work out from ./timing.ts. The engine doesn't need it.
import type { ResolvedProps } from "./defaults";
import { type ResolvedTiming, resolvedTiming } from "./timing";

/** A callee's selected endpoint work plus downstream residence and round-trip network delay.
 * Replace the plan's default work rather than losing endpoint latency when it has downstream calls. */
export function requestResponseMs(
  props: ResolvedProps,
  waiting?: Pick<ResolvedTiming, "workMs" | "memoryResidenceMs">,
  endpointId?: string,
  networkDelayMs = 0,
): number {
  return (
    resolvedTiming(props, 0, endpointId).workMs +
    (waiting ? waiting.memoryResidenceMs - waiting.workMs : 0) +
    2 * Math.max(0, networkDelayMs)
  );
}

export function overrideWork(timing: ResolvedTiming, workMs = timing.workMs): ResolvedTiming {
  return {
    workMs,
    threadHoldMs: workMs + (timing.threadHoldMs - timing.workMs),
    memoryResidenceMs: workMs + (timing.memoryResidenceMs - timing.workMs),
  };
}
