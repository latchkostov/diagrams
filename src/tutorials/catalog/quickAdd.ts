import { stencilSearch } from "./searchValues";
import { sandboxName } from "../sandboxNames";
import { msg, t } from "../../i18n";
import type { Tutorial } from "../types";

const nameApiGoalWords = () => t("tutorials.quickAdd.nameApiGoal", { name: msg("tutorials.quickAdd.apiName")() });
const growDbGoalWords = () =>
  t("tutorials.quickAdd.growDbGoal", { name: sandboxName(quickAdd, "node", "api", t("tutorials.quickAdd.apiName")) });

const addAppGoalWords = () => t("tutorials.quickAdd.addAppGoal", { query: stencilSearch("client.browser")() });

export const quickAdd: Tutorial = {
  id: "quick-add",
  version: 2,
  track: "basics",
  level: 1,
  minutes: 2,
  title: msg("tutorials.quickAdd.title"),
  summary: msg("tutorials.quickAdd.summaryV2"),
  start: () => ({ format: "diagrams/v1", title: t("tutorials.quickAdd.diagramTitle"), nodes: [], edges: [] }),
  subjects: { app: { stencils: ["client.browser"] }, api: { role: "processor" }, db: { stencils: ["postgres"] } },
  steps: [
    {
      id: "add-app",
      title: msg("tutorials.quickAdd.addAppTitle"),
      goal: addAppGoalWords,
      done: msg("tutorials.quickAdd.addAppDone"),
      check: { kind: "node", subject: "app" },
      targets: [
        { testId: "quick-add-search", tip: addAppGoalWords },
        { testId: "canvas-pane", tip: addAppGoalWords },
      ],
      demo: [{ kind: "add", subject: "app", stencil: "client.browser" }],
      solution: [
        { pane: "dblclick" },
        { fill: "quick-add-search", text: stencilSearch("client.browser") },
        { press: "Enter" },
      ],
    },
    {
      id: "grow",
      title: msg("tutorials.quickAdd.growTitle"),
      goal: msg("tutorials.quickAdd.growGoal"),
      done: msg("tutorials.quickAdd.growDone"),
      check: {
        kind: "all",
        checks: [
          { kind: "node", subject: "api" },
          { kind: "edge", from: "app", to: "api" },
        ],
      },
      targets: [
        { testId: "quick-add-search", tip: msg("tutorials.quickAdd.growGoal") },
        { testId: "node-{app}", tip: msg("tutorials.quickAdd.growGoal") },
      ],
      demo: [{ kind: "add", subject: "api", stencil: "generic.service", after: "app" }],
      solution: [{ click: "node-{app}" }, { press: "Alt+ArrowRight" }, { press: "Enter" }],
      guide: { quickAdd: stencilSearch("generic.service") },
      coach: {
        routes: [
          {
            kind: "pointer",
            summary: msg("tutorials.quickAdd.coach.pointerSummary"),
            targets: [
              { testId: "quick-add-search", tip: msg("tutorials.quickAdd.coach.pickService") },
              { testId: "grow-chip-{app}", selected: "app", tip: msg("tutorials.quickAdd.coach.growChip") },
              { testId: "node-{app}", tip: msg("tutorials.quickAdd.coach.selectApp") },
            ],
          },
          {
            kind: "keyboard",
            summary: msg("tutorials.quickAdd.coach.keyboardSummary"),
            targets: [
              { testId: "quick-add-search", tip: msg("tutorials.quickAdd.coach.pickService") },
              { testId: "node-{app}", selected: "app", tip: msg("tutorials.quickAdd.coach.altArrow") },
              { testId: "node-{app}", tip: msg("tutorials.quickAdd.coach.focusApp") },
            ],
          },
        ],
      },
    },
    {
      id: "name-api",
      title: msg("tutorials.quickAdd.nameApiTitle"),
      goal: nameApiGoalWords,
      done: msg("tutorials.quickAdd.nameApiDone"),
      check: { kind: "label", subject: "api", is: msg("tutorials.quickAdd.apiName") },
      targets: [
        { testId: "inspector-field-label", tip: nameApiGoalWords, selected: "api" },
        { testId: "node-{api}", tip: nameApiGoalWords },
      ],
      demo: [{ kind: "rename", subject: "api", label: msg("tutorials.quickAdd.apiName") }],
      solution: [{ fill: "inspector-field-label", text: msg("tutorials.quickAdd.apiName") }, { press: "Enter" }],
      settle: "naming",
    },
    {
      id: "grow-db",
      title: msg("tutorials.quickAdd.growDbTitle"),
      goal: growDbGoalWords,
      done: msg("tutorials.quickAdd.growDbDoneV2"),
      check: {
        kind: "all",
        checks: [
          { kind: "node", subject: "db" },
          { kind: "edge", from: "api", to: "db" },
        ],
      },
      targets: [
        { testId: "quick-add-search", tip: growDbGoalWords },
        { testId: "node-{api}", tip: growDbGoalWords },
      ],
      demo: [{ kind: "add", subject: "db", stencil: "postgres", after: "api" }],
      coach: {
        routes: [
          {
            kind: "pointer",
            summary: msg("tutorials.quickAdd.coach.dbPointerSummary"),
            targets: [
              { testId: "quick-add-search", tip: msg("tutorials.quickAdd.coach.pickPostgres") },
              { testId: "grow-chip-{api}", selected: "api", tip: msg("tutorials.quickAdd.coach.growChipApi") },
              { testId: "node-{api}", tip: msg("tutorials.quickAdd.coach.selectApi") },
            ],
          },
          {
            kind: "keyboard",
            summary: msg("tutorials.quickAdd.coach.dbKeyboardSummary"),
            targets: [
              { testId: "quick-add-search", tip: msg("tutorials.quickAdd.coach.pickPostgres") },
              { testId: "node-{api}", selected: "api", tip: msg("tutorials.quickAdd.coach.altArrow") },
              { testId: "node-{api}", tip: msg("tutorials.quickAdd.coach.focusApi") },
            ],
          },
        ],
      },
      solution: [
        { click: "node-{api}" },
        { press: "Alt+ArrowRight" },
        { fill: "quick-add-search", text: stencilSearch("postgres") },
        { press: "Enter" },
      ],
    },
  ],
  finish: { text: msg("tutorials.quickAdd.finishV2") },
};
