import { msg, t } from "../../i18n";
import { part, request, system } from "../catalog/parts";
import type { Incident } from "../types";

/** 20 checkouts a second. A new version of Fraud check fails one request in five, and everyone who asks it fails too. */
export const failingCheckouts: Incident = {
  id: "failing-checkouts",
  version: 1,
  level: "medium",
  title: msg("challenge.failingCheckouts.title"),
  problem: msg("challenge.failingCheckouts.problem"),
  start: () =>
    system(
      t("challenge.failingCheckouts.title"),
      [
        part("shoppers", "client.user", t("challenge.part.shoppers"), [0]),
        part("checkout", "generic.service", t("challenge.part.checkout"), [1], { concurrency: 40, latencyMs: 20 }),
        part("basket", "generic.service", t("challenge.part.basket"), [2, -1], { concurrency: 20, latencyMs: 40 }),
        part("payments", "service.java", t("challenge.part.payments"), [2, 1], { concurrency: 40, latencyMs: 40 }),
        part("fraud", "generic.service", t("challenge.part.fraudCheck"), [3, 0], {
          replicas: 2,
          concurrency: 20,
          latencyMs: 60,
        }),
        part("bank", "generic.service", t("challenge.part.bank"), [3, 2], { concurrency: 40, latencyMs: 150 }),
        part("blocklist", "generic.database", t("challenge.part.blocklist"), [4, 0], { latencyMs: 10 }),
      ],
      [
        request("shoppers", "checkout"),
        request("checkout", "basket"),
        request("checkout", "payments"),
        request("payments", "fraud"),
        request("payments", "bank"),
        request("fraud", "blocklist"),
      ],
    ),
  traffic: { shoppers: 20 },
  fault: { kind: "deploy", node: "fraud", strategy: "rolling", rate: 0.2 },
  cause: { at: "fraud", trouble: "errors" },
  clues: {
    at: {
      shoppers: msg("challenge.failingCheckouts.clueShoppers"),
      checkout: msg("challenge.failingCheckouts.clueCheckout"),
      payments: msg("challenge.failingCheckouts.cluePayments"),
    },
    lines: msg("challenge.failingCheckouts.clueLines"),
    others: (name) => t("challenge.failingCheckouts.clueOthers", { name }),
  },
  nearly: msg("challenge.failingCheckouts.nearly"),
  hints: [
    msg("challenge.failingCheckouts.hint1"),
    msg("challenge.failingCheckouts.hint2"),
    msg("challenge.failingCheckouts.hint3"),
  ],
  lesson: msg("challenge.failingCheckouts.lesson"),
};
