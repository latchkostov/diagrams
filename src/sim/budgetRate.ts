import type { Quota } from "../model/admission";
import type { AdmissionPolicy } from "./admission";
import { resolveApiBehaviour } from "./admissionPolicy";

/**
 * The steady calls a second its rate budgets allow, whoever else spends a shared one. `waits`: for a log, which waits
 * for them. Then it's Infinity when one call costs more than a full budget: that's refused, and the log reads on.
 */
export function budgetRate(
  policy: Pick<AdmissionPolicy, "api" | "endpoints">,
  endpointId: string | undefined,
  shared: readonly Quota[] = [],
  waits = false,
): number {
  const endpoint = policy.endpoints.find((e) => e.id === endpointId);
  const { costPerRequest } = resolveApiBehaviour(policy.api, endpoint);
  let rate = Infinity;
  for (const declared of [...(policy.api.quotas ?? []), ...(endpoint?.behaviour?.quotas ?? [])]) {
    const quota = shared.find((q) => q.id === declared.sharedGroup) ?? declared;
    const cost = quota.unit === "requests" ? (costPerRequest.requests ?? 1) : (costPerRequest[quota.unit] ?? 0);
    if (waits && cost > (quota.burst ?? quota.amount)) return Infinity;
    if (cost > 0) rate = Math.min(rate, (quota.amount * 1000) / quota.windowMs / cost);
  }
  return rate;
}
