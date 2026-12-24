import { expect, it } from "vitest";
import ar from "./locales/ar.json";
import { format } from "./icu";

it.each([
  ["menu.selectionAddedBoundary", "أضيفت إلى Example"],
  ["menu.selectionRemovedBoundary", "أزيلت من الحدود"],
] as const)("%s has every Arabic plural form and a localized count", (key, prefix) => {
  const number = (count: number) => new Intl.NumberFormat("ar").format(count);
  const phrases: Record<Intl.LDMLPluralRule, (count: number) => string> = {
    zero: (count) => `${number(count)} عقدة`,
    one: () => "عقدة واحدة",
    two: () => "عقدتان",
    few: (count) => `${number(count)} عقد`,
    many: (count) => `${number(count)} عقدة`,
    other: (count) => `${number(count)} عقدة`,
  };
  for (const count of [0, 1, 2, 3, 7, 11, 99, 100, 101, 102, 1.5, 1000, 5000])
    expect(format(ar[key], "ar", { count, name: "Example", selection: "Selection" })).toBe(
      `${prefix}: ${phrases[new Intl.PluralRules("ar").select(count)](count)}. Selection.`,
    );
});
