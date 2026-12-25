import { msg, t } from "../../i18n";
import type { Challenge } from "../types";
import { part, request, steady, system } from "./parts";

/** 400 readers a second of one page. The API takes 0.1 s for it, so about 60 ask before the first copy is back. */
export const everyoneAsksAgain: Challenge = {
  id: "everyone-asks-again",
  version: 1,
  level: "hard",
  title: msg("challenge.everyoneAsksAgain.title"),
  problem: msg("challenge.everyoneAsksAgain.problem"),
  start: () =>
    system(
      t("challenge.everyoneAsksAgain.title"),
      [
        part("readers", "client.browser", t("challenge.part.readers"), [0]),
        part("cache", "generic.cdn", t("challenge.part.cache"), [1], {
          latencyMs: 5,
          jitter: 0,
          cache: { rules: [], default: { ttlMs: 20_000, keys: 1 } },
        }),
        part("api", "generic.service", t("challenge.part.api"), [2], { concurrency: 4, latencyMs: 100, jitter: 0.1 }),
        part("articles", "generic.database", t("challenge.part.articles"), [3], { latencyMs: 20, jitter: 0 }),
      ],
      [request("readers", "cache"), request("cache", "api"), request("api", "articles")],
    ),
  run: {
    durationMs: 25_000,
    traffic: steady("readers", 400, 25_000),
    timeline: [
      {
        atMs: 10_000,
        action: { do: "fault", fault: { kind: "purge", node: "cache", mode: "soft", reason: "deploy" } },
      },
    ],
  },
  goals: [
    {
      id: "queue",
      label: msg("challenge.everyoneAsksAgain.queue"),
      checks: [
        {
          expect: { metric: { node: "api", field: "backlog" }, op: "<", value: 10, when: "always" },
          copies: true,
          why: (count) => t("challenge.everyoneAsksAgain.queueWhy", { count }),
        },
      ],
    },
    {
      id: "asked",
      label: msg("challenge.everyoneAsksAgain.asked"),
      checks: [
        {
          asked: { at: "api", atMost: 30 },
          why: (count) => t("challenge.everyoneAsksAgain.askedWhy", { count }),
        },
      ],
    },
    {
      id: "answered",
      label: msg("challenge.everyoneAsksAgain.answered"),
      checks: [
        {
          expect: { metric: { node: "readers", field: "dropped" }, op: "<=", value: 0 },
          why: (count) => t("challenge.everyoneAsksAgain.answeredWhy", { count }),
        },
        {
          expect: { metric: { node: "readers", field: "degraded" }, op: "<=", value: 0 },
          why: (count) => t("challenge.everyoneAsksAgain.answeredWhy", { count }),
        },
        // The last ones are still on their way when the run ends.
        {
          different: { at: "readers", atLeast: 9_500 },
          why: (count) => t("challenge.everyoneAsksAgain.servedWhy", { count }),
        },
      ],
    },
  ],
  replicas: 4,
  rules: { through: [{ part: "api", to: "articles" }], asks: [{ from: "readers", to: "api" }] },
  hints: [
    msg("challenge.everyoneAsksAgain.hint1"),
    msg("challenge.everyoneAsksAgain.hint2"),
    msg("challenge.everyoneAsksAgain.hint3"),
  ],
  lesson: msg("challenge.everyoneAsksAgain.lesson"),
};
