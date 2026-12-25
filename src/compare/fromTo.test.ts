// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { setLocale } from "../i18n/load";
import { shopAfter, shopBefore } from "../lab/compareFixture";
import { compareVersions } from "./compare";
import { asText } from "./exportText";
import { fromTo } from "./fromTo";

afterEach(() => setLocale("en"));

const bare = (s: string) => s.replace(/[\u2066-\u2069]/g, "");

it("points from the older value to the newer one in the direction the language is read", () => {
  expect(fromTo("3", "5")).toBe("3 → 5");
  setLocale("ar");
  // Right to left as a whole, so the older value is on the right and the arrow points to the newer one.
  expect(fromTo("3", "5")).toBe("\u2067\u20683\u2069 ← \u20685\u2069\u2069");
  expect(fromTo("Orders", "Billing")).toBe("\u2067\u2068Orders\u2069 ← \u2068Billing\u2069\u2069");
});

it("keeps right-to-left names apart from the arrow in a left-to-right language", () => {
  expect(fromTo("طلبات", "فواتير")).toBe("\u2068طلبات\u2069 → \u2068فواتير\u2069");
});

it("keeps the order in a copied list too", () => {
  setLocale("ar");
  const text = asText({ older: "a", newer: "b" }, compareVersions(shopBefore, shopAfter).entries);
  expect(text).not.toContain("→");
  expect(bare(text)).toMatch(/Shop website ← Orders API|3 ← 5|٣ ← ٥/);
  expect(text).toMatch(/\u2067.*←.*\u2069/);
});
