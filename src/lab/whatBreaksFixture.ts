import type { TrafficOffer } from "../live/trafficOffers";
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
  reviews: "Reviews",
  events: "Order events",
  replay: "Replay tool",
  archive: "Archive job",
  "zone-a": "Zone A",
  core: "Payments core",
  "saga-to-payments": "Checkout saga → Payment service",
  "web-to-orders": "Web → Orders database",
  "relay-to-events": "Outbox relay → Order events: OrderPlaced",
  ...Object.fromEntries(
    ["Web", "App", "Kiosk", "Partner API", "Call centre", "Batch import", "Admin", "Support"].map((n) => [n, n]),
  ),
};

const outcome = (node: string, o: Partial<OutageOutcome> = {}): OutageOutcome => ({
  node,
  missing: 0,
  lost: 0,
  deadLettered: 0,
  refused: 0,
  waiting: 0,
  callers: [],
  fallback: [],
  recoveredMs: 0,
  failed: [],
  ...o,
});

export const whatBreaksOutcomes: OutageOutcome[] = [
  outcome("orders", { missing: 100, lost: 720, callers: ["saga"] }),
  outcome("relay", { missing: 100, lost: 710, callers: ["orders"], failed: ["Every order is confirmed"] }),
  outcome("payments", { missing: 40, waiting: 180, recoveredMs: null, fallback: [{ node: "saga", requests: 60 }] }),
  outcome("events", {
    missing: null,
    lost: 90,
    callers: ["Web", "App", "Kiosk", "Partner API", "Call centre", "Batch import", "Admin", "Support"],
  }),
  outcome("email", { missing: 0.4, deadLettered: 12, refused: 7, recoveredMs: 2500 }),
  outcome("saga", { recoveredMs: 5000 }),
  outcome("stock", { recoveredMs: 4000 }),
  outcome("reviews", { fallback: [{ node: "Web", requests: 400 }] }),
];

const plan: OutagePlan = {
  simulation: { id: "own-rates", title: "", durationMs: 30_000, traffic: [] },
  sent: [{ node: "Web", count: 1800, rate: { low: 60, high: 60 } }],
  startMs: 5000,
  cut: false,
  candidates: whatBreaksOutcomes.map((o) => o.node),
  idle: ["replay"],
  rare: ["archive"],
  boundaries: [],
  connections: [],
  beyond: { boundaries: 0, connections: 0 },
  baselineLoses: false,
  baselinePilesUp: false,
};

/** After the components: whole boundaries, one with something that keeps going, and connections that were cut. */
const whole: OutagePlan = {
  ...plan,
  boundaries: ["zone-a", "core"],
  connections: ["saga-to-payments", "web-to-orders", "relay-to-events"],
  beyond: { boundaries: 0, connections: 9 },
};
const cut = (node: string, from: string, to: string, o: Partial<OutageOutcome>) =>
  outcome(node, { connection: { from, to }, ...o });
const wholeOutcomes: OutageOutcome[] = [
  ...whatBreaksOutcomes,
  outcome("zone-a", { missing: 100, lost: 1430, callers: ["Web"], boundary: { down: ["orders", "relay"], keeps: [] } }),
  outcome("core", { missing: 41, lost: 60, boundary: { down: ["payments", "stock"], keeps: ["email"] } }),
  cut("saga-to-payments", "saga", "payments", { missing: 12, lost: 30, callers: ["saga"], recoveredMs: 900 }),
  cut("web-to-orders", "Web", "orders", { missing: 99, lost: 700, callers: ["Web"] }),
  cut("relay-to-events", "relay", "events", {}),
];

export const whatBreaksViews: { id: string; view: OutageView; stale?: boolean }[] = [
  { id: "running", view: { status: "running", done: 3, total: 7 } },
  { id: "complete", view: { status: "done", plan, outcomes: whatBreaksOutcomes } },
  { id: "stopped", view: { status: "done", plan, outcomes: whatBreaksOutcomes.slice(0, 3), early: "stop" } },
  {
    id: "too-big",
    view: {
      status: "done",
      plan: { ...plan, baselineLoses: true },
      outcomes: whatBreaksOutcomes.slice(0, 1),
      early: "tooBig",
    },
  },
  {
    id: "piles-up",
    view: {
      status: "done",
      plan: { ...plan, baselineLoses: true, baselinePilesUp: true },
      outcomes: whatBreaksOutcomes.slice(0, 3),
    },
  },
  { id: "stale", view: { status: "done", plan, outcomes: whatBreaksOutcomes.slice(0, 2), early: "time" }, stale: true },
  {
    id: "nothing",
    view: {
      status: "done",
      plan: { ...plan, candidates: ["saga", "stock"], idle: [], rare: [] },
      outcomes: whatBreaksOutcomes.slice(5, 7),
    },
  },
  { id: "whole", view: { status: "done", plan: whole, outcomes: wholeOutcomes } },
  {
    id: "more-stopped",
    view: { status: "done", plan: whole, outcomes: wholeOutcomes.slice(0, 9), early: "stop" },
  },
  { id: "only", view: { status: "done", plan: whole, outcomes: wholeOutcomes.slice(8, 9), early: "only" } },
  { id: "no-traffic", view: { status: "none", why: "traffic" } },
  { id: "offers", view: { status: "none", why: "traffic" } },
];

/** Where traffic could come from, when nothing sends any. */
export const whatBreaksOffers: TrafficOffer[] = [
  { kind: "into", id: "web", name: "Web app" },
  { kind: "into", id: "api-eu", name: "Orders API", within: "Europe" },
  { kind: "into", id: "api-us", name: "Orders API", within: "America" },
];
