import { t } from "../i18n";
import { getLocale } from "../i18n/core";
import { formatNumber } from "../i18n/number";
import { parseDate, type TimeFormat } from "./cells";
import type { Column, Problem, Reading } from "./layout";
import type { Curve } from "./rows";

// The dialog's words for times, rates and columns.

/** "312/s", with enough digits to tell a small shop's rates apart. */
export const rateWords = (rate: number) =>
  t("cache.perSecond", { rate: formatNumber(rate, { maximumSignificantDigits: rate >= 100 ? 4 : 3 }) });
export const totalWords = (total: number) => formatNumber(total, { notation: "compact", maximumSignificantDigits: 3 });
export const timesWords = (times: number) => formatNumber(times, { maximumSignificantDigits: 3 });

/** "24 hours", "5 minutes": the largest unit that says it in few digits. */
export function lengthWords(sec: number): string {
  const [unit, size] =
    sec > 0 && sec < 1
      ? ["millisecond", 0.001]
      : sec < 120 && sec % 60
        ? ["second", 1]
        : sec < 3600
          ? ["minute", 60]
          : sec < 172_800
            ? ["hour", 3600]
            : ["day", 86_400];
  return formatNumber(sec / (size as number), {
    style: "unit",
    unit: unit as string,
    unitDisplay: "long",
    maximumFractionDigits: 1,
  });
}

const DATED: TimeFormat[] = ["dmy", "mdy", "compact", "s", "ms", "us", "ns", "sheet"];

/** A moment of the curve as the file's own clock shows it; hours and minutes from the start when it has no dates. */
export function momentWords(sec: number, format: TimeFormat, offset: number, curve: Curve): string {
  // After a clock change the file's own clock shows another hour.
  const change = curve.clockChanges.filter((c) => c.at <= sec).at(-1);
  if (change) sec -= change.by;
  const { rowSec } = curve;
  if (!DATED.includes(format)) {
    if (rowSec >= 86_400) return lengthWords(sec);
    const at = Math.round(sec);
    const pad = (n: number) => String(n).padStart(2, "0");
    const clock = `${Math.floor(at / 3600)}:${pad(Math.floor((at % 3600) / 60))}`;
    return rowSec % 60 ? `${clock}:${pad(at % 60)}` : clock;
  }
  const days = rowSec >= 86_400;
  return new Date((sec + offset) * 1000).toLocaleString(getLocale(), {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(days ? { year: "numeric" } : { hour: "2-digit", minute: "2-digit" }),
    ...(rowSec % 60 && !days ? { second: "2-digit" } : {}),
  });
}

export function columnWords(column: Column, all: Column[]): string {
  if (!column.name) return t("trafficImport.column", { letter: column.letter });
  return all.some((c) => c !== column && c.name === column.name)
    ? t("trafficImport.sameName", { name: column.name, letter: column.letter })
    : column.name;
}

export function formatWords(format: TimeFormat): string {
  switch (format) {
    case "dmy":
      return t("trafficImport.dayFirst");
    case "mdy":
      return t("trafficImport.monthFirst");
    case "sheet":
      return t("trafficImport.sheetDays");
    case "elapsedMs":
      return t("trafficImport.msFromStart");
    case "hours":
      return t("trafficImport.hoursFromStart");
    case "days":
      return t("trafficImport.daysFromStart");
    case "elapsed":
      return t("trafficImport.fromStart");
    case "minutes":
      return t("trafficImport.minutesFromStart");
    case "clock":
      return t("trafficImport.timeOfDay");
    case "compact":
      return t("trafficImport.compactDates");
    default:
      return t("trafficImport.sinceEpoch", { unit: format });
  }
}

export function readingWords(reading: Reading, rowSec: number): string {
  if (reading.kind === "rows") return t("trafficImport.eachRow", { time: lengthWords(rowSec) });
  if (reading.kind === "total") return t("trafficImport.running");
  if (reading.kind === "count") return t("trafficImport.perRow", { time: lengthWords(rowSec) });
  if (reading.per === 1) return t("trafficImport.perSecond");
  if (reading.per === 60) return t("trafficImport.perMinute");
  if (reading.per === 3600) return t("trafficImport.perHour");
  return t("trafficImport.perWindow", { time: lengthWords(reading.per) });
}

export function problemWords(problem: Problem | "allZero" | "unreadable"): string {
  switch (problem) {
    case "empty":
      return t("trafficImport.empty");
    case "oneColumn":
      return t("trafficImport.oneColumn");
    case "noTimes":
      return t("trafficImport.noTimes");
    case "noNumbers":
      return t("trafficImport.noNumbers");
    case "oneRow":
      return t("trafficImport.oneRow");
    case "sameTime":
      return t("trafficImport.sameTime");
    case "tooLong":
      return t("trafficImport.tooLong");
    case "sideways":
      return t("trafficImport.sideways");
    case "manySeries":
      return t("trafficImport.manySeries");
    case "allZero":
      return t("trafficImport.allZero");
    default:
      return t("trafficImport.unreadable");
  }
}

/** The two dates "12/01/2026" can be: "December 1" and "January 12". */
export function dateWords(written: string, order: "dmy" | "mdy"): string {
  const date = parseDate(written, order);
  return new Date((date?.seconds ?? 0) * 1000).toLocaleDateString(getLocale(), {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
  });
}
