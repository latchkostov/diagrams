import type { RetryPolicy } from "../model/admission";
import { rereads } from "../model/deliveryPolicy";
import { STEP } from "./timing";

export type RetryClass = RetryPolicy["retryOn"][number];

/** Terminal causes survive reply propagation, including local safeguards with no HTTP code.
 * Error includes service failures and API errors; down includes boundary outages;
 * quota includes managed concurrency; call-limit includes depth and open-call limits. */
export type OutcomeKind =
  | "success"
  | "error"
  | "callee-down"
  | "upstream-timeout"
  | "shed"
  | "quota"
  | "deadline"
  | "no-route"
  | "breaker-open"
  | "call-limit"
  | "invalid-admission";

export interface ClassifiedOutcome {
  readonly kind: OutcomeKind;
  readonly class: RetryClass | undefined;
  readonly code: number | undefined;
  readonly breakerCounts: "success" | "failure" | "slow" | "ignored" | "not-recorded";
}

/** Design section 2.1, one frozen row per terminal cause: classifying allocates nothing. */
const CLASSIFIED = new Map(
  (
    [
      ["success", undefined, undefined, "success"],
      ["error", "transient", 500, "failure"],
      ["callee-down", "transient", 503, "failure"],
      ["upstream-timeout", "transient", 504, "failure"],
      ["shed", "throttled", 503, "failure"],
      ["quota", "throttled", 429, "failure"],
      ["deadline", "timeout", 504, "slow"],
      ["no-route", undefined, 404, "ignored"],
      ["breaker-open", undefined, 503, "not-recorded"],
      ["call-limit", undefined, undefined, "ignored"],
      ["invalid-admission", undefined, undefined, "ignored"],
    ] satisfies [OutcomeKind, RetryClass | undefined, number | undefined, ClassifiedOutcome["breakerCounts"]][]
  ).map(([kind, retryClass, code, breakerCounts]): [OutcomeKind, ClassifiedOutcome] => [
    kind,
    Object.freeze({ kind, class: retryClass, code, breakerCounts }),
  ]),
);

/** The only mapping from a terminal cause to retry, wire and breaker semantics (design section 2.1). */
export function classifyOutcome(kind: OutcomeKind): ClassifiedOutcome {
  return CLASSIFIED.get(kind)!;
}

/** k is one for the first retry. Integer multiplication keeps cross-engine determinism. */
export function backoffDelay(policy: RetryPolicy, k: number, u = 0): number {
  let delay = policy.backoffMs;
  if (policy.strategy === "exponential") {
    const cap = policy.maxBackoffMs ?? Math.min(600_000, 20 * policy.backoffMs);
    for (let i = 1; i < k && delay < cap; i++) delay = Math.min(cap, delay * 2);
    delay = Math.min(cap, delay);
  }
  return Math.ceil(Math.max(STEP, delay * (1 - (policy.jitter ?? 0) * u)) / STEP) * STEP;
}

/** Expected load and residence, capped at the same ten attempts as playback. */
export function expectedRetries(policy: RetryPolicy, probability: number, requestsPerSec = 0) {
  let attempts = 1,
    backoffMs = 0,
    reach = 1;
  const m = Math.min(policy.maxAttempts, 10);
  for (let k = 1; k < m; k++) {
    reach *= probability;
    attempts += reach;
    backoffMs += reach * backoffDelay(policy, k, 0.5);
  }
  if (policy.budget) {
    const allowance = Math.max(
      policy.budget.percent / 100,
      requestsPerSec > 0 ? (policy.budget.minPerSec ?? 10) / requestsPerSec : 0,
    );
    const factor = Math.min(1, allowance / Math.max(1e-12, attempts - 1));
    backoffMs *= factor;
    attempts = 1 + (attempts - 1) * factor;
  }
  return { attempts, backoffMs };
}

export interface RetryWindow {
  buckets: {
    second: number;
    requests: number;
    attempts: number;
    retried: number;
    succeeded: number;
    fallback?: number;
  }[];
}
export const createRetryWindow = (): RetryWindow => ({ buckets: [] });
export function retryWindow(window: RetryWindow, now: number) {
  const second = Math.floor(now / 1000);
  return window.buckets.reduce(
    (total, b) => {
      if (b.second > second - 10 && b.second <= second) {
        total.requests += b.requests;
        total.attempts += b.attempts;
        total.retried += b.retried;
        total.succeeded += b.succeeded;
        total.fallback += b.fallback ?? 0;
      }
      return total;
    },
    { requests: 0, attempts: 0, retried: 0, succeeded: 0, fallback: 0 },
  );
}
export function recordRetryWindow(
  window: RetryWindow,
  now: number,
  field: "requests" | "attempts" | "retried" | "succeeded" | "fallback",
  units: number,
): void {
  const second = Math.floor(now / 1000),
    index = second % 10;
  let bucket = window.buckets[index];
  if (!bucket || bucket.second !== second)
    window.buckets[index] = bucket = { second, requests: 0, attempts: 0, retried: 0, succeeded: 0 };
  bucket[field] = (bucket[field] ?? 0) + units;
}

export type RetryDisposition = "none" | "broker" | "inplace";

/** Decide from the pre-failure attempt count, before counters or ownership change. */
export function retryDisposition(state: {
  delivery: boolean;
  inplace: boolean;
  attempts: number;
  maxDeliveryCount: number;
  retain: () => boolean;
}): RetryDisposition {
  if (!state.delivery) return "none";
  return state.inplace && state.attempts + 1 < state.maxDeliveryCount && state.retain() ? "inplace" : "broker";
}

/**
 * The deliveries a broker allows before its dead-letter step (P4). A `redrive` broker (SQS) has no limit until a
 * dead-letter connection is drawn: it keeps redelivering until retention, which outlasts any run. Nor has a log
 * (Kinesis, Kafka) that a Lambda function reads (`reader`, its stencil), unless Max deliveries is set (p4-w4).
 */
export function deliveryLimit(
  broker: {
    props: {
      deadLetter?: "route" | "built-in" | "redrive" | "skip";
      maxDeliveryCount: number;
      lambdaDeliveries?: number;
    };
    dlq?: unknown;
  },
  reader?: string,
): number {
  const { lambdaDeliveries } = broker.props;
  if (lambdaDeliveries && rereads(reader)) return broker.dlq ? lambdaDeliveries : Infinity;
  return broker.props.deadLetter === "redrive" && !broker.dlq ? Infinity : broker.props.maxDeliveryCount;
}
