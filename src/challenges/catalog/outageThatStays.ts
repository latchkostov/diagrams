import { msg, t } from "../../i18n";
import type { Challenge } from "../types";
import { message, part, request, slowFor, steady, system } from "./parts";

/**
 * 100 checkouts a second; Payments can take 200/s. While it's five times slower, calls time out and are tried three
 * times: 300/s. That is more than it can take even once it's fast again, so the waiting line never empties.
 */
export const outageThatStays: Challenge = {
  id: "outage-that-stays",
  version: 1,
  level: "hard",
  title: msg("challenge.outageThatStays.title"),
  problem: msg("challenge.outageThatStays.problem"),
  start: () =>
    system(
      t("challenge.outageThatStays.title"),
      [
        part("shoppers", "client.user", t("challenge.part.shoppers"), [0]),
        part("checkout", "generic.service", t("challenge.part.checkout"), [1], {
          replicas: 2,
          concurrency: 100,
          latencyMs: 10,
          jitter: 0,
        }),
        part("payments", "service.java", t("challenge.part.payments"), [2, -1], {
          replicas: 4,
          concurrency: 4,
          latencyMs: 80,
          jitter: 0,
        }),
        part("orders", "generic.database", t("challenge.part.orders"), [2, 1]),
      ],
      [
        request("shoppers", "checkout"),
        request("checkout", "payments", {
          caller: {
            wait: "non-blocking",
            deadlineMs: 300,
            retry: { maxAttempts: 3, backoffMs: 0, strategy: "fixed", retryOn: ["throttled", "transient", "timeout"] },
          },
        }),
        message("checkout", "orders"),
      ],
    ),
  run: {
    durationMs: 30_000,
    traffic: steady("shoppers", 100, 30_000),
    timeline: slowFor("payments", 5, 3_000, 6_000),
  },
  goals: [
    {
      id: "back",
      label: msg("challenge.outageThatStays.back"),
      checks: [
        {
          expect: { metric: { node: "shoppers", field: "goodput" }, op: ">=", value: 90 },
          why: (count) => t("challenge.outageThatStays.backWhy", { count }),
        },
        {
          // A second of checkouts on the way is healthy, and a caller that waits its turn keeps a few more.
          expect: { metric: { system: "inSystem" }, op: "<", value: 400 },
          why: (count) => t("challenge.outageThatStays.lineWhy", { count }),
        },
      ],
    },
    {
      id: "fast",
      label: msg("challenge.outageThatStays.fast"),
      checks: [
        {
          expect: { metric: { node: "shoppers", field: "p95" }, op: "<", value: 2_000, when: "always" },
          why: (ms) => t("challenge.outageThatStays.fastWhy", { seconds: Math.round(ms / 100) / 10 }),
        },
      ],
    },
    {
      id: "paid",
      label: msg("challenge.outageThatStays.paid"),
      checks: [
        {
          expect: { metric: { node: "shoppers", field: "degraded" }, op: "<=", value: 0 },
          why: (count) => t("challenge.outageThatStays.paidWhy", { count }),
        },
        {
          // Each order that went through asked Payments itself, whatever a cache or a queue on the way says.
          without: { of: "shoppers", at: "payments", atMost: 0 },
          why: (count) => t("challenge.outageThatStays.paidWhy", { count }),
        },
      ],
    },
  ],
  replicas: 8,
  rules: {
    through: [{ part: "payments" }],
    asks: [
      { from: "shoppers", to: "checkout" },
      { from: "checkout", to: "payments", why: msg("challenge.outageThatStays.unasked") },
    ],
  },
  hints: [
    msg("challenge.outageThatStays.hint1"),
    msg("challenge.outageThatStays.hint2"),
    msg("challenge.outageThatStays.hint3"),
  ],
  lesson: msg("challenge.outageThatStays.lesson"),
};
