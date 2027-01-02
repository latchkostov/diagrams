import { getLocale, t } from "../i18n";
import { formatDate, formatDuration, formatNumber, formatPercent } from "../i18n/format";
import type { CostKind, CostRule, DriverId } from "./rules";
import { KB_PER_TIB, type CostNote, type Step, type TermKind, type Unknown } from "./usage";

// Quantities, money and the working behind them, in words. Everything goes through Intl, so digits, separators,
// currency signs and "million" are each language's own.

/** A month's quantity: three figures are as many as an estimate can honestly carry ("105 million", "0.012"). */
export const formatQuantity = (n: number): string =>
  formatNumber(n, { notation: "compact", compactDisplay: "long", maximumSignificantDigits: 3 });

/** The factors behind it keep a figure more, so multiplying what's shown lands on the quantity shown. */
const factor = (n: number) =>
  formatNumber(n, {
    ...(n >= 1e6 ? { notation: "compact", compactDisplay: "long" } : {}),
    maximumSignificantDigits: 4,
  });

/** A worked-out cost: whole units from a hundred up, the currency's own decimals below, more only for a sliver. */
export function formatMoney(n: number, currency: string): string {
  const size = Math.abs(n);
  const money = { style: "currency", currency } as const;
  if (size === 0) return formatNumber(0, { ...money, maximumFractionDigits: 0 });
  if (size >= 100) return formatNumber(n, { ...money, maximumSignificantDigits: 3, minimumSignificantDigits: 1 });
  const digits = new Intl.NumberFormat("en", money).resolvedOptions().maximumFractionDigits ?? 2;
  // Too small for the currency's coins: say how small, rather than nothing.
  if (size < 10 ** -digits)
    return formatNumber(n, { ...money, maximumSignificantDigits: 2, minimumSignificantDigits: 1 });
  return formatNumber(n, money);
}

/** A typed price: at least the currency's own decimals ("$0.50"), and every figure of a longer one (0.0000166667). */
export const formatPrice = (n: number, currency: string): string =>
  formatNumber(n, { style: "currency", currency, maximumFractionDigits: 15 });

/** "24 Dec 2026", or the file's own text when the calendar has no such day. */
export function formatDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  // Date(99, …) would be 1999.
  const at = new Date(2000, 0);
  at.setFullYear(y, m - 1, d);
  if (at.getMonth() !== m - 1) return day;
  return formatDate(at, { day: "numeric", month: "short", year: "numeric" });
}

/** Any script's digits as 0-9: a pasted price needn't be in the app's language. */
const plainDigits = (text: string) =>
  text.replace(/\p{Nd}/gu, (c) => {
    const at = c.codePointAt(0)!;
    // Unicode keeps each script's digits together, from zero to nine.
    let zero = at;
    while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
    return String((at - zero) % 10);
  });
const withoutMarks = (text: string) => text.replace(/[\u200e\u200f\u061c]/g, "").trim();

/** A pasted price without its currency's own sign or code. Another currency's sign stays, so it isn't a number. */
function withoutCurrency(text: string, currency: string): string {
  const signs = [getLocale(), "en"].flatMap((locale) =>
    (["symbol", "narrowSymbol"] as const).map(
      (currencyDisplay) =>
        new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay })
          .formatToParts(1)
          .find((p) => p.type === "currency")?.value ?? "",
    ),
  );
  // "US$", "CA$", or "$US" as French has it: the country beside a sign several currencies share.
  const country = currency.slice(0, 2);
  const names = [currency, ...signs.map(withoutMarks).flatMap((s) => [s, country + s, s + country])]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const name of names) {
    if (text.toUpperCase().startsWith(name.toUpperCase())) return text.slice(name.length);
    if (text.toUpperCase().endsWith(name.toUpperCase())) return text.slice(0, -name.length);
  }
  return text;
}

/** True when it's another currency's sign or code that keeps this from being a price in `currency`. */
export const inOtherCurrency = (text: string, currency: string): boolean =>
  parseAmount(text, currency) === undefined &&
  parseAmount(
    withoutMarks(text).replace(
      /^(?:\p{L}{0,3}\p{Sc}\p{L}{0,3}|\p{L}{3})|(?:\p{L}{0,3}\p{Sc}\p{L}{0,3}|\p{L}{3})$/gu,
      "",
    ),
  ) !== undefined;

/**
 * A number as people type or paste it: any script's digits, the language's own separators or plain ones, "1e-6", and
 * the sign of `currency` when there is one. "1.234,5" and "1,234.5" both read; one lone separator before exactly three
 * digits is thousands only where the language writes thousands so. Indian grouping ("10,00,000") reads too.
 */
export function parseAmount(text: string, currency?: string): number | undefined {
  const parts = new Intl.NumberFormat(getLocale(), { useGrouping: true }).formatToParts(12345.6);
  const group = parts.find((p) => p.type === "group")?.value;
  const typed = plainDigits(withoutMarks(text));
  const [, amount, power = "0"] = /^(.*?)(?:e([+\-−]?\d{1,3}))?$/is.exec(
    (currency ? withoutCurrency(typed, currency) : typed).trim(),
  )!;
  const plain = amount.replace(/٫/g, ".").replace(/[\s\u00a0\u202f'’٬]/g, "");
  if (!/^[\d.,]+$/.test(plain) || !/\d/.test(plain)) return undefined;
  const marks = plain.match(/[.,]/g) ?? [];
  const last = marks.at(-1);
  let normal = plain;
  if (last) {
    const thousands =
      new RegExp(`^[1-9]\\d{0,2}(\\${last}\\d{2,3})*\\${last}\\d{3}$`).test(plain) &&
      (marks.length > 1 || last === group);
    const other = last === "." ? "," : ".";
    const at = plain.lastIndexOf(last);
    if (!thousands && plain.indexOf(last) !== at) return undefined;
    const [whole, rest] = thousands ? [plain, ""] : [plain.slice(0, at), plain.slice(at + 1)];
    // What's left of the decimal mark may only be grouped, never half-typed.
    if (
      !thousands &&
      whole.includes(other) &&
      !new RegExp(`^\\d{1,3}(\\${other}\\d{2,3})*\\${other}\\d{3}$`).test(whole)
    )
      return undefined;
    normal = `${whole.replace(/[.,]/g, "") || "0"}.${rest || "0"}`;
  }
  const n = Number(`${normal}e${power.replace("−", "-")}`);
  return Number.isFinite(n) ? n : undefined;
}

export function driverName(driver: DriverId, kind: CostKind): string {
  switch (driver) {
    case "requests":
      return t("cost.requests");
    case "operations":
      return kind === "database" || kind === "store" ? t("cost.readsAndWrites") : t("cost.operations");
    case "reads":
      return t("cost.reads");
    case "writes":
      return t("cost.writes");
    case "deliveries":
      return t("cost.deliveries");
    case "gbSeconds":
      return t("cost.gbSeconds");
    case "instanceHours":
      return t("cost.instanceHours");
    case "vcpuHours":
      return t("cost.vcpuHours");
    case "gbHours":
      return t("cost.gbHours");
    case "vcpuSeconds":
      return t("cost.vcpuSeconds");
    case "gibSeconds":
      return t("cost.gibSeconds");
    case "shardHours":
      return t("cost.shardHours");
    case "unitHours":
      return t("cost.unitHours");
    case "events":
      return t("cost.events");
    case "gb":
      return t("cost.gb");
    case "tib":
      return t("cost.tib");
    case "inputTokens":
      return t("cost.inputTokens");
    case "outputTokens":
      return t("cost.outputTokens");
  }
}

export function kindName(kind: CostKind): string {
  switch (kind) {
    case "function":
      return t("cost.kindFunction");
    case "queue":
    case "topic":
    case "stream":
      return t("cost.kindMessaging");
    case "gateway":
    case "balancer":
    case "cdn":
      return t("cost.kindGateway");
    case "service":
      return t("cost.kindService");
    case "database":
    case "store":
      return t("cost.kindStore");
    case "model":
      return t("cost.kindModel");
  }
}

/** "per 1,000,000": what a price is for. */
export const perUnits = (per: number): string =>
  per === 1 ? t("cost.each") : t("cost.per", { count: formatNumber(per) });

/** Why there's no number. Where a setting can be typed, a button asks for it instead (./rowEditing.tsx). */
export function unknownText(unknown: Unknown): string {
  switch (unknown) {
    case "noTraffic":
      return t("cost.noTraffic");
    case "loop":
      return t("cost.loop");
    case "neverSettles":
      return t("cost.neverSettles");
    case "memoryMB":
      return t("cost.unsetMemory");
    case "messageKB":
      return t("cost.unsetSize");
    case "inputTokens":
    case "outputTokens":
      return t("cost.unsetTokens");
    case "ingestUnits":
      return t("cost.unsetUnits");
  }
}

export function noteText(note: CostNote, { chunkKB = 0, leastMs = 0 }: Pick<CostRule, "chunkKB" | "leastMs">): string {
  switch (note) {
    case "overloaded":
      return t("cost.noteOverloaded");
    case "readersBehind":
      return t("cost.noteReadersBehind");
    case "autoscaled":
      return t("cost.noteAutoscaled");
    case "scalesToZero":
      return t("cost.noteScalesToZero");
    case "sizeAssumed":
      return t("cost.noteSize", { size: formatNumber(chunkKB) });
    case "deadLetters":
      return t("cost.noteDeadLetters");
    case "waits":
      return t("cost.noteWaits");
    case "leastTime":
      return t("cost.noteLeastTime", { time: formatDuration(leastMs) });
    case "behind":
      return t("cost.noteBehind");
    case "breaker":
      return t("cost.noteBreaker");
    case "down":
      return t("cost.noteDown");
    case "busy":
      return t("cost.noteBusy");
    case "sharedThreads":
      return t("cost.noteSharedThreads");
    case "timeout":
      return t("cost.noteTimeout");
    case "time":
      return t("cost.noteTime");
    case "siblings":
      return t("cost.noteSiblings");
    case "skips":
      return t("cost.noteSkips");
    case "cache":
      return t("cost.noteCache");
  }
}

function stepText({ kind, value }: Step): string {
  const n = factor(value);
  // The number as it's shown, to choose the plural by.
  const counted = { count: Number(value.toPrecision(4)), value: n };
  switch (kind) {
    case "rate":
      return t("cost.stepRate", { value: n });
    case "seconds":
      return t("cost.stepSeconds", counted);
    case "hours":
      return t("cost.stepHours", counted);
    case "attempts":
      return t("cost.stepAttempts", counted);
    case "deliveries":
      return t("cost.stepDeliveries", counted);
    case "handled":
      return t("cost.stepHandled", { value: formatPercent(value, 1) });
    case "batch":
      return t("cost.stepBatch", counted);
    case "chunks":
      return t("cost.stepChunks", counted);
    case "duration":
      return formatDuration(value * 1000);
    case "gb":
      return value < 0.001 ? t("cost.stepKb", { value: factor(value * 1e6) }) : t("cost.stepGb", { value: n });
    // Memory comes in steps of 1,024, whatever a vendor calls them.
    case "memory":
      return value < 0.1 ? t("cost.stepMb", { value: factor(value * 1024) }) : t("cost.stepGb", { value: n });
    case "gib":
      return value < 0.1 ? t("cost.stepMib", { value: factor(value * 1024) }) : t("cost.stepGib", { value: n });
    case "tib":
      return t("cost.stepKb", { value: factor(value * KB_PER_TIB) });
    case "replicas":
      return t("cost.stepInstances", { count: value });
    case "shards":
      return t("cost.stepShards", { count: value });
    case "units":
      return t("cost.stepUnits", { count: value });
    case "vcpu":
      return t("cost.stepVcpu", { value: n });
    case "tokens":
      return t("cost.stepTokens", counted);
    case "share":
      return formatPercent(value, 1);
  }
}

export function termName(kind: TermKind): string {
  switch (kind) {
    case "sent":
      return t("cost.termSent");
    case "received":
      return t("cost.termReceived");
    case "settled":
      return t("cost.termSettled");
    case "published":
      return t("cost.termPublished");
    case "delivered":
      return t("cost.termDelivered");
    case "deadLettered":
      return t("cost.termDeadLettered");
    case "all":
      return "";
  }
}

/** "40/s × 2.628 million seconds × 3 attempts": arithmetic, so it reads the same in every language. */
export const workingText = (steps: readonly Step[]): string =>
  steps.map((s, i) => `${i ? (s.kind === "batch" ? " ÷ " : " × ") : ""}${stepText(s)}`).join("");

/** "$0.20 per million", as a row shows a price. */
export const priceText = (price: { price: number; per: number }, currency: string): string =>
  t("cost.price", { price: formatPrice(price.price, currency), unit: perUnits(price.per) });
