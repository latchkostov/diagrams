import { t } from "../i18n";
import { getLocale } from "../i18n/core";
import { formatNumber } from "../i18n/number";
import type { TimeFormat } from "./cells";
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
    sec < 120 && sec % 60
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

const DATED: TimeFormat[] = ["dmy", "mdy", "s", "ms", "us", "ns", "sheet"];

/** A moment of the curve as the file's own clock shows it; hours and minutes from the start when it has no dates. */
export function momentWords(sec: number, format: TimeFormat, offset: number, curve: Curve): string {
  if (!DATED.includes(format)) {
    const at = Math.round(sec);
    const pad = (n: number) => String(n).padStart(2, "0");
    const clock = `${Math.floor(at / 3600)}:${pad(Math.floor((at % 3600) / 60))}`;
    return curve.step % 60 ? `${clock}:${pad(at % 60)}` : clock;
  }
  const days = curve.step >= 86_400;
  return new Date((sec + offset) * 1000).toLocaleString(getLocale(), {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(days ? { year: "numeric" } : { hour: "2-digit", minute: "2-digit" }),
    ...(curve.step % 60 && !days ? { second: "2-digit" } : {}),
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
    case "elapsed":
      return t("trafficImport.fromStart");
    case "minutes":
      return t("trafficImport.minutesFromStart");
    case "clock":
      return t("trafficImport.timeOfDay");
    default:
      return t("trafficImport.sinceEpoch", { unit: format });
  }
}

export function readingWords(reading: Reading, rowSec: number): string {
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
    case "manySeries":
      return t("trafficImport.manySeries");
    case "allZero":
      return t("trafficImport.allZero");
    default:
      return t("trafficImport.unreadable");
  }
}
