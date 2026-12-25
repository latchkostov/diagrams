import { t } from "../i18n";
import { formatNumber } from "../i18n/number";

/**
 * A length of time or a moment in the report: "850 ms", "12 s", "2.5 s", "5 min". The units are written as in the
 * panels' own sentences ("Back to normal 2.5 s after it came back"), so one report never mixes "s" and "sec".
 */
export function time(ms: number): string {
  if (ms > 0 && ms < 1000)
    return t("cache.milliseconds", { value: formatNumber(ms, { maximumFractionDigits: ms < 10 ? 1 : 0 }) });
  if (ms >= 60_000 && ms % 60_000 === 0) return t("format.importMinutes", { duration: formatNumber(ms / 60_000) });
  return t("latency.seconds", { value: formatNumber(ms / 1000, { maximumFractionDigits: 1 }) });
}
