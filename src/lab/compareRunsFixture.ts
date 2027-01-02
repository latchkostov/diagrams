import type { Pair, Played, Requests, Work } from "../compare/runs/play";
import type { RunsState } from "../compare/runs/RunsPanel";
import { RUNS, SIDES } from "../compare/runs/plan";
import type { MonthlyUse } from "../compare/runs/use";

// Runs of the two shops of compareFixture.ts, typed by hand: for the tests and the Lab.

/** Requests of the website: those that succeeded are all that it sent, but for what failed or still waits. */
export const web = (p50: number, p95: number, more: Partial<Requests> = {}): Requests => {
  const { sent = 1200, failed = 0, waiting = 0 } = more;
  return {
    node: "web",
    sent,
    succeeded: sent - failed - waiting,
    failed,
    waiting,
    fallback: 0,
    sendingMs: 60_000,
    p50,
    p95,
    samples: 1200,
    ...more,
  };
};
export const work = (processed: number, more: Partial<Work> = {}): Work => ({
  processed,
  failed: 0,
  rejected: 0,
  blocked: 0,
  dropped: 0,
  ...more,
});
export const played = (change: Partial<Played> = {}): Played => ({
  scale: 1,
  playedMs: 62_400,
  sendingMs: 60_000,
  cut: false,
  sent: 1200,
  stream: 1,
  requests: [web(120, 240)],
  partly: [],
  split: false,
  work: { email: work(1200) },
  backlog: { dots: 4, node: "queue" },
  given: { queue: 1200, email: 1200 },
  harmed: false,
  left: false,
  expectations: [],
  ...change,
});

const older = (failed: number) =>
  played({
    requests: [web(120, 240, { failed })],
    work: { email: work(1200 - failed, { failed: 3 * failed }) },
    backlog: { dots: 310, node: "queue" },
    harmed: true,
  });
/** As many runs as there are of each version. */
const runs = (pair: (run: number) => Pair) => Array.from({ length: RUNS }, (_, run) => pair(run));
const better = runs((run) => ({
  older: older(131 + ((run * 5) % 18)),
  newer: played({
    requests: [web(125, 410 + run * 3)],
    work: { email: work(1200), invoices: work(1200) },
  }),
}));
const mixed = runs((run) => ({
  older: played(),
  newer: played({
    requests: [web(20, 40, { failed: run % 2 ? 90 : 0, waiting: 40, fallback: 12, samples: run % 2 ? 60 : 1200 })],
    work: { email: work(1070 + run, { failed: 90, dropped: 90 }) },
    harmed: true,
    left: true,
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
