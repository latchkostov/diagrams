import type { ResolvedProps } from "./defaults";

export const STEP = 10;

/** Thread occupancy and retained request memory have independent lifetimes. */
export interface ResolvedTiming {
  workMs: number;
  threadHoldMs: number;
  memoryResidenceMs: number;
}

export function resolvedTiming(
  p: ResolvedProps,
  callMs = 0,
  endpointId?: string,
  residenceMs = callMs,
): ResolvedTiming {
  const workMs =
    p.admission?.endpoints.find((e) => e.id === endpointId)?.behaviour?.latencyMs ??
    p.admission?.api.latencyMs ??
    p.latencyMs;
  return { workMs, threadHoldMs: workMs + callMs, memoryResidenceMs: workMs + residenceMs };
}
