import { msg, t } from "../../i18n";
import { part, request, system } from "../catalog/parts";
import type { Incident } from "../types";

/** 20 pages a second. Stock takes 1.2 s instead of 0.12 s, so Shop and Catalogue fill up with requests that wait. */
export const slowPages: Incident = {
  id: "slow-pages",
  version: 1,
  level: "easy",
  title: msg("challenge.slowPages.title"),
  problem: msg("challenge.slowPages.problem"),
  start: () =>
    system(
      t("challenge.slowPages.title"),
      [
        part("visitors", "client.browser", t("challenge.part.visitors"), [0]),
        part("shop", "generic.service", t("challenge.part.shop"), [1], { concurrency: 40, latencyMs: 20 }),
        part("search", "generic.service", t("challenge.part.search"), [2, -1], { concurrency: 40, latencyMs: 120 }),
        part("catalogue", "generic.service", t("challenge.part.catalogue"), [2, 1], { concurrency: 30, latencyMs: 30 }),
        part("stock", "service.java", t("challenge.part.stock"), [3, 0], { concurrency: 40, latencyMs: 120 }),
        part("products", "generic.database", t("challenge.part.products"), [3, 2], { latencyMs: 15 }),
      ],
      [
        request("visitors", "shop"),
        request("shop", "search"),
        request("shop", "catalogue"),
        request("catalogue", "stock"),
        request("catalogue", "products"),
      ],
    ),
  traffic: { visitors: 20 },
  fault: { kind: "slow", node: "stock", factor: 10 },
  cause: { at: "stock", trouble: "slow" },
  clues: {
    at: {
      visitors: msg("challenge.slowPages.clueVisitors"),
      shop: msg("challenge.slowPages.clueShop"),
      catalogue: msg("challenge.slowPages.clueCatalogue"),
    },
    lines: msg("challenge.slowPages.clueLines"),
    others: (name) => t("challenge.slowPages.clueOthers", { name }),
  },
  nearly: msg("challenge.slowPages.nearly"),
  hints: [msg("challenge.slowPages.hint1"), msg("challenge.slowPages.hint2"), msg("challenge.slowPages.hint3")],
  lesson: msg("challenge.slowPages.lesson"),
};
