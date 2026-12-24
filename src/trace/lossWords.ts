import { t } from "../i18n/core";
import { QUOTA_UNITS } from "../model/admission";

const UNITS = QUOTA_UNITS.join("|");

/**
 * Why the engine lost or refused a message, for people. The engine writes its reasons in plain English, which run
 * reports and agents read as they are; a reason this doesn't know stays as the engine wrote it.
 */
export const lossWords = (reason: string | undefined): string =>
  reason === undefined ? t("liveView.lostUnknown") : (reasonWords(reason) ?? reason);

/** The same, or undefined for words that aren't one of the engine's reasons. */
export function reasonWords(reason: string): string | undefined {
  switch (reason) {
    case "link cut":
      return t("liveView.lostLink");
    case "node down":
      return t("liveView.lostNode");
    case "processing failed":
      return t("liveView.lostProcessing");
    case "delivery limit; no DLQ edge":
      return t("liveView.lostLimit");
    case "cache fetch":
      return t("liveView.lostCacheFetch");
    case "cache refresh has no origin":
      return t("liveView.lostRefreshOrigin");
    case "cache fetch has no origin":
      return t("liveView.lostFetchOrigin");
    case "shed: queue full":
      return t("liveView.shedFull");
    case "shed: waited too long":
      return t("liveView.shedWaited");
    case "concurrency":
      return t("liveView.refusedConcurrency");
    case "route-not-found":
      return t("liveView.refusedRoute");
    case "route-no-eligible-target":
      return t("liveView.refusedTarget");
    case "unknown endpoint":
      return t("liveView.refusedEndpoint");
    case "invalid admission data":
      return t("liveView.refusedData");
    case "conflicting shared quota":
      return t("liveView.refusedSharedQuota");
    case "unknown shared allocation":
      return t("liveView.refusedAllocation");
  }
  const skipped = /^skipped after (\d+) deliver(?:y|ies); offset committed$/.exec(reason);
  if (skipped) return t("liveView.lostSkipped", { count: Number(skipped[1]) });
  const cost = new RegExp(`^unknown (${UNITS}) cost$`).exec(reason);
  if (cost) return t("liveView.refusedCost", { unit: cost[1] });
  const quota = new RegExp(`^(.*): (${UNITS})$`, "s").exec(reason);
  if (quota) return t("liveView.refusedQuota", { quota: quota[1], unit: quota[2] });
}
