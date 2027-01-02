import type { Pair, Played } from "../compare/runs/play";
import type { RunsState } from "../compare/runs/RunsPanel";
import { RUNS, SIDES } from "../compare/runs/plan";
import type { MonthlyUse } from "../compare/runs/use";

// Runs of the two shops of compareFixture.ts, typed by hand: for the tests and the Lab.

export const played = (change: Partial<Played> = {}): Played => {
  const { sent = 1200, short = 0, open = 0 } = change;
  return {
    scale: 1,
    playedMs: 62_400,
    cut: false,
    sent,
    stream: 1,
    certain: true,
    harmed: short > 0,
    left: open > 0,
    short,
    open,
    arrived: sent - short - open,
    ends: ["email"],
    finished: { dots: sent - short - open - 10, windowMs: 60_000 },
    backlog: { dots: 4, node: "queue" },
    deadLettered: 0,
    standIns: 0,
    answers: [web(120, 240)],
    expectations: [],
    ...change,
  };
};
export const web = (p50: number, p95: number, more: Partial<Played["answers"][number]> = {}) => ({
  node: "web",
  p50,
  p95,
  samples: 1200,
  whole: true,
  ...more,
});

const older = (short: number) =>
  played({
    short,
    deadLettered: short,
    answers: [web(120, 240, { whole: false })],
    backlog: { dots: 310, node: "queue" },
  });
/** As many runs as there are of each version. */
const runs = (pair: (run: number) => Pair) => Array.from({ length: RUNS }, (_, run) => pair(run));
const better = runs((run) => ({
  older: older(131 + ((run * 5) % 18)),
  newer: played({ answers: [web(125, 410 + run * 3)], ends: ["email", "invoices"] }),
}));
const mixed = runs((run) => ({
  older: played(),
  newer: played({
    short: run % 2 ? 90 : 0,
    open: 40,
    answers: [web(20, 40, { samples: run % 2 ? 60 : 1200, whole: false })],
  }),
}));
const use: MonthlyUse = {
  rows: [
    {
      stencil: "azure.functions",
      kind: "function",
      driver: "requests",
      older: { quantity: 51_840_000 },
      newer: { quantity: 62_208_000 },
    },
    {
      stencil: "azure.service-bus.queue",
      kind: "queue",
      driver: "requests",
      older: { why: "limit" },
      newer: { quantity: 103_680_000 },
    },
  ],
  same: 0,
  notCounted: ["Email sender"],
};

export const compareRunsStates: Record<string, { title: string; state: RunsState; guessed?: boolean }> = {
  better: {
    title: "Loses less, answers slower",
    state: { status: "ended", end: { end: "complete", pairs: better, use } },
  },
  unclear: {
    title: "The runs disagree",
    state: { status: "ended", end: { end: "complete", pairs: mixed } },
    guessed: true,
  },
  running: { title: "Playing", state: { status: "running", done: 5, total: RUNS * SIDES.length } },
  cancelled: { title: "Cancelled", state: { status: "stopped" } },
  time: { title: "Out of time", state: { status: "ended", end: { end: "time" } } },
  tooBig: { title: "Too many messages", state: { status: "ended", end: { end: "tooBig", side: "newer" } } },
  failed: { title: "Failed", state: { status: "ended", end: { end: "failed" } } },
};
