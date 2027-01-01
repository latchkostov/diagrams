import type { RetryPolicy } from "../model/admission";
import { backoffDelay } from "./retryPolicy";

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
