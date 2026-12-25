import { t as tr } from "../../i18n";
import { formatDuration, formatNumber, formatPercent } from "../../i18n/format";
import type { Measurement } from "../infra/graph";

/** Separate facts, side by side: "20/s · 12 ms on average · 95% within 40 ms · 1.3% errors". */
export function measuredLine(m: Measurement): string {
  return [
    m.ratePerSec === undefined
      ? tr("importReport.measuredCalls", { count: m.calls })
      : tr("format.rate", { rate: formatNumber(m.ratePerSec, { maximumSignificantDigits: 3 }) }),
    ...(m.ms === undefined ? [] : [tr("importReport.measuredAverage", { time: formatDuration(m.ms) })]),
    ...(m.p95 === undefined ? [] : [tr("importReport.measuredP95", { time: formatDuration(m.p95) })]),
    // None failed: nothing to say, and the row stays on one line.
    ...(!m.errorRate
      ? []
      : [
          tr("importReport.measuredErrors", {
            percent:
              m.errorRate < 0.0005
                ? tr("importReport.lessThan", { value: formatPercent(0.001, 1) })
                : formatPercent(m.errorRate, m.errorRate < 0.1 ? 1 : 0),
          }),
        ]),
  ].join(" · ");
}
