import { t } from "../i18n/core";

/**
 * Why the engine lost or refused a message, for people. The engine writes its reasons in plain English, which run
 * reports and agents read as they are; a reason this doesn't know (an admission quota's name, a node's own words)
 * stays as the engine wrote it.
 */
export function lossWords(reason: string | undefined): string {
  switch (reason) {
    case undefined:
      return t("liveView.lostUnknown");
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
  }
  const skipped = /^skipped after (\d+) deliver(?:y|ies); offset committed$/.exec(reason);
  return skipped ? t("liveView.lostSkipped", { count: Number(skipped[1]) }) : reason;
}
