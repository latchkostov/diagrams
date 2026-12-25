import { msg, t } from "../../i18n";
import type { Challenge } from "../types";
import { part, request, slowFor, steady, system } from "./parts";

/** 40 pages a second on 40 threads. Reviews answers in 0.2 s, and in 2 s from 5 s to 15 s: that takes 80 threads. */
export const oneSlowService: Challenge = {
  id: "one-slow-service",
  version: 1,
  level: "medium",
  title: msg("challenge.oneSlowService.title"),
  problem: msg("challenge.oneSlowService.problem"),
  start: () =>
    system(
      t("challenge.oneSlowService.title"),
      [
        part("visitors", "client.browser", t("challenge.part.visitors"), [0]),
        part("page", "generic.service", t("challenge.part.page"), [1], { concurrency: 40, latencyMs: 20, jitter: 0 }),
        part("products", "generic.database", t("challenge.part.products"), [2, -1], { latencyMs: 10, jitter: 0 }),
        part("reviews", "service.node", t("challenge.part.reviews"), [2, 1], {
          concurrency: 100,
          latencyMs: 200,
          jitter: 0,
        }),
      ],
      [request("visitors", "page"), request("page", "products"), request("page", "reviews")],
    ),
  run: {
    durationMs: 28_000,
    traffic: steady("visitors", 40, 25_000),
    timeline: slowFor("reviews", 10, 5_000, 15_000),
  },
  goals: [
    {
      id: "pages",
      label: msg("challenge.oneSlowService.pages"),
      checks: [
        {
          expect: { metric: { node: "visitors", field: "dropped" }, op: "<=", value: 0 },
          why: (count) => t("challenge.oneSlowService.pagesWhy", { count }),
        },
        {
          different: { at: "visitors", atLeast: 990 },
          why: (count) => t("challenge.oneSlowService.servedWhy", { count }),
        },
        {
          standIns: { of: "products", atMost: 10 },
          why: (count) => t("challenge.standInWhy", { count, part: t("challenge.part.products") }),
        },
      ],
    },
    {
      id: "fast",
      label: msg("challenge.oneSlowService.fast"),
      checks: [
        {
          expect: { metric: { node: "visitors", field: "p95" }, op: "<", value: 1_000, when: "always" },
          why: (ms) => t("challenge.oneSlowService.fastWhy", { seconds: Math.round(ms / 100) / 10 }),
        },
      ],
    },
    {
      id: "reviews",
      label: msg("challenge.oneSlowService.reviews"),
      checks: [
        {
          expect: { metric: { node: "visitors", field: "degraded" }, op: "<=", value: 550 },
          why: (count) => t("challenge.oneSlowService.reviewsWhy", { count }),
        },
      ],
    },
  ],
  rules: {
    through: [{ part: "page" }, { part: "reviews" }],
    asks: [
      { from: "visitors", to: "page" },
      { from: "page", to: "products" },
      { from: "page", to: "reviews" },
    ],
  },
  hints: [
    msg("challenge.oneSlowService.hint1"),
    msg("challenge.oneSlowService.hint2"),
    msg("challenge.oneSlowService.hint3"),
  ],
  lesson: msg("challenge.oneSlowService.lesson"),
};
