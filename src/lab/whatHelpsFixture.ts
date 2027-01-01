import type { HelpChange, HelpKind, HelpTried } from "../checks/helpPlan";
import type { HelpView } from "../checks/helpRuns";
import type { OutageOutcome } from "../checks/outagePlan";

/** Fixed numbers: each state of What would help?, and each thing a line can say. */
const o = (missing: number, over: Partial<OutageOutcome> = {}): OutageOutcome => ({
  node: "orders",
  missing,
  lost: 0,
  deadLettered: 0,
  refused: 0,
  waiting: 0,
  callers: ["checkout"],
  fallback: [],
  recoveredMs: 0,
  failed: [],
  ...over,
});
const on = (kind: HelpKind, over: Partial<HelpChange> = {}): HelpChange => ({
  kind,
  edits: [
    { id: "checkout-orders", props: {} },
    { id: "admin-orders", props: {} },
  ],
  ...over,
});
export const whatHelpsCallers: Record<string, string> = { "checkout-orders": "Checkout", "admin-orders": "Admin" };

const stood = (requests: number) => ({ fallback: [{ node: "checkout", requests }] });
const expectation = "Every order is confirmed";
const all: HelpTried = {
  choice: {
    changes: [
      on("timeout", { value: 1000 }),
      on("retry", { repeats: true, some: true, edits: [{ id: "checkout-orders", props: {} }] }),
      on("breaker"),
      on("fallback"),
      on("replicas", { edits: [{ id: "orders", props: {} }], value: 3 }),
    ],
    skipped: [{ kind: "queue", why: "set" }],
  },
  before: [o(33, { failed: [expectation] }), o(31, { failed: [expectation] })],
  after: {
    timeout: [o(33, { failed: [expectation] }), o(31, { failed: [expectation] })],
    retry: [o(20, { failed: [expectation] }), o(15, { failed: [expectation] })],
    breaker: [o(36, { recoveredMs: 5000, failed: [expectation] }), o(35, { recoveredMs: 5500, failed: [expectation] })],
    fallback: [o(0, stood(240)), o(0, stood(236))],
    replicas: [null, null],
  },
};
const some: HelpTried = { ...all, after: { timeout: all.after.timeout, retry: all.after.retry } };

export const whatHelpsViews: Record<string, { title: string; view: HelpView; stale?: boolean }> = {
  complete: { title: "Everything tried", view: { running: false, tried: all } },
  starting: { title: "Starting", view: { running: true } },
  running: { title: "Running", view: { running: true, tried: some } },
  stopped: { title: "Stopped early", view: { running: false, tried: some, early: "stop" } },
  time: { title: "Out of time", view: { running: false, tried: some, early: "time" } },
  tooBig: { title: "Too big to play", view: { running: false, early: "tooBig" } },
  nothing: {
    title: "Nothing to try",
    view: {
      running: false,
      tried: { choice: { changes: [], skipped: [{ kind: "retry", why: "model" }] }, before: [], after: {} },
    },
  },
  stale: { title: "Out of date", view: { running: false, tried: all }, stale: true },
};
