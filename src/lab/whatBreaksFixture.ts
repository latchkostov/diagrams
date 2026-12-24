import type { OutageOutcome, OutagePlan } from "../checks/outagePlan";
import type { OutageView } from "../checks/outageRuns";

/** A small shop, fixed numbers: each state of the ranking, and each kind of harm a row can say. */
export const whatBreaksNames: Record<string, string> = {
  relay: "Outbox relay",
  orders: "Orders database",
  payments: "Payment service",
  email: "Email provider",
  saga: "Checkout saga",
  stock: "Inventory service",
  replay: "Replay tool",
};

const outcome = (node: string, o: Partial<OutageOutcome> = {}): OutageOutcome => ({
  node,
  missing: 0,
  lost: 0,
  deadLettered: 0,
  waiting: 0,
  callers: [],
  recoveredMs: 0,
  failed: [],
  ...o,
});

export const whatBreaksOutcomes: OutageOutcome[] = [
  outcome("orders", { missing: 100, lost: 720, callers: ["saga"] }),
  outcome("relay", { missing: 100, lost: 710, callers: ["orders"], failed: ["Every order is confirmed"] }),
  outcome("payments", { missing: 40, waiting: 180, recoveredMs: null }),
  outcome("email", { missing: 3, deadLettered: 12, recoveredMs: 2500 }),
  outcome("saga", { recoveredMs: 5000 }),
  outcome("stock", { recoveredMs: 4000 }),
];

const plan: OutagePlan = {
  simulation: { id: "own-rates", title: "", durationMs: 30_000, traffic: [] },
  startMs: 5000,
  cut: false,
  candidates: whatBreaksOutcomes.map((o) => o.node),
  idle: ["replay"],
  baselineLoses: false,
};

export const whatBreaksViews: { id: string; view: OutageView; stale?: boolean }[] = [
  { id: "running", view: { status: "running", done: 3, total: 6 } },
  { id: "complete", view: { status: "done", plan, outcomes: whatBreaksOutcomes } },
  { id: "stopped", view: { status: "done", plan, outcomes: whatBreaksOutcomes.slice(0, 3), early: "stop" } },
  { id: "stale", view: { status: "done", plan, outcomes: whatBreaksOutcomes.slice(0, 2), early: "time" }, stale: true },
  {
    id: "nothing",
    view: {
      status: "done",
      plan: { ...plan, candidates: ["saga", "stock"], idle: [] },
      outcomes: whatBreaksOutcomes.slice(4),
    },
  },
  { id: "no-traffic", view: { status: "none", why: "traffic" } },
];
