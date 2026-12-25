import { msg, t } from "../../i18n";
import type { Challenge } from "../types";
import { message, part, request, system } from "./parts";

/** 700 orders come in 35 s, 600 of them in the 15 s of the sale. One packer packs 5/s. */
export const afterTheSale: Challenge = {
  id: "after-the-sale",
  version: 1,
  level: "easy",
  title: msg("challenge.afterTheSale.title"),
  problem: msg("challenge.afterTheSale.problem"),
  start: () =>
    system(
      t("challenge.afterTheSale.title"),
      [
        part("shoppers", "client.user", t("challenge.part.shoppers"), [0]),
        part("shop", "generic.service", t("challenge.part.shop"), [1], { latencyMs: 20, concurrency: 20, jitter: 0 }),
        part("orders", "generic.queue", t("challenge.part.orders"), [2]),
        part("packers", "generic.batch-job", t("challenge.part.packers"), [3], {
          replicas: 2,
          concurrency: 2,
          latencyMs: 400,
          jitter: 0.2,
        }),
        part("shipped", "generic.database", t("challenge.part.shipped"), [4]),
      ],
      [
        request("shoppers", "shop"),
        message("shop", "orders"),
        message("orders", "packers"),
        message("packers", "shipped"),
      ],
    ),
  run: {
    durationMs: 35_000,
    traffic: [
      {
        id: "traffic",
        node: "shoppers",
        shape: { kind: "spike", baseRate: 5, peakRate: 40, atMs: 5_000, peakMs: 15_000, durationMs: 35_000 },
      },
    ],
  },
  goals: [
    {
      id: "packed",
      label: msg("challenge.afterTheSale.packed"),
      checks: [
        {
          different: { at: "shipped", atLeast: 650 },
          why: (count) => t("challenge.afterTheSale.packedWhy", { count }),
        },
      ],
    },
  ],
  replicas: 7,
  // Another queue does as well: the goal is about what the packers packed.
  rules: { optional: ["orders"], through: [{ part: "packers", to: "shipped" }] },
  hints: [
    msg("challenge.afterTheSale.hint1"),
    msg("challenge.afterTheSale.hint2"),
    msg("challenge.afterTheSale.hint3"),
  ],
  lesson: msg("challenge.afterTheSale.lesson"),
};
