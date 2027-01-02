import type { Pair, Played } from "../compare/runs/play";
import type { RunsState } from "../compare/runs/RunsPanel";
import type { MonthlyUse } from "../compare/runs/use";

// Runs of the two shops of compareFixture.ts, typed by hand: for the tests and the Lab.

export const played = (change: Partial<Played> = {}): Played => ({
  scale: 1,
  playedMs: 62_400,
  cut: false,
  sent: 1200,
  short: 0,
  open: 0,
  finished: { dots: 1190, windowMs: 60_000 },
  backlog: { dots: 4, node: "queue" },
  deadLettered: 0,
  standIns: 0,
  answers: [{ node: "web", p50: 120, p95: 240, samples: 1200 }],
  expectations: [],
  ...change,
});

const older = (short: number): Played =>
  played({
    short,
    deadLettered: short,
    finished: { dots: 1190 - short, windowMs: 60_000 },
    backlog: { dots: 310, node: "queue" },
  });
const better: Pair[] = [
  { older: older(148), newer: played({ answers: [{ node: "web", p50: 125, p95: 410, samples: 1200 }] }) },
  { older: older(131), newer: played({ answers: [{ node: "web", p50: 125, p95: 430, samples: 1200 }] }) },
];
const mixed: Pair[] = [
  { older: played(), newer: played({ short: 90, answers: [{ node: "web", p50: 20, p95: 40, samples: 1200 }] }) },
  { older: played(), newer: played({ short: 5, answers: [{ node: "web", p50: 20, p95: 40, samples: 60 }] }) },
];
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
  steady: false,
};

export const compareRunsStates: Record<string, { title: string; state: RunsState; guessed?: boolean }> = {
  better: {
    title: "Loses less, answers slower",
    state: { status: "ended", end: { end: "complete", pairs: better, use } },
  },
  unclear: {
    title: "The two runs disagree",
    state: { status: "ended", end: { end: "complete", pairs: mixed } },
    guessed: true,
  },
  running: { title: "Playing", state: { status: "running", done: 1, total: 4 } },
  cancelled: { title: "Cancelled", state: { status: "stopped", why: "cancel" } },
  edited: { title: "A version changed", state: { status: "stopped", why: "edit" } },
  time: { title: "Out of time", state: { status: "ended", end: { end: "time" } } },
  tooBig: { title: "Too many messages", state: { status: "ended", end: { end: "tooBig", side: "newer" } } },
  failed: { title: "Failed", state: { status: "ended", end: { end: "failed" } } },
};
