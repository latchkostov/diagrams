import { msg, t } from "../../i18n";
import type { Challenge } from "../types";
import { message, part, steady, system } from "./parts";

/** 45 positions a second; one tracker handles 10/s, so five are needed. There are four, and the log lets three work. */
export const idleTrackers: Challenge = {
  id: "idle-trackers",
  version: 1,
  level: "medium",
  title: msg("challenge.idleTrackers.title"),
  problem: msg("challenge.idleTrackers.problem"),
  start: () =>
    system(
      t("challenge.idleTrackers.title"),
      [
        part("scooters", "client.iot", t("challenge.part.scooters"), [0]),
        part("positions", "kafka.topic", t("challenge.part.positions"), [1], { partitions: 3 }),
        part("trackers", "generic.service", t("challenge.part.trackers"), [2], {
          replicas: 4,
          concurrency: 1,
          latencyMs: 100,
          jitter: 0.1,
        }),
        part("map", "generic.database", t("challenge.part.map"), [3]),
      ],
      [
        message("scooters", "positions"),
        message("positions", "trackers", { group: "trackers" }),
        message("trackers", "map"),
      ],
    ),
  run: { durationMs: 30_000, traffic: steady("scooters", 45, 30_000) },
  goals: [
    {
      id: "fresh",
      label: msg("challenge.idleTrackers.fresh"),
      checks: [
        {
          expect: { metric: { system: "inSystem" }, op: "<", value: 100 },
          why: (count) => t("challenge.idleTrackers.freshWhy", { count }),
        },
      ],
    },
    {
      id: "all",
      label: msg("challenge.idleTrackers.all"),
      checks: [
        {
          expect: { metric: { node: "map", field: "processed" }, op: ">=", value: 1250 },
          why: (count) => t("challenge.idleTrackers.allWhy", { count }),
        },
      ],
    },
  ],
  replicas: 6,
  // The log may give way to something else: the goals are about the map.
  rules: { optional: ["positions"], through: [{ part: "trackers", to: "map" }] },
  hints: [
    msg("challenge.idleTrackers.hint1"),
    msg("challenge.idleTrackers.hint2"),
    msg("challenge.idleTrackers.hint3"),
  ],
  lesson: msg("challenge.idleTrackers.lesson"),
};
