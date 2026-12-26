// What a finished run's latency budgets load on their own (./LatencyBudget.tsx): following the calls, and their report.
import { t } from "../i18n";

export { followSlowCalls } from "./followCallsClient";
export { SlowCalls } from "./SlowCalls";
export const following = (metric: string) => t("latencyBudget.following", { metric });
export const notFollowed = () => t("latencyBudget.notFollowed");
