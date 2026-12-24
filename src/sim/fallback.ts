import type { FallbackPolicy } from "../model/admission";
import type { OutcomeKind } from "./retryPolicy";
import { STEP } from "./timing";

/** Reading a cached value or a default in the caller's own memory. */
export const FALLBACK_LATENCY_MS = 5;

/** How long the caller takes to answer from its fallback, on playback's clock (as backoffDelay). */
export const fallbackDelay = (policy: FallbackPolicy): number =>
  Math.ceil((policy.latencyMs ?? FALLBACK_LATENCY_MS) / STEP) * STEP;

/**
 * What a fallback answers: a call that finally failed, was throttled, timed out or met an open breaker. Requests with
 * no route, call limits and invalid admission settings are mistakes in the diagram, and a fallback must not hide them.
 */
export const fallbackCovers = (cause: OutcomeKind): boolean =>
  cause !== "success" && cause !== "no-route" && cause !== "call-limit" && cause !== "invalid-admission";
