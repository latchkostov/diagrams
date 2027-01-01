import type { Simulation } from "../model/types";
import { levelsFor, type Level, type Reading, type TryPlan, type Unsure } from "../live/tryTraffic/plan";
import type { TryView } from "../live/tryTraffic/tryRuns";

/** Fixed numbers: each state of Try it in the simulation, and each thing its answer can say. */
export const tryTrafficNames: Record<string, string> = {
  checkout: "Checkout",
  payments: "Payments",
  orders: "Orders",
  worker: "Order worker",
};
export const tryTrafficQueues = ["orders"];

const plan: TryPlan = {
  base: { id: "s", title: "Sale", traffic: [] } as Simulation,
  own: true,
  ...levelsFor(1),
  peak: 300,
  judged: [],
  exact: [],
  fromMs: 15_000,
};
const held: Reading = { signs: [], missed: [], scale: 20, playedMs: 60_000 };
const queue: Reading = {
  ...held,
  signs: [{ node: "orders", what: "waiting", atMs: 16_500, count: 1240, because: ["worker"] }],
};
const refused: Reading = {
  ...held,
  signs: [{ node: "payments", what: "refused", atMs: 8_000, count: 900, share: 0.124 }],
};
const late: Reading = {
  ...held,
  signs: [{ node: "checkout", what: "lost", atMs: 12_000, count: 300, share: 0.05, because: ["payments"] }],
};
const few: Reading = { ...held, unsure: { why: "few", node: "checkout" } };
const little: Reading = {
  ...held,
  missed: [{ label: "At least 9,000 orders arrive", node: "orders", atMs: 60_000, more: true }],
};
const played = (levels: Record<number, Level>) =>
  new Map(Object.entries(levels).map(([traffic, level]) => [plan.levels.indexOf(+traffic), level]));
const found = { 1: [held, undefined], 2: [held, undefined], 3: [held, held], 4: [queue, queue] } as const;
/** Nothing but one run, which can't tell. */
const unsure = (why: Unsure): TryView => ({
  status: "done",
  plan,
  played: played({ 1: [{ ...held, unsure: why }, undefined] }),
});
const sale = { own: false, judged: [0], exact: ["Exactly 300 orders arrive"], fromMs: 0 };
const missed = [{ label: "Checkout p95 stays under 300 ms", node: "checkout", atMs: 20_000 }];

export interface TryTrafficState {
  title: string;
  view: TryView;
  stale?: boolean;
  refused?: boolean;
  calculated?: number | null;
  /** The saved simulation that was played. */
  simulation?: string;
}
export const tryTrafficStates: Record<string, TryTrafficState> = {
  answer: { title: "Holds, then doesn't", view: { status: "done", plan, played: played(found) }, calculated: 2.5 },
  running: {
    title: "While it runs",
    view: { status: "running", plan, played: played({}), next: { level: plan.levels.indexOf(4), run: 1 } },
  },
  range: {
    title: "Luck decides at some settings",
    view: {
      status: "done",
      plan,
      played: played({
        1: [held, undefined],
        1.5: [held, held],
        2: [held, refused],
        2.5: [refused, late],
        4: [refused, undefined],
      }),
    },
  },
  expectations: {
    title: "An expectation isn't met",
    simulation: "Sale",
    view: {
      status: "done",
      plan: { ...plan, ...sale },
      played: played({
        1: [held, undefined],
        2: [refused, refused],
        2.5: [
          { ...late, missed },
          { ...late, missed },
        ],
      }),
    },
  },
  quiet: {
    title: "An expectation isn't met, and nothing else shows",
    simulation: "Sale",
    view: {
      status: "done",
      plan: { ...plan, ...sale },
      played: played({
        1: [held, held],
        1.25: [
          { ...held, missed },
          { ...held, missed },
        ],
      }),
    },
  },
  never: {
    title: "Not even at the lowest setting",
    view: { status: "done", plan, played: played({ 1: [refused, undefined], 0.1: [refused, refused] }) },
    calculated: null,
  },
  top: {
    title: "At every setting",
    view: { status: "done", plan, played: played({ 1: [held, undefined], 10: [held, held] }) },
    calculated: null,
  },
  tooBig: {
    title: "Too big above a setting",
    view: {
      status: "done",
      plan,
      played: played({
        1: [held, undefined],
        3: [held, held],
        4: [{ ...held, unsure: { why: "tooBig" }, playedMs: 0 }, undefined],
      }),
    },
  },
  scaling: {
    title: "Replicas were still being added",
    view: {
      status: "done",
      plan: { ...plan, fromMs: 90_000 },
      played: played({
        1: [held, undefined],
        3: [held, held],
        ...Object.fromEntries([4, 5, 6, 8].map((x) => [x, [{ ...queue, unsure: { why: "scaling" } }, undefined]])),
      }),
    },
  },
  outage: {
    title: "The simulation breaks something itself",
    simulation: "Sale",
    view: {
      status: "done",
      plan: { ...plan, own: false, fromMs: 0 },
      played: played({
        1: [{ ...refused, unsure: { why: "outage" }, playedMs: 48_000 }, undefined],
      }),
    },
  },
  few: {
    title: "Too few messages of one source",
    view: {
      status: "done",
      plan,
      played: played({
        0.25: [held, held],
        0.3: [{ ...refused, unsure: few.unsure }, undefined],
        0.5: [few, undefined],
        1: [few, undefined],
      }),
    },
  },
  rising: {
    title: "More waited at the end, and runs of different lengths",
    simulation: "Sale",
    view: {
      status: "done",
      plan: { ...plan, ...sale, judged: [] },
      played: played({
        1: [{ ...held, playedMs: 41_200 }, undefined],
        2: [
          { ...held, playedMs: 43_500 },
          { ...held, playedMs: 43_600 },
        ],
        ...Object.fromEntries(
          [2.5, 3, 4, 5].map((x) => [x, [{ ...held, unsure: { why: "rising" }, playedMs: 48_000 }, undefined]]),
        ),
      }),
    },
  },
  lost: {
    title: "A few were lost",
    view: unsure({ why: "lost", node: "payments", count: 2, total: 5, few: true }),
  },
  anyway: {
    title: "Something fails at any traffic",
    view: unsure({ why: "anyway", node: "payments", count: 14, total: 1200, itself: "orders" }),
  },
  fallback: {
    title: "Answered with a fallback",
    view: unsure({ why: "fallback", node: "checkout" }),
  },
  together: {
    title: "Two give way at the same moment",
    view: {
      status: "done",
      plan,
      played: played({
        1: [held, held],
        1.25: [
          queue,
          {
            ...queue,
            signs: [
              { ...queue.signs[0], beside: ["payments"] },
              { ...refused.signs[0], atMs: 16_500 },
            ],
          },
        ],
      }),
    },
  },
  more: {
    title: "Too little traffic for an expectation",
    simulation: "Sale",
    view: {
      status: "done",
      plan: { ...plan, ...sale },
      played: played({ 0.1: [little, little], 1: [little, undefined], 10: [little, undefined] }),
    },
  },
  above: {
    title: "Holds with more traffic only",
    simulation: "Sale",
    view: {
      status: "done",
      plan: { ...plan, ...sale },
      played: played({ 1: [little, undefined], 2: [little, undefined], 4: [held, undefined], 10: [held, held] }),
    },
  },
  stopped: {
    title: "Stopped halfway",
    view: {
      status: "done",
      plan,
      played: played({ 1: [held, undefined], 2: [held, undefined], 4: [queue, undefined] }),
      early: "stop",
    },
  },
  time: {
    title: "Out of time",
    view: { status: "done", plan, played: played({ 1: [held, undefined] }), early: "time" },
  },
  stale: { title: "The diagram changed since", view: { status: "done", plan, played: played(found) }, stale: true },
  nothing: { title: "Stopped before anything", view: { status: "idle", stopped: "stop" } },
  edited: { title: "Stopped by an edit", view: { status: "idle", stopped: "edit" } },
  traffic: { title: "No traffic", view: { status: "none", why: "traffic" } },
  refused: { title: "Live can't open the run", view: { status: "done", plan, played: played(found) }, refused: true },
};
