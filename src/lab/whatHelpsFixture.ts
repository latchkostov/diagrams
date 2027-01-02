import type { HelpChange, HelpKind, HelpTried, HelpTrouble } from "../checks/helpPlan";
import type { HelpView } from "../checks/helpRuns";
import type { OutageMeasure } from "../checks/outagePlan";

/** Fixed numbers: each state of What would help?, and each thing a line can say. */
const o = (share: number | null, over: Partial<OutageMeasure> = {}): OutageMeasure => ({
  share,
  recoveredMs: 0,
  standIns: 0,
  expectations: [{ id: "confirmed", label: "Every order is confirmed", met: false }],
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
const callers: HelpTried["callers"] = new Map([
  ["checkout-orders", { name: "Checkout" }],
  ["admin-orders", { name: "Admin" }],
  ["admin-orders-write", { name: "Admin", call: "POST /orders" }],
]);

const met = [{ id: "confirmed", label: "Every order is confirmed", met: true }];
const all: HelpTried = {
  callers,
  choice: {
    changes: [
      on("timeout", { value: 20 }),
      on("retry", {
        repeats: true,
        edits: [{ id: "checkout-orders", props: {} }],
        left: [
          { why: "set", edges: ["admin-orders"] },
          { why: "unsafe", edges: ["admin-orders-write"] },
        ],
      }),
      on("breaker"),
      on("fallback"),
      on("replicas", { edits: [{ id: "orders", props: {} }], value: 3 }),
    ],
    skipped: [{ kind: "queue", why: "set" }],
  },
  watchedMs: 45_000,
  before: [o(33.2), o(31.4)],
  after: {
    timeout: [o(33.2), o(31.4)],
    retry: [o(20.1), o(15.3)],
    breaker: [o(36, { recoveredMs: 5000 }), o(35, { recoveredMs: null })],
    fallback: [o(0, { standIns: 240, expectations: met }), o(0, { standIns: 236, expectations: met })],
    replicas: [null, null],
  },
};
const some: HelpTried = { ...all, after: { timeout: all.after.timeout, retry: all.after.retry } };

const slow: HelpTried = {
  ...all,
  trouble: "slow",
  choice: {
    changes: [
      on("timeout", { value: 1000 }),
      on("breaker"),
      on("replicas", { edits: [{ id: "orders", props: {} }], value: 3 }),
      on("queue", { edits: [{ id: "orders", props: {} }], value: 800 }),
    ],
    skipped: [{ kind: "fallback", why: "set" }],
  },
  watchedMs: 15_000,
  before: [44, 45.2, 43.1, 44.3, 44, 43.6, 44.9, 44.1].map((share) => o(share, { recoveredMs: null, there: 170 })),
  after: {
    timeout: [o(41, { recoveredMs: 4000 }), o(52, { recoveredMs: null })],
    breaker: [o(44, { recoveredMs: null })],
    replicas: [13, 12.4, 13.5, 13, 12.9, 13.7, 13.1, 12.6].map((share) => o(share, { recoveredMs: null })),
    queue: [71, 70, 72, 69, 71, 70.5, 71.4, 70].map((share) => o(share, { recoveredMs: 900 })),
  },
};

export const whatHelpsViews: Record<string, { title: string; view: HelpView; trouble?: HelpTrouble; stale?: boolean }> =
  {
    slow: { title: "A slowdown", view: { running: false, tried: slow }, trouble: "slow" },
    cut: {
      title: "A cut connection",
      view: {
        running: false,
        tried: {
          ...slow,
          trouble: "cut",
          choice: { changes: [on("timeout", { value: 1000 }), on("breaker")], skipped: [] },
        },
      },
      trouble: "cut",
    },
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
        tried: {
          callers,
          choice: { changes: [], skipped: [{ kind: "retry", why: "model" }] },
          watchedMs: 15_000,
          before: [],
          after: {},
        },
      },
    },
    unmeasured: {
      title: "No percentage with a change",
      view: {
        running: false,
        tried: {
          ...all,
          choice: { changes: [on("fallback"), on("replicas", { value: 2, setTo: 3 })], skipped: [] },
          after: { fallback: [o(null, { standIns: 240 }), o(null, { standIns: 236 })], replicas: [o(33.2), o(31.4)] },
        },
      },
    },
    stale: { title: "Out of date", view: { running: false, tried: all }, stale: true },
  };
