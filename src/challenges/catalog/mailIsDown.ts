import { msg, t } from "../../i18n";
import type { Challenge } from "../types";
import { message, part, request, steady, system } from "./parts";

/** 250 orders in 25 s; the mail service is down from 8 s to 16 s, so about 80 of them meet it. */
export const mailIsDown: Challenge = {
  id: "mail-is-down",
  version: 1,
  level: "easy",
  title: msg("challenge.mailIsDown.title"),
  problem: msg("challenge.mailIsDown.problem"),
  start: () =>
    system(
      t("challenge.mailIsDown.title"),
      [
        part("shoppers", "client.user", t("challenge.part.shoppers"), [0]),
        part("checkout", "generic.service", t("challenge.part.checkout"), [1], {
          latencyMs: 30,
          concurrency: 20,
          jitter: 0,
        }),
        part("orders", "generic.database", t("challenge.part.orders"), [2, -1]),
        part("mail", "service.node", t("challenge.part.mail"), [2, 1], { latencyMs: 100, concurrency: 10, jitter: 0 }),
        part("inbox", "generic.email", t("challenge.part.inbox"), [3, 1]),
      ],
      [
        request("shoppers", "checkout"),
        request("checkout", "orders"),
        request("checkout", "mail"),
        message("mail", "inbox"),
      ],
    ),
  run: {
    durationMs: 40_000,
    traffic: steady("shoppers", 10, 25_000),
    timeline: [
      { atMs: 8_000, action: { do: "fault", fault: { kind: "node", node: "mail", down: true } } },
      { atMs: 16_000, action: { do: "fault", fault: { kind: "node", node: "mail", down: false } } },
    ],
  },
  goals: [
    {
      id: "checkout",
      label: msg("challenge.mailIsDown.checkout"),
      checks: [
        {
          expect: { metric: { node: "shoppers", field: "dropped" }, op: "<=", value: 0 },
          why: (count) => t("challenge.mailIsDown.checkoutWhy", { count }),
        },
        {
          different: { at: "shoppers", atLeast: 245 },
          why: (count) => t("challenge.mailIsDown.servedWhy", { count }),
        },
        {
          standIns: { of: "orders", atMost: 0 },
          why: (count) => t("challenge.standInWhy", { count, part: t("challenge.part.orders") }),
        },
      ],
    },
    {
      id: "quick",
      label: msg("challenge.mailIsDown.quick"),
      checks: [
        {
          expect: { metric: { node: "shoppers", field: "p95" }, op: "<", value: 1_000, when: "always" },
          why: (ms) => t("challenge.mailIsDown.quickWhy", { seconds: Math.round(ms / 100) / 10 }),
        },
      ],
    },
    {
      id: "mail",
      label: msg("challenge.mailIsDown.mail"),
      checks: [
        {
          different: { at: "inbox", atLeast: 245 },
          why: (count) => t("challenge.mailIsDown.mailWhy", { count }),
        },
      ],
    },
  ],
  rules: {
    through: [{ part: "mail", to: "inbox" }],
    asks: [
      { from: "shoppers", to: "checkout" },
      { from: "checkout", to: "orders" },
    ],
  },
  hints: [msg("challenge.mailIsDown.hint1"), msg("challenge.mailIsDown.hint2"), msg("challenge.mailIsDown.hint3")],
  lesson: msg("challenge.mailIsDown.lesson"),
};
