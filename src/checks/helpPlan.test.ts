import { expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { edge, node } from "../test/outages";
import { HELP_RUNS, helpCallers, helpDifference, pairsOf, type HelpBefore, type HelpPair } from "./helpPlan";
import type { OutageMeasure, Recovery } from "./outagePlan";

const o = (share: number | null, over: Partial<OutageMeasure> = {}): HelpBefore => ({
  share,
  there: 1000,
  recoveredMs: 0,
  standIns: {},
  places: { web: -10 * (share ?? 0) },
  expectations: [],
  ...over,
});
const nothing = { callers: new Map(), choice: { changes: [], skipped: [] }, watchedMs: 15_000 };
const pair = (before: HelpBefore, after: OutageMeasure): HelpPair => ({ before, after });
const shares = (...runs: [number | null, number | null][]) =>
  helpDifference(runs.map(([a, b]) => pair(o(a), o(b)))).share;

it("claims less or more only when every run with it lies 2 points beyond every run without it", () => {
  expect(shares([33, 20], [30, 21])).toBe(-1);
  expect(shares([33, 35], [30, 41])).toBe(1);
  expect(shares([33, 20], [30, 29])).toBe(0);
  expect(shares([33, 20], [30, 30])).toBe(0);
  // Each run is better than the same one before, and the worst no better than the best was.
  expect(shares([40, 30], [30, 20])).toBe(0);
  // One better and one worse is luck, however large.
  expect(shares([33, 10], [30, 60])).toBe(0);
  expect(shares([33, 29], [31, 28])).toBe(-1);
  expect(shares([33, 31.1], [30, 28])).toBe(0);
  // By the exact shares: 2% → 0% can be less than 2 points, and 3% → 1% can be 2.
  expect(shares([1.667, 0], [1.667, 0])).toBe(0);
  expect(shares([2.6, 0.6], [2.6, 0.6])).toBe(-1);
  expect(shares([33.1, 31.1], [33.1, 31.1])).toBe(-1);
});

it("claims nothing before every run has played, unless one rules it out", () => {
  expect(helpDifference([])).toMatchObject({ standIns: 0, met: [], broken: [] });
  const before = Array.from({ length: HELP_RUNS }, () => o(33));
  const tried = (...retry: HelpBefore[]) => pairsOf({ ...nothing, before, after: { retry } }, "retry");
  expect(tried(...Array.from({ length: HELP_RUNS - 1 }, () => o(0)))).toBe(undefined);
  expect(tried(...Array.from({ length: HELP_RUNS }, () => o(0)))).toHaveLength(HELP_RUNS);
  expect(tried(o(33))).toHaveLength(1);
});

it("a run without a percentage is no measurement of the share, whichever one it is", () => {
  expect(shares([100, null], [100, null])).toBeNull();
  expect(shares([null, 50], [null, 50])).toBeNull();
  expect(shares([100, 0], [100, null])).toBeNull();
  expect(shares([null, null], [null, null])).toBeNull();
});

it("compares getting back to normal, with never as later than any time", () => {
  const back = (...runs: [Recovery, Recovery][]) =>
    helpDifference(runs.map(([a, b]) => pair(o(50, { recoveredMs: a }), o(50, { recoveredMs: b })))).recovery;
  expect(back([0, 5000], [0, 5500])).toBe(1);
  expect(back([0, 500], [0, 5500])).toBe(0);
  expect(back([null, 3000], [null, 9000])).toBe(-1);
  expect(back([6000, 500], [6100, 5600])).toBe(0);
  expect(back([3000, null], [1000, null])).toBe(1);
  expect(back([null, null], [null, null])).toBe(0);
  expect(back([null, null], [null, 3000])).toBe(0);
  // A run that can't tell says nothing, whatever the other one does.
  expect(back(["unknown", 0], [9000, 0])).toBeNull();
  expect(back([9000, 0], [9000, "unknown"])).toBeNull();
  expect(back(["unknown", "unknown"], ["unknown", "unknown"])).toBeNull();
});

const saved = (...met: [id: string, met: boolean][]) => ({
  expectations: met.map(([id, met]) => ({ id, label: "Orders arrive", met })),
});
it("names an expectation only when every run agrees on it, by its id", () => {
  const d = helpDifference([
    pair(
      o(50, saved(["a", false], ["b", false], ["c", true], ["d", true], ["e", false])),
      o(0, saved(["a", true], ["b", true], ["c", false], ["d", false], ["e", false])),
    ),
    pair(
      o(50, saved(["a", false], ["b", true], ["c", true], ["d", true], ["e", false])),
      o(0, saved(["a", true], ["b", true], ["c", true], ["d", false], ["e", false])),
    ),
  ]);
  // All of them have the same words.
  expect(d.met).toEqual([{ id: "a", label: "Orders arrive" }]);
  expect(d.broken).toEqual([{ id: "d", label: "Orders arrive" }]);
});

it("counts the stand-ins of the callers that gave more of them, in the first run", () => {
  const gave = (standIns: Record<string, number>) => o(0, { standIns });
  const d = (was: Record<string, number>, is: Record<string, number>) => {
    const { standIns, standInsBefore } = helpDifference([pair(gave(was), gave(is)), pair(gave({}), gave({ shop: 9 }))]);
    return [standIns, standInsBefore];
  };
  expect(d({}, { shop: 240 })).toEqual([240, 0]);
  expect(d({ orders: 594 }, { orders: 494, shop: 102 })).toEqual([102, 0]);
  expect(d({ shop: 30 }, { shop: 132 })).toEqual([132, 30]);
  expect(d({ shop: 30 }, { shop: 30 })).toEqual([0, 0]);
});

it("a run that was too big answers for the change", () => {
  expect(pairsOf({ ...nothing, before: [o(1), o(1)], after: { retry: [null] } }, "retry")).toBeNull();
});

it("names a call by its caller, and says which one when several have that name", () => {
  const call = (id: string, from: string, more: object = {}) => ({ ...edge(from, "stock"), id, ...more });
  const d = {
    planning: { requestRoutes: [{ id: "find", address: { method: "GET", path: "/orders" } }] },
    nodes: [
      node("web", "service.node"),
      { ...node("web2", "service.node"), label: " Shop " },
      { ...node("shop", "service.node"), label: "Shop" },
      node("stock", "service.node", { endpoints: [{ id: "buy", method: "POST", path: "/orders" }] }),
    ],
    edges: [
      call("a", "web"),
      call("b", "shop", { props: { endpointId: "buy" } }),
      call("c", "shop", { props: { requestRouteId: "find" } }),
      call("d", "shop", { label: "reserve" }),
      // Another component by the same name, and two that ask the same.
      call("e", "web2"),
      call("f", "web2", { label: "again", props: { endpointId: "gone" } }),
      call("g", "web2", { label: "again" }),
      { ...edge("stock", "web"), id: "out" },
    ],
  } as unknown as DiagramFile;
  expect(Object.fromEntries(helpCallers(d, "stock"))).toEqual({
    a: { name: "web" },
    b: { name: "Shop", call: "POST /orders" },
    c: { name: "Shop", call: "GET /orders" },
    d: { name: "Shop", call: "reserve" },
    e: { name: "Shop", call: "e" },
    f: { name: "Shop", call: "f" },
    g: { name: "Shop", call: "g" },
  });
});
