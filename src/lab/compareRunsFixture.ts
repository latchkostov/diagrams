import type { Pair, Played, Requests } from "../compare/runs/play";
import type { RunsState } from "../compare/runs/RunsPanel";
import { RUNS, SIDES } from "../compare/runs/plan";
import type { MonthlyUse } from "../compare/runs/use";

// Runs of the two shops of compareFixture.ts, typed by hand: for the tests and the Lab.

/** Requests of the website: all were answered, but for what is said. */
export const web = (p50: number, p95: number, more: Partial<Requests> = {}): Requests => {
  const { sent = 1200, fallback = 0, failed = 0, lost = 0, waiting = 0 } = more;
  const answered = sent - fallback - failed - lost - waiting;
  return {
    node: "web",
    sent,
    answered,
    fallback,
    failed,
    lost,
    waiting,
    p50,
    p95,
    samples: sent - lost - waiting,
    ...more,
  };
};
type Did = Played["components"][string];
export const did = (processed: number, more: Partial<Did> = {}): Did => ({
  processed,
  failed: 0,
  rejected: 0,
  blocked: 0,
  lost: 0,
  ...more,
});
export const played = (change: Partial<Played> = {}): Played => ({
  scale: 1,
  playedMs: 62_400,
  cut: false,
  sent: 1200,
  stream: 1,
  requests: [web(120, 240)],
  partly: [],
  components: { web: did(1200), orders: did(1200), email: did(1200) },
  ends: ["email"],
  backlog: { dots: 4, node: "queue" },
  expectations: [],
  ...change,
});

/** As many runs as there are of each version. */
const runs = (pair: (run: number) => Pair) => Array.from({ length: RUNS }, (_, run) => pair(run));
const done = runs((run) => {
  const failed = 131 + run * 5;
  return {
    older: played({
      requests: [web(120, 240, { failed })],
      components: {
        web: did(1200 - failed, { failed, lost: failed }),
        email: did(1200 - failed, { failed: 3 * failed }),
      },
      backlog: { dots: 310, node: "queue" },
    }),
    newer: played({
      requests: [web(125, 410 + run * 3)],
      components: { web: did(1200), email: did(1200), invoices: did(1200) },
      ends: ["email", "invoices"],
    }),
  };
});
const trouble = runs((run) => ({
  older: played(),
  newer: played({
    requests: [web(20, 40, { failed: run % 2 ? 90 : 0, waiting: 40, fallback: 12, lost: 59 })],
    components: { orders: did(1000, { rejected: 70, blocked: 30 }), email: did(1070 + run, { failed: 90, lost: 90 }) },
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
  notCounted: ["Email sender"],
};

export const compareRunsStates: Record<string, { title: string; state: RunsState }> = {
  done: { title: "Both played", state: { status: "ended", end: { end: "complete", pairs: done, use } } },
  trouble: { title: "With losses", state: { status: "ended", end: { end: "complete", pairs: trouble } } },
  running: { title: "Playing", state: { status: "running", done: 5, total: RUNS * SIDES.length } },
  cancelled: { title: "Cancelled", state: { status: "stopped" } },
  tooBig: { title: "Too many messages", state: { status: "ended", end: { end: "tooBig" } } },
  failed: { title: "Failed", state: { status: "ended", end: { end: "failed" } } },
};
