import type { Quota } from "../model/admission";
import type { AdmissionPolicy } from "./admission";
import { resolveApiBehaviour } from "./admissionPolicy";

/** The steady calls a second its rate budgets allow, whoever else spends a shared one. */
export function budgetRate(
  policy: Pick<AdmissionPolicy, "api" | "endpoints">,
  endpointId: string | undefined,
  shared: readonly Quota[] = [],
): number {
  const endpoint = policy.endpoints.find((e) => e.id === endpointId);
  const { costPerRequest } = resolveApiBehaviour(policy.api, endpoint);
  let rate = Infinity;
  for (const declared of [...(policy.api.quotas ?? []), ...(endpoint?.behaviour?.quotas ?? [])]) {
    const quota = shared.find((q) => q.id === declared.sharedGroup) ?? declared;
    const cost = quota.unit === "requests" ? (costPerRequest.requests ?? 1) : (costPerRequest[quota.unit] ?? 0);
    if (cost > 0) rate = Math.min(rate, (quota.amount * 1000) / quota.windowMs / cost);
  }
  return rate;
}
