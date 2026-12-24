import { afterEach, describe, expect, it } from "vitest";
import { available } from "../i18n/preferences";
import { state } from "../i18n/core";
import { formatNumber } from "../i18n/format";
import type { DiagramFile } from "../model/types";
import {
  formatDay,
  formatMoney,
  formatPrice,
  formatQuantity,
  inOtherCurrency,
  parseAmount,
  perUnits,
  workingText,
} from "./format";
import { costTable } from "./table";
import { costReport, MONTH_SECONDS } from "./usage";

afterEach(() => {
  state.l = "en";
});
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("quantities and money", () => {
  it("rounds to what an estimate can carry, very large to very small", () => {
    expect([1e15, 105_120_000, 730, 12.345, 0.01234, 0].map(formatQuantity)).toEqual([
      "1000 trillion",
      "105 million",
      "730",
      "12.3",
      "0.0123",
      "0",
    ]);
  });

  it("shows costs in whole units from a hundred, and says how small a sliver is", () => {
    expect([3417.12, 42.129, 0.05, 0.00002, 0].map((n) => formatMoney(n, "USD"))).toEqual([
      "$3,420",
      "$42.13",
      "$0.05",
      "$0.00002",
      "$0",
    ]);
  });

  it("gives a currency without decimals none, unless the amount is under one", () => {
    expect(formatMoney(42.6, "JPY")).toBe("¥43");
    expect(formatMoney(0.4, "JPY")).toBe("¥0.4");
    expect(formatPrice(0.03, "JPY")).toBe("¥0.03");
  });

  it("accepts any three-letter code, known or not", () => {
    expect(plain(formatMoney(12, "XQZ"))).toBe("XQZ 12.00");
  });

  it("shows a typed price with every figure", () => {
    expect(formatPrice(0.0000166667, "USD")).toBe("$0.0000166667");
    // The currency's own decimals at least: "$0.5" reads like a typo.
    expect([2, 0.5, 0.125].map((n) => formatPrice(n, "USD"))).toEqual(["$2.00", "$0.50", "$0.125"]);
    expect(formatPrice(2, "JPY")).toBe("¥2");
    expect(perUnits(1)).toBe("each");
    expect(perUnits(1e6)).toBe("per 1,000,000");
  });

  it("reads a day as that day in every time zone, and keeps text that is no day", () => {
    expect(formatDay("2026-12-24")).toMatch(/24/);
    expect(formatDay("2026-02-31")).toBe("2026-02-31");
    expect(formatDay("0099-12-24")).not.toContain("1999");
    expect(formatDay("0099-12-24")).toContain("99");
  });
});

describe("in every language", () => {
  const amounts = [0, 0.2, 0.123, 0.0000166667, 1.234, 12, 1234, 1234.5, 1_000_000, 987_654_321.25];
  it.each(available)("%s: an amount shown in its field reads back as itself, grouped or not", (locale) => {
    state.l = locale;
    for (const n of amounts)
      for (const useGrouping of [false, true]) {
        const text = formatNumber(n, { useGrouping, maximumFractionDigits: 15 });
        expect(parseAmount(text), text).toBe(n);
      }
    for (const n of [1e15, 2_628_000, 0.0001])
      for (const text of [formatQuantity(n), formatMoney(n, "USD"), formatMoney(n, "JPY")])
        expect(text).not.toMatch(/NaN|undefined/);
  });
});

describe("typed amounts", () => {
  it("reads both ways of writing thousands and decimals", () => {
    expect(["1,234.5", "1.234,5", "1 234,5", "1'234.5"].map((text) => parseAmount(text))).toEqual([
      1234.5, 1234.5, 1234.5, 1234.5,
    ]);
    expect(parseAmount("1,234")).toBe(1234);
    expect(parseAmount("0,234")).toBe(0.234);
    expect(parseAmount(".5")).toBe(0.5);
    state.l = "de";
    expect(parseAmount("1.234")).toBe(1234);
    expect(parseAmount("1,234")).toBe(1.234);
  });

  it("reads any script's digits in every language", () => {
    for (const locale of available) {
      state.l = locale;
      expect(
        ["٠٫٥", "۰٫۵", "०.५", "１２"].map((text) => parseAmount(text)),
        locale,
      ).toEqual([0.5, 0.5, 0.5, 12]);
      expect(parseAmount("١٬٢٣٤٫٥"), locale).toBe(1234.5);
    }
  });

  it("reads powers of ten, as a price list or a sheet writes slivers", () => {
    expect(["1e-6", "1.66667E-5", "2,5e−3", "1e6"].map((text) => parseAmount(text))).toEqual([
      0.000001, 0.0000166667, 0.0025, 1_000_000,
    ]);
  });

  it("reads a pasted price with its currency, and refuses another currency's", () => {
    for (const text of [
      "$0.20",
      "0.20 $",
      "US$0.20",
      "USD 0.20",
      "0.20 usd",
      " $ 0.20 ",
      "0.20 US$",
      "0,20 $US",
      "$US 0.20",
    ])
      expect(parseAmount(text, "USD"), text).toBe(0.2);
    expect(parseAmount("$2e-7", "USD")).toBe(2e-7);
    expect(parseAmount("0,20 €", "EUR")).toBe(0.2);
    for (const text of ["€0.20", "0.20 EUR", "£0.20", "CA$0.20"]) {
      expect(parseAmount(text, "USD"), text).toBeUndefined();
      expect(inOtherCurrency(text, "USD"), text).toBe(true);
    }
    for (const text of ["0.20 US$", "0,20 $US", "US$0.20", "$US 0,20", "$0.20", "0.20 USD"]) {
      expect(parseAmount(text, "EUR"), text).toBeUndefined();
      expect(inOtherCurrency(text, "EUR"), text).toBe(true);
    }
    for (const text of ["$0.20", "abc", "$", "1.2.3"]) expect(inOtherCurrency(text, "USD"), text).toBe(false);
  });

  it.each(available)("%s: reads back a price as the app shows it", (locale) => {
    state.l = locale;
    for (const currency of ["USD", "EUR", "JPY", "INR"])
      for (const n of [0.5, 2, 1234.5, 0.0000166667]) {
        const text = formatPrice(n, currency);
        expect(parseAmount(text, currency), text).toBe(n);
      }
  });

  it("refuses what isn't one number", () => {
    for (const text of ["", "abc", "-1", "e6", "1e", "1e6e6", "1.2.3", "$5", "1,23,4.5", ".", "Infinity"])
      expect(parseAmount(text), text).toBeUndefined();
  });
});

it("names memory in steps of 1,024 as its price list does, and a small one in MB", () => {
  const text = (kind: "memory" | "gib" | "gb", value: number) => workingText([{ kind, value }]);
  expect([0.5, 0.125, 1 / 1024].map((n) => text("memory", n))).toEqual(["0.5 GB", "0.125 GB", "1 MB"]);
  expect([2, 0.25, 1 / 1024].map((n) => text("gib", n))).toEqual(["2 GiB", "0.25 GiB", "1 MiB"]);
  expect([2, 0.0005].map((n) => text("gb", n))).toEqual(["2 GB", "500 kB"]);
});

it("writes a working that multiplies out", () => {
  expect(
    workingText([
      { kind: "rate", value: 40 },
      { kind: "seconds", value: MONTH_SECONDS },
      { kind: "attempts", value: 3 },
      { kind: "batch", value: 10 },
    ]),
  ).toBe("40/s × 2.628 million seconds × 3 attempts ÷ 10 at a time");
});

it("copies a table a spreadsheet can add up, and never a formula", () => {
  const d: DiagramFile = {
    format: "diagrams/v1",
    title: "T",
    nodes: [
      { id: "app", stencil: "generic.client", label: "App", x: 0, y: 0, props: { ratePerSec: 10 } },
      { id: "q", stencil: "aws.sqs", label: "=HYPERLINK(1)\tx", x: 200, y: 0 },
      { id: "fn", stencil: "aws.lambda", label: "Fn", x: 400, y: 0 },
    ],
    edges: [
      { id: "a", from: "app", to: "q" },
      { id: "b", from: "q", to: "fn" },
    ],
    prices: { currency: "USD", asOf: "2026-12-24", stencils: { "aws.sqs": { operations: { price: 0.5, per: 1e6 } } } },
  };
  state.l = "de";
  const rows = costTable(costReport(d))
    .replace(/\n$/, "")
    .split("\n")
    .map((r) => r.split("\t"));
  expect(new Set(rows.map((r) => r.length))).toEqual(new Set([7]));
  const queue = rows.find((r) => r[0].includes("HYPERLINK"))!;
  expect(queue[0]).toBe("'=HYPERLINK(1) x");
  expect(queue.slice(3, 5)).toEqual(["0.5", "1000000"]);
  expect(Number(queue[5])).toBeCloseTo((Number(queue[2]) * 0.5) / 1e6, 2);
  expect(queue[6]).toBe("USD");
});
