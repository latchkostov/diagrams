import { getLocale } from "./core";
import { formatDuration } from "./format";
import { formatList } from "./list";
import { formatNumber } from "./number";

// Text whose English the app composed before it was translatable, kept as it was: no thousands separators, "30 s",
// "A and B and C". Every other language uses its own conventions.

/** A number as English wrote it ("1500"), or as the language writes it ("1.500"). */
export const plainNumber = (n: number, options?: Intl.NumberFormatOptions): string =>
  getLocale() === "en" ? String(n) : formatNumber(n, options);

/** A whole percentage: 42 is "42%". */
export const plainPercent = (percent: number): string =>
  formatNumber(percent / 100, { style: "percent", maximumFractionDigits: 0, useGrouping: getLocale() !== "en" });

/** "30 s", "12.345 s" in English. */
export const plainSeconds = (ms: number): string => (getLocale() === "en" ? `${ms / 1000} s` : formatDuration(ms));

/** "30 s", "1500 ms" in English. */
export const plainDuration = (ms: number): string =>
  getLocale() === "en" && ms % 1000 ? `${ms} ms` : plainSeconds(ms);

/** "A and B and C" in English. */
export const plainAnd = (items: string[]): string => (getLocale() === "en" ? items.join(" and ") : formatList(items));

/** Lower case inside an English phrase; other languages keep a name's capitals (German nouns, for one). */
export const plainLower = (text: string): string => (getLocale() === "en" ? text.toLowerCase() : text);
