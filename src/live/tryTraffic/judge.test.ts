import { describe, expect, it } from "vitest";
import { validateDiagram } from "../../interop/native";
import type { DiagramFile, DiagramNode, Expectation, Simulation, TrafficShape } from "../../model/types";
import { cacheAsideFixture } from "../../lab/cacheAsideFixture";
import { formatMultiplier } from "../capacityModel";
import { createSimulationRun } from "../../sim/simulation";
import { LiveController } from "../controller";
import { draftProblem } from "../draftProblem";
import { emptyInputs, freePlaySimulation } from "../playbackInputs";
import { answerOf, verdictOf, type Level, type Reading, type Sign, type TryPlan } from "./plan";
import { planTry, playLevel, simulationAt } from "./play";
import { shareRange } from "./shareRange";
import { searchTraffic, type TryOptions } from "./search";
import { aboutWords, shown, tryWords } from "./words";

// What may pass for an answer: each case here once got a wrong one. Every diagram's right answer can be worked out by
// hand; the sums are in the comments.

type Props = Record<string, unknown>;
const node = (id: string, stencil: string, props: Props = {}): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  props,
});
const source = (id: string, ratePerSec?: number) => node(id, "client.browser", ratePerSec ? { ratePerSec } : {});
/** So many at a time, each taking so long. */
const worker = (id: string, concurrency: number, latencyMs: number, more: Props = {}) =>
  node(id, "service.go", { replicas: 1, jitter: 0, concurrency, latencyMs, ...more });
const diagram = (nodes: DiagramNode[], ways: [string, string, Props?][], sync = false): DiagramFile => ({
  format: "diagrams/v2",
  title: "Known",
  planning: { revision: "p3-w2" },
  nodes,
  edges: ways.map(([from, to, props]) => ({
    id: `${from}-${to}`,
    from,
    to,
    ...(sync && { kind: "sync" as const }),
    ...(props && { props }),
  })),
});
const constant = (ratePerSec: number, durationMs: number, fromMs = 0): TrafficShape => ({
  kind: "constant",
  ratePerSec,
  durationMs,
  fromMs,
});
const saved = (traffic: [string, TrafficShape][], more: Partial<Simulation> = {}): Simulation => ({
  id: "s",
  title: "Saved",
  scale: 1,
  seed: 7,
  ...more,
  traffic: traffic.map(([at, shape], i) => ({ id: `t${i}`, node: at, shape })),
});
const expects = (field: string, op: string, value: number, at = "api", more: Partial<Expectation> = {}) =>
  ({ id: field, label: `${field} ${op} ${value}`, metric: { node: at, field }, op, value, ...more }) as Expectation;

function search(d: DiagramFile, simulation?: Simulation, options: Partial<TryOptions> = {}) {
  const sim = simulation ?? freePlaySimulation(d, emptyInputs());
  const steps = searchTraffic(d, sim, { own: !simulation, now: () => 0, ...options });
  const played = new Map<number, Level>();
  const simulations = new Map<string, Simulation>();
  const order: string[] = [];
  let plan!: TryPlan;
  for (;;) {
    const { done, value } = steps.next();
    if (done) {
      const at = (i?: number) => (i === undefined ? undefined : plan.levels[i]);
      const { holds, fails, sure } = plan ? answerOf(plan, played) : { sure: false };
      const level = (traffic: number): Level => played.get(plan.levels.indexOf(traffic)) ?? [];
      return { end: value, plan, played, simulations, order, holds: at(holds), fails: at(fails), sure, level };
    }
    if (value.kind === "plan") plan = value.plan;
    if (value.kind !== "played") continue;
    const { level, run } = value.next;
    order.push(`${plan.levels[level]}/${run}`);
    expect(order.length, order.join(" ")).toBeLessThan(40);
    const runs = [...(played.get(level) ?? [undefined, undefined])];
    runs[run] = value.reading;
    played.set(level, runs);
    if (value.simulation) simulations.set(`${plan.levels[level]}/${run}`, value.simulation);
  }
}
function playSimulation(d: DiagramFile, plan: TryPlan, simulation: Simulation): Reading {
  const steps = playLevel(d, plan, simulation, () => false);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value!;
  }
}
/** One run of a saved simulation, as it is. */
const playOnce = (d: DiagramFile, simulation: Simulation) =>
  playSimulation(d, planTry(d, simulation, false)!, simulation);

/** Ten at a time in 100 ms, and room for five more: of 100 at once, 85 are turned away. */
const small = diagram([source("in"), worker("api", 10, 100, { queue: { limit: 5 } })], [["in", "api"]], true);

it.each([
  ["a batch as the traffic ends", saved([["in", { kind: "burst", count: 100, atMs: 5000 }]], { durationMs: 10_000 })],
  [
    "a batch from the timeline after the traffic",
    saved([["in", constant(20, 5000)]], {
      durationMs: 10_000,
      timeline: [{ atMs: 7000, action: { do: "inject", node: "in", count: 300 } }],
    }),
  ],
])("plays a saved simulation to its end: %s", (_, simulation) => {
  const [sign] = playOnce(small, simulation).signs;
  expect(sign).toMatchObject({ node: "api", what: "refused" });
  const { holds, fails } = search(small, simulation);
  expect(fails).toBeLessThanOrEqual(1);
  expect(holds ?? 0).toBeLessThan(1);
});

it("counts all that arrived when it says how much was turned away, unfinished work too", () => {
  // 1,000 at once: 992 at work, five waiting, three turned away. Nothing is finished after half a second.
  const d = diagram([source("in"), worker("api", 992, 1000, { queue: { limit: 5 } })], [["in", "api"]], true);
  const batch = (count: number) => saved([["in", { kind: "burst", count }]], { durationMs: 500 });
  expect(playOnce(d, batch(1000)).signs).toEqual([]);
  const [sign] = playOnce(d, batch(1100)).signs;
  expect(sign).toMatchObject({ node: "api", what: "refused", count: 103 });
  expect(sign.share).toBeCloseTo(103 / 1100, 3);
});

it("can't tell when sampling leaves next to nothing of a slow source beside a fast one", { timeout: 60_000 }, () => {
  // One worker can't do 5/s at a second each, but at 1,000,000/s beside it a dot is thousands of messages.
  const d = diagram(
    [source("fast", 1_000_000), node("db", "postgres"), source("slow", 5), worker("one", 1, 1000)],
    [
      ["fast", "db"],
      ["slow", "one"],
    ],
  );
  const own = freePlaySimulation(d, emptyInputs());
  const plan = planTry(d, own, true)!;
  const reading = playSimulation(d, plan, simulationAt(d, plan, plan.start));
  expect(reading.unsure).toEqual({ why: "few", node: "slow" });
  expect(verdictOf(plan, reading)).toBe("unclear");
});

it("can't tell beside a source that hardly shows, whatever went wrong, but does say what", () => {
  const d = diagram(
    [source("fast"), worker("api", 100, 100), source("slow"), worker("one", 1, 1000)],
    [
      ["fast", "api"],
      ["slow", "one"],
    ],
  );
  // 1,000/s at most. In dots of twenty, next to none of the slow one's ten messages is played.
  const at = (rate: number) =>
    playOnce(
      d,
      saved(
        [
          ["fast", constant(rate, 10_000)],
          ["slow", constant(1, 10_000)],
        ],
        { durationMs: 10_000, scale: 20 },
      ),
    );
  expect(at(900)).toMatchObject({ signs: [], unsure: { why: "few", node: "slow" } });
  const over = at(1500);
  expect(over.signs).toMatchObject([{ node: "api", what: "waiting" }]);
  expect(over.unsure).toEqual({ why: "few", node: "slow" });
});

it("plays a coarsely sampled simulation with smaller dots, as many as its source needs", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]]);
  // 150/s is half as much again as it can do; at 100,000 messages a dot, none was ever sent.
  const found = search(d, saved([["in", constant(150, 10_000)]], { durationMs: 10_000, scale: 100_000 }));
  expect(found).toMatchObject({ holds: 0.6, fails: 0.75, sure: true });
});

it("takes only a pass for a pass: not an expectation about a component that's gone", () => {
  const gone = expects("processed", ">", 0, "deleted");
  const found = search(small, saved([["in", constant(300, 10_000)]], { durationMs: 10_000, expectations: [gone] }));
  expect(found).toMatchObject({ holds: undefined, fails: undefined });
  expect(found.level(1)[0]!.unsure).toEqual({ why: "pending", label: "processed > 0" });
  expect(found.order, "any other traffic says the same").toEqual(["1/0"]);
  // One that is missed still decides.
  const both = [gone, expects("rejected", "==", 0)];
  const missed = playOnce(small, saved([["in", constant(300, 10_000)]], { durationMs: 10_000, expectations: both }));
  expect(missed).toMatchObject({ missed: [{ label: "rejected == 0" }] });
  expect(missed.unsure).toBeUndefined();
});

it("judges a run of no length where it starts", () => {
  const sim = (...expectations: Expectation[]) =>
    saved([["in", constant(10, 10_000)]], { durationMs: 0, expectations });
  const play = (...all: Expectation[]) =>
    playSimulation(small, planTry(small, { ...sim(...all), durationMs: 10_000 }, false)!, sim(...all));
  expect(play(expects("processed", "<", 0))).toMatchObject({ missed: [{ atMs: 0 }], unsure: { why: "none" } });
  // Nothing was sent: that says nothing about traffic, met or not.
  expect(play(expects("processed", "<", 1)).unsure).toEqual({ why: "none" });
  expect(play().unsure).toEqual({ why: "none" });
  // So it isn't even tried.
  expect(search(small, sim(expects("rejected", "==", 0))).end).toBe("traffic");
});

it("can't judge a response time before a request has finished", () => {
  const d = diagram([source("in"), worker("api", 1, 30_000)], [["in", "api"]], true);
  const quick = expects("p95", "<", 300);
  const sim = saved([["in", constant(5, 10_000)]], { durationMs: 10_000, expectations: [quick] });
  expect(playOnce(d, sim).unsure).toEqual({ why: "unmeasured", label: "p95 < 300" });
});

it("plays exactly the run whose numbers are shown, seed and dot size too", () => {
  const simulation = saved([["in", constant(45, 10_000)]], { durationMs: 10_000, scale: 8 });
  const found = search(small, simulation);
  for (const run of [0, 1]) {
    const played = found.simulations.get(`${found.fails}/${run}`)!;
    expect(playSimulation(small, found.plan, played)).toEqual(found.level(found.fails!)[run]);
  }
  // And Live plays it the same: what its answer says was turned away is what Live counts.
  const at = shown({ status: "done", plan: found.plan, played: found.played })!;
  const evidence = found.played.get(at.level)![at.run]!.signs[0];
  const live = new LiveController(small, { replayDelayMs: 0, maxParticles: 0 });
  live.selectSimulation(found.simulations.get(`${found.fails}/${at.run}`)!);
  live.seek(10_000);
  const { scale = 1, nodes } = live.snapshot();
  expect(evidence).toMatchObject({ node: "api", what: "refused" });
  expect(Math.round(nodes.api.rejected! * scale)).toBe(evidence.count);
  const [first, second] = [0, 1].map((run) => found.simulations.get(`${found.fails}/${run}`)!);
  expect(second.seed).toBe(8);
  expect(second.scale).toBeLessThanOrEqual(first.scale!);
});

it("tells a limit from a request that was wrong, whatever a limit is called", () => {
  const limited = (id: string) =>
    diagram(
      [
        source("in"),
        node("ext", "generic.external-api", {
          latencyMs: 10,
          api: { quotas: [{ id, unit: "requests", algorithm: "token-bucket", amount: 5, windowMs: 1000, burst: 5 }] },
        }),
      ],
      [["in", "ext"]],
      true,
    );
  const simulation = saved([["in", constant(20, 10_000)]], { durationMs: 10_000 });
  const [a, b] = ["route-1", "limit"].map((id) => playOnce(limited(id), simulation).signs);
  expect(a).toMatchObject([
    { node: "ext", what: "refused" },
    { node: "in", what: "lost", because: ["ext"], failed: true },
  ]);
  expect(a).toEqual(b);
});

it("dates a pile-up from when it began, not from when the place was last empty", () => {
  // a: 20 at once, then as many as it can do until 6 s, then 2/s too many. b: 2/s too many from 1 s, and room for five.
  const d = diagram(
    [source("s1"), worker("a", 1, 100), source("s2"), worker("b", 1, 100, { queue: { limit: 5 } })],
    [
      ["s1", "a"],
      ["s2", "b"],
    ],
    true,
  );
  const { signs } = playOnce(
    d,
    saved(
      [
        ["s1", { kind: "burst", count: 20 }],
        ["s1", constant(10, 6000)],
        ["s1", constant(12, 6000, 6000)],
        ["s2", constant(12, 11_000, 1000)],
      ],
      { durationMs: 12_000 },
    ),
  );
  expect(signs.map(({ node, what }) => [node, what])).toEqual([
    ["b", "refused"],
    ["s2", "lost"],
    ["a", "waiting"],
  ]);
  expect(signs[2].atMs).toBeGreaterThan(5500);
  expect(signs[2].atMs).toBeLessThan(7500);
});

it("holds when all of it got done, also if it waited, and can't tell when it didn't", () => {
  const d = diagram([source("in"), worker("api", 1, 100)], [["in", "api"]]);
  // 60 too many after 6 s, and then exactly as many as it can do.
  const flat: [string, TrafficShape][] = [
    ["in", constant(20, 6000)],
    ["in", constant(10, 6000, 6000)],
  ];
  // It jumps at the end, by 90, and by 390, which takes longer than is waited for.
  const jump = (rate: number): [string, TrafficShape][] => [
    ["in", constant(5, 10_000)],
    ["in", constant(rate, 2000, 10_000)],
  ];
  for (const traffic of [flat, jump(55)]) {
    const reading = playOnce(d, saved(traffic, { durationMs: 12_000 }));
    expect(reading).toMatchObject({ signs: [], missed: [] });
    expect(reading.unsure).toBeUndefined();
  }
  expect(playOnce(d, saved(jump(205), { durationMs: 12_000 }))).toMatchObject({ signs: [], unsure: { why: "rising" } });
});

/** Two services that call each other for ever, and each time round also tell a database: no estimate sees it. */
const loop = diagram(
  [
    source("in"),
    worker("a", 2000, 10),
    worker("b", 2000, 10),
    node("db", "postgres", { latencyMs: 10, concurrency: 5000 }),
  ],
  [
    ["in", "a", { travelMs: 10 }],
    ["a", "b", { travelMs: 10 }],
    ["b", "a", { travelMs: 10 }],
    ["a", "db", { travelMs: 10 }],
    ["b", "db", { travelMs: 10 }],
  ],
);

it("stops a run that makes more messages than its budget, and doesn't judge it", { timeout: 60_000 }, () => {
  const batch = saved([["in", { kind: "burst", count: 1500 }]], { durationMs: 4000 });
  for (const step of searchTraffic(loop, batch, { own: false, now: () => 0 }))
    if (step.kind === "played") {
      expect(step.reading).toMatchObject({ signs: [], missed: [], unsure: { why: "tooBig" }, playedMs: 0 });
      expect(step.simulation, "nothing to open").toBeUndefined();
      break;
    }
});

it("goes up when an expectation needs more traffic", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]]);
  // 10/s for ten seconds is about a hundred; 150 take 1.5× at least. From 10×, 100/s, it can't keep up.
  const enough = [expects("processed", ">=", 150)];
  const found = search(d, saved([["in", constant(10, 10_000)]], { durationMs: 10_000, expectations: enough }));
  expect(found.holds).toBe(10);
  // Where the rest fails instead, it says both.
  const quick = [...enough, expects("p95", "<", 400)];
  const busy = search(d, saved([["in", constant(30, 10_000)]], { durationMs: 10_000, expectations: quick }));
  expect(busy.holds).toBeGreaterThanOrEqual(2);
  expect(busy.fails).toBeGreaterThan(busy.holds!);
});

it("looks below as well when no traffic above meets it", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]]);
  const never = search(
    d,
    saved([["in", constant(10, 10_000)]], { durationMs: 10_000, expectations: [expects("processed", ">=", 1e6)] }),
  );
  expect(never.holds).toBeUndefined();
  expect(never.order).toContain("10/0");
  expect(never.order).toContain("0.1/0");
});

const topic = (readers: DiagramNode[]) =>
  diagram(
    [source("in"), node("log", "kafka.topic", { partitions: 1 }), ...readers],
    [["in", "log"], ...readers.map((r): [string, string, Props] => ["log", r.id, { group: r.id }])],
  );

it("names only the consumers that fall behind", () => {
  const d = topic([worker("fast", 50, 100), worker("slow", 1, 100)]);
  const { signs } = playOnce(d, saved([["in", constant(20, 12_000)]], { durationMs: 12_000 }));
  expect(signs).toMatchObject([{ node: "log", what: "waiting", because: ["slow"] }]);
});

it.each([0, 2000])("doesn't judge a simulation that takes a consumer down itself, at %i ms", (atMs) => {
  const d = topic([worker("only", 50, 100)]);
  const shape: [string, TrafficShape][] = [["in", constant(50, 10_000)]];
  const timeline = [{ atMs, action: { do: "status" as const, node: "only", status: "down" as const } }];
  const found = search(d, saved(shape, { durationMs: 10_000, timeline }));
  expect(found).toMatchObject({ holds: undefined, fails: undefined, order: ["1/0"] });
  expect(found.level(1)[0]).toMatchObject({ unsure: { why: "outage" } });
  // Where all is finished in spite of it, that is proof as good as any.
  const unhurt = [{ ...timeline[0], action: { ...timeline[0].action, node: "spare" } }];
  const two = { ...d, nodes: [...d.nodes, worker("spare", 1, 100)] };
  expect(search(two, saved(shape, { durationMs: 10_000, timeline: unhurt })).holds).toBe(10);
  expect(search(d, saved(shape, { durationMs: 10_000 })).holds).toBe(10);
  // With an expectation there's something to go by.
  const most = [expects("processed", ">=", 20, "only")];
  const judged = search(d, saved(shape, { durationMs: 10_000, timeline, expectations: most }));
  expect(judged.holds ?? judged.fails).toBeDefined();
});

it("has other luck the second time, also for the largest seeds", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]]);
  for (const seed of [2 ** 53, 2 ** 32 - 1, -1, 7]) {
    const plan = planTry(d, saved([["in", constant(10, 10_000)]], { seed }), false)!;
    const [first, second] = [0, 1].map((run) => simulationAt(d, plan, plan.start, run).seed!);
    expect(second >>> 0).not.toBe(first >>> 0);
    expect(first).toBe(seed);
  }
});

it("gets on from a multiplier next to nothing", () => {
  const d = diagram([source("in", 45), worker("api", 10, 100)], [["in", "api"]]);
  const own = { ...freePlaySimulation(d, emptyInputs()), multipliers: { traffic: 1e-10 } };
  const steps = search(d, undefined);
  expect(steps).toMatchObject({ holds: 2, fails: 2.5 });
  const tiny = search(d, { ...own, scale: 1 }, { own: true });
  expect(tiny).toMatchObject({ end: "complete", holds: 2, fails: 2.5, sure: true });
  expect(tiny.level(1e-10)[0]!.unsure).toEqual({ why: "none" });
});

it("says whom a component waited for when it gave up", () => {
  const d = diagram(
    [source("in"), worker("checkout", 50, 10), worker("payments", 1, 100, { queue: { limit: 20 } })],
    [
      ["in", "checkout"],
      ["checkout", "payments", { caller: { deadlineMs: 500 } }],
    ],
    true,
  );
  const found = search(d, saved([["in", constant(20, 20_000)]], { durationMs: 20_000 }));
  const level = found.plan.levels.indexOf(found.fails!);
  const [sign] = found.level(found.fails!)[1]!.signs;
  expect(sign).toMatchObject({ node: "checkout", what: "lost", because: ["payments"] });
  const { plan, played } = found;
  const { lines } = tryWords(
    { status: "done", plan, played },
    (id) => id,
    () => false,
    undefined,
  );
  expect(level).toBeGreaterThanOrEqual(0);
  expect(lines.join(" ").replace(/[\u2068\u2069]/g, "")).toMatch(
    /First to give way: checkout.*It gave up on \d+% of its work.*It mostly waited for payments\./,
  );
});

it("knows a diagram that Live won't open a run of, for what its file already has", () => {
  const d = { ...diagram([source("in", 45), worker("api", 10, 100)], [["in", "api"]]), simulations: [] };
  const { simulations, fails } = search(d);
  const run = simulations.get(`${fails}/1`)!;
  expect(draftProblem(d, run)).toBeUndefined();
  const full = { ...d, simulations: [saved([["in", constant(3333, 60_000)]])] };
  expect(validateDiagram(full).ok).toBe(true);
  expect(draftProblem(full, run)).toBeTruthy();
});

it.each([
  ["a batch", { traffic: [{ id: "b", node: "api", shape: { kind: "burst", count: 100 } }] }],
  ["an injection", { timeline: [{ atMs: 0, action: { do: "inject", node: "api", count: 100 } }] }],
] as [string, Partial<Simulation>][])("counts %s at the very first moment", (_, sent) => {
  const reading = playOnce(small, { ...saved([]), durationMs: 2000, ...sent });
  expect(reading.signs).toMatchObject([{ node: "api", what: "refused", count: 85, share: 0.85 }]);
  expect(reading.unsure).toBeUndefined();
});

it("counts work sent straight to a component among what reached it", () => {
  // 292 at work, five waiting: three of 300 turned away is exactly 1%, which still holds.
  const d = diagram([worker("api", 292, 100, { queue: { limit: 5 }, failureRate: 0.1 })], []);
  const inject = (count: number) =>
    playOnce(d, {
      ...saved([]),
      durationMs: 2000,
      timeline: [{ atMs: 10, action: { do: "inject", node: "api", count } }],
    }).signs;
  expect(inject(300)).toEqual([]);
  // One at a time none is ever turned away, so it's the others' doing, however few they are.
  expect(inject(301)).toMatchObject([{ node: "api", what: "refused", count: 4 }]);
  expect(inject(301)[0].share).toBeCloseTo(4 / 301, 6);
});

const one = diagram([source("in"), worker("api", 1, 100)], [["in", "api"]], true);

it.each(["p50", "p95"])("judges %s of a service that is called, as the simulation does", (field) => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]], true);
  const at = (limit: number) =>
    playOnce(
      d,
      saved([["in", constant(5, 10_000)]], { durationMs: 10_000, expectations: [expects(field, "<", limit)] }),
    );
  expect(at(300)).toMatchObject({ missed: [] });
  expect(at(300).unsure).toBeUndefined();
  expect(at(50)).toMatchObject({ missed: [{ label: `${field} < 50`, node: "api" }] });
  expect(at(50).unsure).toBeUndefined();
});

it("judges a response time on the requests that had finished when it was due", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]], true);
  const due = (atMs: number) =>
    playOnce(
      d,
      saved([["in", constant(2, 6000, 1000)]], {
        durationMs: 7000,
        expectations: [expects("p95", "<", 50, "api", { when: "at", atMs })],
      }),
    );
  expect(due(500).unsure).toEqual({ why: "unmeasured", label: "p95 < 50" });
  expect(due(6005)).toMatchObject({ missed: [{ label: "p95 < 50", atMs: 6010 }] });
});

it("tells expectations with the same words apart", () => {
  const same = { label: "Order" };
  const expectations = [
    expects("processed", ">=", 2, "api", { ...same, id: "a" }),
    expects("processed", ">=", 1, "gone", { ...same, id: "b" }),
  ];
  const reading = playOnce(one, saved([["in", constant(1, 1000)]], { durationMs: 3000, expectations }));
  expect(reading.missed).toMatchObject([{ label: "Order", node: "api" }]);
  expect(reading.unsure).toBeUndefined();
});

it("doesn't take two halves of a message for one that was sent", () => {
  const halves: [string, TrafficShape][] = [
    ["in", constant(0.06, 1000)],
    ["in", constant(0.06, 1000, 1000)],
  ];
  const found = search(one, saved(halves, { durationMs: 10_000 }));
  expect(found.holds).toBeUndefined();
  expect(found.level(10)[0]!.unsure).toEqual({ why: "none" });
});

const wordsOf = ({ plan, played }: Pick<ReturnType<typeof search>, "plan" | "played">) =>
  tryWords(
    { status: "done", plan, played },
    (id) => id,
    () => false,
    undefined,
  );

it("doesn't say that it holds at all traffic played when less of it didn't", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]]);
  const expectations = [expects("processed", ">=", 150)];
  const found = search(d, saved([["in", constant(10, 5000)]], { durationMs: 20_000, expectations }));
  expect(found.holds).toBe(10);
  const { headline, notes } = wordsOf(found);
  expect(headline.replace(/[\u2068\u2069]/g, "")).toBe("Measured: holds at 10×");
  expect(notes.join(" ")).toContain("At some lower settings it didn't hold, or that couldn't be told");
});

it("can't tell when an expectation is within a few dots of its limit", () => {
  const d = diagram([source("in"), worker("api", 50, 100)], [["in", "api"]], true);
  // 80 a second are done after about 300 ms: 16 or so by 500 ms.
  const at = (least: number, scale: number) =>
    playOnce(
      d,
      saved([["in", constant(80, 12_000)]], {
        durationMs: 12_000,
        scale,
        expectations: [expects("processed", ">=", least, "api", { when: "at", atMs: 500 })],
      }),
    );
  expect(at(10, 1)).toMatchObject({ missed: [] });
  expect(at(10, 1).unsure).toBeUndefined();
  expect(at(10, 8).unsure).toEqual({ why: "close", label: "processed >= 10" });
  expect(at(100, 8)).toMatchObject({ missed: [{ label: "processed >= 100" }] });
  expect(at(100, 8).unsure).toBeUndefined();
});

it("doesn't take large dots for too much where a limit is a few messages", { timeout: 60_000 }, () => {
  // 20/s to one that takes 50/s, and 5 at once: that holds. But a dot of more than 5 messages never fits.
  const quota = { id: "rate", unit: "requests", algorithm: "token-bucket", amount: 50, windowMs: 1000, burst: 5 };
  const d = diagram(
    [
      source("busy"),
      worker("big", 10_000, 10),
      source("calm"),
      node("ext", "generic.external-api", { latencyMs: 10, api: { quotas: [quota] } }),
    ],
    [
      ["busy", "big"],
      ["calm", "ext"],
    ],
    true,
  );
  const beside = (ratePerSec: number, expectations?: Expectation[]) => {
    const traffic: [string, TrafficShape][] = [
      ["busy", constant(ratePerSec, 60_000)],
      ["calm", constant(20, 60_000)],
    ];
    const plan = planTry(d, saved(traffic, { durationMs: 62_000, expectations }), false)!;
    return [0, 1].map((run) => {
      const simulation = simulationAt(d, plan, plan.start, run);
      const reading = playSimulation(d, plan, simulation);
      return { fits: (simulation.scale as number) <= 5, says: verdictOf(plan, reading), unsure: reading.unsure };
    });
  };
  const coarse = { fits: false, says: "unclear", unsure: { why: "coarse", node: "ext" } };
  const fine = { fits: true, says: "holds", unsure: undefined };
  expect(beside(1300)).toEqual([fine, fine]);
  // The second run's dots are smaller, but not always small enough.
  expect(beside(2600)).toEqual([coarse, fine]);
  expect(beside(9000)).toEqual([coarse, coarse]);
  expect(beside(9000, [expects("rejected", "<=", 0, "ext")])).toEqual([coarse, coarse]);
  // With less traffic the dots are small enough again, and it can tell.
  const all = search(
    d,
    saved(
      [
        ["busy", constant(9000, 60_000)],
        ["calm", constant(20, 60_000)],
      ],
      { durationMs: 62_000 },
    ),
  );
  expect(all.fails).toBeUndefined();
  expect(all.holds).toBeLessThan(1);
  const view = { status: "done" as const, plan: all.plan, played: all.played };
  expect(
    JSON.stringify(
      tryWords(
        view,
        (id) => id,
        () => false,
        undefined,
      ),
    ),
  ).toContain("rate limit takes only a few");
});

it("can't tell when what waits grows too slowly to be sure, and never calls that holding", () => {
  // 101/s to one that can do 100/s: a message more each second, which is 1% of the traffic.
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]], true);
  const reading = playOnce(d, saved([["in", constant(101, 20_000)]], { durationMs: 40_000 }));
  expect(reading).toMatchObject({ signs: [], unsure: { why: "rising" } });
});

it("prices a short spike as what it sends, not as if it lasted", () => {
  const d = diagram(
    [source("main"), worker("api", 10_000, 100), source("slow"), worker("one", 1, 100)],
    [
      ["main", "api"],
      ["slow", "one"],
    ],
  );
  const spike: TrafficShape = {
    kind: "spike",
    baseRate: 10,
    peakRate: 5000,
    atMs: 30_000,
    peakMs: 100,
    durationMs: 60_000,
  };
  const sim = saved(
    [
      ["main", spike],
      ["slow", constant(0.05, 60_000)],
    ],
    { durationMs: 65_000, scale: 10 },
  );
  const plan = planTry(d, sim, false)!;
  expect(simulationAt(d, plan, plan.start).scale).toBe(1);
  expect(playSimulation(d, plan, simulationAt(d, plan, plan.start)).unsure).toBeUndefined();
});

it("uses diagrams the app would open", () => {
  for (const d of [small, loop, topic([worker("fast", 50, 100)])]) expect(validateDiagram(d).ok).toBe(true);
});

// An answer needs proof. Each of these got one without.

const breaker = { minimumCalls: 2, slowCallMs: 200, slowPercent: 50, openMs: 5000, halfOpenCalls: 1 };
it("doesn't overlook what a circuit breaker gives up on", () => {
  // The database does 10/s and gets 20/s: soon it's slow, and the breaker lets almost nothing through.
  const d = diagram(
    [source("in"), worker("api", 100, 10), worker("db", 1, 100)],
    [
      ["in", "api"],
      ["api", "db", { caller: { deadlineMs: 5000, breaker } }],
    ],
    true,
  );
  const reading = playOnce(d, saved([["in", constant(20, 10_000)]], { durationMs: 10_000 }));
  expect(reading.unsure).toBeUndefined();
  expect(reading.signs[0]).toMatchObject({ node: "api", what: "lost", because: ["db"], failed: true });
  expect(reading.signs[0].share).toBeGreaterThan(0.8);
});

it.each<[string, Partial<Simulation> & { traffic?: Simulation["traffic"] }]>([
  ["a batch", { traffic: [{ id: "b", node: "in", shape: { kind: "burst", count: 1000, atMs: 10_000 } }] }],
  ["an injection", { timeline: [{ atMs: 10_000, action: { do: "inject", node: "in", count: 1000 } }] }],
])("lets %s at the very last moment get there before it judges", (_, sent) => {
  // One at work and two waiting: 997 are turned away, after the simulation's own end.
  const d = diagram([source("in"), worker("api", 1, 100, { queue: { limit: 2 } })], [["in", "api"]]);
  const reading = playOnce(d, { ...saved([]), durationMs: 10_000, ...sent });
  expect(reading).toMatchObject({ signs: [{ node: "api", what: "refused", count: 997 }] });
  expect(reading.unsure).toBeUndefined();
  // What it plays on after that isn't the simulation's own time.
  expect(reading.playedMs).toBe(10_000);
});

it("doesn't say that it kept growing when it fell before the end, and all was finished", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]], true);
  const nearly: [string, TrafficShape][] = [
    ["in", constant(120, 9800)],
    ["in", constant(10, 200, 9800)],
  ];
  const all = playOnce(d, saved(nearly, { durationMs: 20_000 }));
  expect(all).toMatchObject({ signs: [], missed: [] });
  // It did pile up for nearly all of the time, so that isn't holding either.
  expect(all.unsure).toEqual({ why: "rising" });
  expect(playOnce(d, saved(nearly, { durationMs: 10_000 }))).toMatchObject({ signs: [], unsure: { why: "rising" } });
  // Without that, and with more than the time after it can make up for, it did.
  const reading = playOnce(d, saved([["in", constant(150, 9800)]], { durationMs: 20_000 }));
  expect(reading).toMatchObject({ signs: [{ node: "api", what: "waiting" }] });
  expect(reading.unsure).toBeUndefined();
});

it("judges two expectations with the same id each by its own result", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]], true);
  const both = [1, 10_000].map((least) => ({ ...expects("processed", ">=", least), id: "e" }));
  for (const expectations of [both, [...both].reverse()]) {
    const reading = playOnce(d, saved([["in", constant(20, 10_000)]], { durationMs: 10_000, expectations }));
    expect(reading.missed.map((m) => m.label)).toEqual(["processed >= 10000"]);
  }
});

it("never plays two settings that read the same", () => {
  const d = diagram([source("in"), worker("api", 2, 100)], [["in", "api"]], true);
  const found = search(
    d,
    saved([["in", constant(19.99, 20_000)]], { durationMs: 20_000, multipliers: { traffic: 1.001 } }),
  );
  const names = found.plan.levels.map(formatMultiplier);
  expect(new Set(names).size).toBe(names.length);
  expect(found.plan.levels).toContain(1.001);
});

it("takes a zero for a zero where there was something to measure", () => {
  // Nothing is ever stored, so every request goes on to the origin: that is 0%, not nothing.
  const d = cacheAsideFixture();
  const id = d.nodes.find((n) => n.props?.cache)!.id;
  d.nodes.find((n) => n.id === id)!.props!.cache = { rules: [], default: { noStore: true } };
  const from = d.nodes.find((n) => !d.edges.some((e) => e.to === n.id))!.id;
  const offload = [expects("originOffload", ">=", 50, id)];
  const reading = playOnce(d, saved([[from, constant(20, 5000)]], { durationMs: 5000, expectations: offload }));
  expect(reading).toMatchObject({ missed: [{ label: "originOffload >= 50" }] });
  expect(reading.unsure).toBeUndefined();
});

it("waits for something to measure before a time can be short enough", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]], true);
  const at = (limit: number) =>
    playOnce(
      d,
      saved([["in", constant(5, 5000, 1000)]], {
        durationMs: 6000,
        expectations: [expects("p95", "<", limit, "api", { when: "eventually" })],
      }),
    );
  expect(at(200)).toMatchObject({ missed: [] });
  expect(at(200).unsure).toBeUndefined();
  // It was 0 before the first request, which isn't under 50.
  expect(at(50)).toMatchObject({ missed: [{ label: "p95 < 50" }] });
});

it("names first what gave way first, to the step, and both when it was the same one", () => {
  // Each has room for so many at once, and gets a batch of 20. The one declared first gets it later, or together.
  const first = (lateMs: number) => {
    const d = diagram(
      [
        source("s1"),
        source("s2"),
        worker("a", 1, 500, { queue: { limit: 2 } }),
        worker("b", 1, 500, { queue: { limit: 2 } }),
      ],
      [
        ["s1", "a"],
        ["s2", "b"],
      ],
    );
    const batch = (atMs: number): TrafficShape => ({ kind: "burst", count: 20, atMs });
    const simulation = saved(
      [
        ["s1", batch(1000 + lateMs)],
        ["s2", batch(1000)],
      ],
      { durationMs: 20_000 },
    );
    return { ...playOnce(d, simulation), plan: planTry(d, simulation, false)! };
  };
  expect(first(50).signs[0]).toMatchObject({ node: "b" });
  expect(first(50).signs[0].beside).toBeUndefined();
  const { plan, ...same } = first(0);
  expect([same.signs[0].node, ...same.signs[0].beside!].sort()).toEqual(["a", "b"]);
  const view = { status: "done" as const, plan, played: new Map([[plan.start, [same, same]]]) };
  const lines = tryWords(
    view,
    (id) => id.toUpperCase(),
    () => false,
    undefined,
  ).lines.join("\n");
  expect(lines).toMatch(/at the same moment: .*A.*B/);
});

it("says that too few were lost to tell, and not that it held", () => {
  // Three at a time of five: two are turned away.
  const d = diagram([source("in"), worker("api", 1, 100, { queue: { limit: 2 } })], [["in", "api"]]);
  const five = saved([["in", { kind: "burst", count: 5 }]], { durationMs: 5000 });
  const reading = playOnce(d, five);
  expect(reading).toMatchObject({ signs: [], unsure: { why: "lost", node: "api", of: { count: 2, total: 5 } } });
  const plan = planTry(d, five, false)!;
  const view = { status: "done" as const, plan, played: new Map([[plan.start, [reading, reading]]]) };
  const words = tryWords(
    view,
    (id) => id,
    () => false,
    undefined,
  );
  expect(words.headline).not.toContain("holds at");
  expect(words.lines.join(" ")).toMatch(/lost 2 of 5 messages: too few/);
});

it("holds when what was turned away was tried again and finished", () => {
  // Two at a time, and a batch of four: two come back a little later.
  const retry = { maxAttempts: 5, backoffMs: 200, strategy: "fixed", retryOn: ["throttled"] };
  const d = diagram(
    [
      source("in"),
      worker("api", 50, 10),
      node("ext", "generic.external-api", { latencyMs: 50, api: { maxInFlight: 2 } }),
    ],
    [
      ["in", "api"],
      ["api", "ext", { caller: { deadlineMs: 5000, retry } }],
    ],
    true,
  );
  const reading = playOnce(d, saved([["in", { kind: "burst", count: 4 }]], { durationMs: 5000 }));
  expect(reading).toMatchObject({ signs: [], missed: [] });
  expect(reading.unsure).toBeUndefined();
});

it("leaves it open whether a fallback is good enough", () => {
  const d = diagram(
    [source("in"), worker("api", 50, 10), worker("extra", 1, 100, { queue: { limit: 1 } })],
    [
      ["in", "api"],
      ["api", "extra", { caller: { deadlineMs: 5000, fallback: { on: ["shed"], latencyMs: 5 } } }],
    ],
    true,
  );
  const reading = playOnce(d, saved([["in", constant(40, 5000)]], { durationMs: 5000 }));
  expect(reading).toMatchObject({ signs: [], unsure: { why: "fallback", node: "api" } });
});

it("counts by how much an expectation was missed in the end, not when it first was", () => {
  // A dot is five messages, and what waits grows by one dot at a time: past 50, and then past 500.
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]], true);
  const sim = saved([["in", constant(200, 10_000)]], {
    durationMs: 10_000,
    scale: 5,
    expectations: [expects("backlog", "<", 50, "api", { when: "always" })],
  });
  const plan = planTry(d, sim, false)!;
  const reading = playSimulation(d, plan, { ...simulationAt(d, plan, plan.start), scale: 5 });
  expect(reading.missed).toHaveLength(1);
  expect(reading.unsure).toBeUndefined();
});

/** An outside API: so many requests a minute, or so many of a hundred failing. */
const outside = (api: Props) => node("api", "generic.external-api", { latencyMs: 50, api });
const perMinute = (amount: number, burst = amount) => ({
  quotas: [{ id: "q", unit: "requests", algorithm: "token-bucket", amount, windowMs: 60_000, burst }],
});
const from = (d: DiagramFile, revision: string) => ({ ...d, planning: { revision } }) as DiagramFile;
const inject = (at: string, count: number, atMs = 0, spreadMs?: number): Partial<Simulation> => ({
  timeline: [{ atMs, action: { do: "inject", node: at, count, ...(spreadMs && { spreadMs }) } }],
});

it("doesn't stop between two messages that are still to be sent", () => {
  // One request a minute: 1 and then 9 of 10 turned away, over ten seconds that begin when the simulation ends.
  const d = diagram([source("in"), outside(perMinute(1))], [["in", "api"]], true);
  const sim = { ...saved([]), ...inject("in", 20, 10_000, 10_000), durationMs: 10_000 };
  const reading = playOnce(d, sim);
  expect(reading).toMatchObject({
    signs: [{ node: "api", what: "refused", count: 19 }, { node: "in" }],
    playedMs: 20_000,
  });
  expect(reading.unsure).toBeUndefined();
  expect(search(d, sim).holds).toBe(undefined);
});

it.each([
  ["azure.service-bus.queue", "p4"],
  ["kafka.topic", "p4"],
  ["azure.service-bus.queue", "p4-w2"],
])("doesn't overlook what an API refuses from a broker that forgets it: %s, %s", (broker, revision) => {
  const d = from(
    diagram(
      [source("in"), node("bus", broker), outside(perMinute(1)), worker("other", 20, 10)],
      [
        ["in", "bus"],
        ["bus", "api", { group: "a" }],
        ...(broker === "kafka.topic" ? [["bus", "other", { group: "b" }] as [string, string, Props]] : []),
      ],
    ),
    revision,
  );
  const sim = saved([["in", { kind: "burst", count: 20 }]], { durationMs: 10_000 });
  expect(playOnce(d, sim)).toMatchObject({ unsure: { why: "lost", node: "api" } });
  expect(search(d, sim)).toMatchObject({ holds: undefined });
});

it("wants all of it done, whichever way it got there", () => {
  const broken = outside({ errorRate: 1 });
  const unused = diagram([source("in"), broken], [["in", "api"]], true);
  const both = diagram([source("in"), source("push"), broken], [["in", "api"]], true);
  both.edges.push({ id: "push-api", from: "push", to: "api", kind: "async" });
  const sims: [DiagramFile, Simulation][] = [
    [unused, { ...saved([]), ...inject("api", 20), durationMs: 10_000 }],
    [both, saved([["push", constant(2, 10_000)]], { durationMs: 10_000 })],
  ];
  for (const [d, sim] of sims) {
    expect(playOnce(d, sim)).toMatchObject({ signs: [], unsure: { why: "anyway", node: "api" } });
    expect(search(d, sim)).toMatchObject({ holds: undefined, fails: undefined });
  }
});

/** What the answer says, in the words on the screen. */
const says = (d: DiagramFile, sim: Simulation) =>
  tryWords(
    { status: "done", ...search(d, sim) },
    (id) => id,
    () => false,
    undefined,
  )
    .lines.join(" ")
    .replace(/[\u2066-\u2069]/g, "");

it.each<[string, DiagramNode, Props?]>([
  ["an API that always fails", outside({ errorRate: 1 })],
  ["a deadline that is shorter than the work", worker("api", 50, 500), { caller: { deadlineMs: 300 } }],
])("doesn't blame the traffic for %s", (_, api, props) => {
  const d = diagram([source("in"), api], [["in", "api", props]], true);
  const sim = saved([["in", constant(2, 10_000)]], { durationMs: 10_000 });
  const found = search(d, sim);
  expect(found).toMatchObject({ holds: undefined, fails: undefined });
  for (const level of found.played.values()) expect(level[0]).toMatchObject({ signs: [], unsure: { why: "anyway" } });
  expect(says(d, sim)).toContain("lost 200 of 200 messages. Some are lost even when they're sent one at a time");
});

it("tries one at a time with the kind of message that is sent", () => {
  // Only orders go to the API, which always answers too late.
  const d = diagram(
    [source("in"), worker("api", 50, 500)],
    [["in", "api", { filter: ["Order"], caller: { deadlineMs: 300 } }]],
    true,
  );
  const sim = saved([["in", constant(2, 10_000)]], { durationMs: 10_000 });
  sim.traffic[0].messageType = "Order";
  expect(playOnce(d, sim)).toMatchObject({ signs: [], unsure: { why: "anyway", node: "in" } });
});

it("still blames it where much more is lost than one at a time", () => {
  // It does 20/s, and fails one in twenty anyway.
  const d = diagram(
    [source("in"), worker("api", 2, 100, { failureRate: 0.05 })],
    [["in", "api", { caller: { deadlineMs: 400 } }]],
    true,
  );
  const reading = playOnce(d, saved([["in", constant(60, 10_000)]], { durationMs: 10_000 }));
  expect(reading.signs).toMatchObject([
    { node: "api", what: "waiting" },
    { node: "in", what: "lost" },
  ]);
  expect(reading.unsure).toBeUndefined();
});

it("names only what lost something in the end", () => {
  // The first refuses 15 of 20, and all are tried again with success. The second refuses for good.
  const again = {
    deadlineMs: 5000,
    retry: { maxAttempts: 10, backoffMs: 300, strategy: "fixed", retryOn: ["throttled"] },
  };
  const quick = { ...perMinute(5).quotas[0], id: "r", amount: 20, windowMs: 1000 };
  const d = diagram(
    [
      source("in"),
      source("late"),
      node("first", "generic.external-api", { latencyMs: 50, api: { quotas: [quick] } }),
      outside(perMinute(1)),
    ],
    [
      ["in", "first", { caller: again }],
      ["late", "api"],
    ],
    true,
  );
  const traffic: [string, TrafficShape][] = [
    ["in", { kind: "burst", count: 20 }],
    ["late", { kind: "burst", count: 20, atMs: 2000 }],
  ];
  const reading = playOnce(from(d, "p4-w3"), saved(traffic, { durationMs: 10_000 }));
  expect(reading.unsure).toBeUndefined();
  expect(reading.signs.map((s) => s.node)).toEqual(["api", "late"]);
  // And with only the first, all of it got done.
  const fine = playOnce(from(d, "p4-w3"), saved(traffic.slice(0, 1), { durationMs: 10_000 }));
  expect(fine).toMatchObject({ signs: [] });
  expect(fine.unsure).toBeUndefined();
});

it("says how long after the traffic something gave way, and never that a run lasted for ever", () => {
  // All are sent at the end, and get to the API half a second later.
  const d = diagram(
    [source("in"), worker("shop", 50, 500), outside(perMinute(1))],
    [
      ["in", "shop"],
      ["shop", "api"],
    ],
    true,
  );
  const sim = saved([["in", { kind: "burst", count: 20, atMs: 10_000 }]], { durationMs: 10_000 });
  const reading = playOnce(d, sim);
  expect(reading.signs[0]).toMatchObject({ node: "api", afterMs: 510 });
  const plan = planTry(d, sim, false)!;
  const words = tryWords(
    { status: "done", plan, played: new Map([[plan.start, [reading, reading]]]) },
    (id) => id,
    () => false,
    undefined,
  );
  expect(words.lines.join(" ").replace(/[\u2068\u2069]/g, "")).toContain(
    "First to give way: api, 0.5 s after the traffic ended.",
  );
  const none = playOnce(d, saved([["in", { kind: "burst", count: 20 }]], { durationMs: 0 }));
  expect(none.playedMs).toBe(0);
});

it("judges a batch at the end like one at the start", () => {
  // Thirty, one at a time: done in three seconds.
  const d = diagram([source("in"), worker("api", 1, 100)], [["in", "api"]], true);
  for (const atMs of [0, 10_000]) {
    const reading = playOnce(d, saved([["in", { kind: "burst", count: 30, atMs }]], { durationMs: 10_000 }));
    expect(reading).toMatchObject({ signs: [], missed: [], playedMs: 10_000 });
    expect(reading.unsure).toBeUndefined();
  }
});

/** It answers in 50 to 150 ms, and the caller has 140 ms for that after the way there and back: one in ten is late. */
const late = (slots = 100) =>
  diagram(
    [source("in"), worker("api", slots, 100, { jitter: 0.5 })],
    [["in", "api", { travelMs: 10, caller: { deadlineMs: 160 } }]],
    true,
  );

it("doesn't take ordinary variation for too much traffic, nor its absence in a few messages for holding", () => {
  const sim = saved([["in", constant(2, 100_000)]], { seed: 8, durationMs: 100_000 });
  const found = search(late(), sim);
  expect(found).toMatchObject({ holds: undefined, fails: undefined });
  const why = (traffic: number) => found.level(traffic).map((r) => r?.unsure);
  for (const traffic of [1, 10]) expect(why(traffic)[0]).toMatchObject({ why: "anyway", node: "in" });
  // Twenty messages: none may be late.
  const few = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => playOnce(late(), { ...sim, seed, multipliers: { traffic: 0.1 } }));
  for (const { signs, unsure } of few) {
    expect(signs).toEqual([]);
    expect(["anyway", "lucky"]).toContain(unsure?.why);
  }
  const lucky = few.find((r) => r.unsure?.why === "lucky")!;
  expect(lucky.unsure).toEqual({ why: "lucky", node: "in" });
  const plan = planTry(late(), sim, false)!;
  const { lines } = tryWords(
    { status: "done", plan, played: new Map([[plan.start, [lucky, undefined]]]) },
    (id) => id,
    () => false,
    undefined,
  );
  expect(shown({ status: "done", plan, played: new Map([[plan.start, [lucky, undefined]]]) })).toBeDefined();
  expect(lines.join(" ")).toMatch(
    /nothing was lost\. But some attempts fail at .*in.* even when messages are sent one at a time/,
  );
});

it("still sees that it's too much where some answers are late anyway", () => {
  // One slot does ten a second.
  const sim = saved([["in", constant(2, 100_000)]], { seed: 8, durationMs: 100_000, multipliers: { traffic: 10 } });
  expect(playOnce(late(1), sim)).toMatchObject({
    signs: expect.arrayContaining([expect.objectContaining({ node: "in" })]),
  });
  expect(playOnce(late(1), sim).unsure).toBeUndefined();
});

it.each([
  [0, 400, 0, 0.0164],
  [20, 400, 0.0284, 0.0864],
  [400, 400, 0.983, 1],
  [0, 20, 0, 0.25],
])("knows how much %i of %i can say", (count, total, low, high) => {
  const range = shareRange(count, total);
  expect(range.low).toBeCloseTo(low, 2);
  expect(range.high).toBeCloseTo(high, 2);
});

it("says how much waited just as the traffic ended, and since when to the step", () => {
  // 20/s for 10 s, and 100 more 50 ms before the end; one at a time, 100 ms each.
  const one = diagram([source("in"), worker("api", 1, 100)], [["in", "api", { travelMs: 10 }]], true);
  const sim = saved([["in", constant(20, 10_000)]], {
    seed: 86291,
    durationMs: 10_000,
    timeline: [{ atMs: 9950, action: { do: "inject", node: "in", count: 100 } }],
  });
  for (const traffic of [0.6, 1, 1.5]) {
    const at = { ...sim, multipliers: { traffic } };
    const run = createSimulationRun(one, at);
    const waited: number[] = [0];
    while (!run.state().done) {
      run.step(10);
      waited.push(run.engine.measure({ node: "api", field: "backlog" })!);
    }
    const [sign] = playOnce(one, at).signs;
    expect(sign).toMatchObject({ node: "api", what: "waiting", count: waited[1000] });
    if (traffic === 0.6) expect(sign.count).toBe(79);
    // It never was less again.
    const before = waited[sign.atMs / 10 - 1];
    expect(waited[sign.atMs / 10]).toBeGreaterThan(before);
    expect(Math.min(...waited.slice(sign.atMs / 10, 1001))).toBeGreaterThan(before);
  }
});

it("counts everything that was sent in the busiest second, batches too", () => {
  const sim = saved([["in", constant(2, 10_000)]], {
    durationMs: 10_000,
    timeline: [{ atMs: 5000, action: { do: "inject", node: "in", count: 100, spreadMs: 1000 } }],
  });
  const d = diagram([source("in"), worker("api", 50, 10)], [["in", "api"]], true);
  // By the journeys of the messages themselves.
  const run = createSimulationRun(d, sim);
  run.engine.tracer.setHistory(1000);
  run.restart();
  while (!run.state().done) run.step(10);
  const starts = run.engine.tracer.recent().map((m) => m.startedAt);
  const most = Math.max(...starts.map((from) => starts.filter((at) => at >= from && at < from + 1000).length));
  expect(most).toBeGreaterThan(100);
  const reading = playOnce(d, sim);
  expect(reading.busiest).toBe(most);
  expect(playOnce(d, { ...sim, timeline: [] }).busiest).toBe(2);
  const found = search(d, sim);
  expect(aboutWords({ status: "done", ...found }, "S").join(" ")).toContain(
    `${most} messages were sent in the busiest second`,
  );
});

it("rounds no number to what it isn't", () => {
  const sim = saved([["in", constant(2, 10_000)]], { durationMs: 10_000 });
  const plan = planTry(late(), sim, false)!;
  const says = (sign: Partial<Sign>, reading: Partial<Reading> = {}) => {
    const signs: Sign[] = [{ node: "in", what: "lost", atMs: 5000, count: 5, share: 0.5, ...sign }];
    const one: Reading = { signs, missed: [], scale: 1, playedMs: 10_000, ...reading };
    const view = { status: "done" as const, plan, played: new Map([[plan.start, [one, one]]]) };
    const { lines } = tryWords(
      view,
      (id) => id,
      () => false,
      undefined,
    );
    return [...lines, ...aboutWords(view, "S")].join(" ").replace(/[\u2066-\u2069]/g, "");
  };
  expect(says({ share: 0.012 })).toContain("1.2% of its work");
  expect(says({ share: 0.9999 })).toContain("99.9% of its work");
  expect(says({ share: 1 })).toContain("100% of its work");
  expect(says({ atMs: 40 })).toContain("0.04 s into the run");
  expect(says({ atMs: 10_010, afterMs: 10 })).toContain("0.01 s after the traffic ended");
  expect(says({}, { scale: 2.2 })).toContain("up to 3 messages");
});

it("says that some are lost anyway only when they are, and looks lower when it's just not clear", () => {
  // Ten at a time in 100 ms, and room for ten more: 100/s and no more.
  const d = (more: Props = {}) =>
    diagram(
      [source("in"), worker("api", 10, 100, { queue: { limit: 10 }, ...more })],
      [["in", "api", { travelMs: 10 }]],
      true,
    );
  const sim = saved([["in", constant(103, 10_000)]], { seed: 86291, durationMs: 10_000 });
  const found = search(d(), sim);
  expect(found).toMatchObject({ holds: 0.75, fails: 1 });
  expect(found.level(1)[0]!.signs[0]).toMatchObject({ node: "api", what: "refused" });
  for (const traffic of [1.01, 1.02, 1.03, 1.05]) {
    const { unsure } = playOnce(d(), { ...sim, multipliers: { traffic: traffic / 1.03 } });
    expect(unsure?.why).not.toBe("anyway");
  }
  // And when it fails one in twenty as well, that is said of it.
  const failing = playOnce(d({ failureRate: 0.05 }), { ...sim, multipliers: { traffic: 0.5 } });
  expect(failing.unsure).toMatchObject({ why: "anyway", node: "in" });
});

it("doesn't take a cache that is empty by the next request for too much traffic", () => {
  // It remembers for a second. Without it an answer takes over 200 ms, and the deadline is 100.
  const d = cacheAsideFixture();
  d.edges[0].props = { ...d.edges[0].props, caller: { deadlineMs: 100 } };
  const sim = saved([["source", constant(0.5, 60_000)]], { seed: 71039, durationMs: 60_000 });
  const found = search(d, sim);
  expect(found.fails).toBeUndefined();
  expect(found.holds).toBeUndefined();
  for (const traffic of [1, 10])
    expect(found.level(traffic)[0]).toMatchObject({ signs: [], unsure: { why: "anyway" } });
});

it("says since when it piled up, also when that was long before the half that is judged", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api", { travelMs: 10 }]], true);
  const [sign] = playOnce(d, saved([["in", constant(125, 30_000)]], { durationMs: 30_000 })).signs;
  expect(sign).toMatchObject({ node: "api", what: "waiting" });
  expect(sign.atMs).toBeLessThan(1000);
  // It keeps up for 20 s here.
  const later = saved(
    [
      ["in", constant(90, 20_000)],
      ["in", constant(125, 10_000, 20_000)],
    ],
    { durationMs: 30_000 },
  );
  const [late] = playOnce(d, later).signs;
  if (late) expect(late.atMs).toBeGreaterThan(19_000);
});

it("says that nothing is sent when all of it is due after the end", () => {
  const d = diagram([source("in"), worker("api", 10, 100)], [["in", "api"]], true);
  const end = { durationMs: 10_000 };
  const nothing: [string, Simulation][] = [
    ["a batch", saved([["in", { kind: "burst", count: 10, atMs: 11_000 }]], end)],
    ["a batch from the timeline", { ...saved([]), ...inject("in", 10, 11_000), ...end }],
    ["a batch for nobody", { ...saved([]), ...inject("gone", 10), ...end }],
    ["steady traffic", saved([["in", constant(10, 5000, 11_000)]], end)],
    ["no traffic a second", saved([["in", constant(0, 10_000)]], end)],
    ["no source", saved([], end)],
  ];
  for (const [what, sim] of nothing) {
    const found = search(d, sim);
    expect([found.end, found.order], what).toEqual(["traffic", []]);
  }
  // One that sends and one that doesn't.
  const both = saved(
    [
      ["in", constant(5, 10_000)],
      ["in", constant(0, 10_000)],
      ["in", { kind: "burst", count: 10, atMs: 11_000 }],
    ],
    end,
  );
  expect(search(d, both)).toMatchObject({ end: "complete", holds: 10 });
  // Half a message: none at the lowest settings, and one from 2x on.
  const little = search(d, saved([["in", constant(0.05, 10_000)]], end));
  expect(little.end).toBe("complete");
  expect(little.level(1)[0]!.unsure).toEqual({ why: "none" });
  expect(little.level(10)[0]!.unsure).toBeUndefined();
});

it("says that some are lost one at a time too, and not whose fault that is", () => {
  // Fast fails one in twenty. Slow takes 500 ms, and is waited for or answered for.
  const slow = ["api", "slow", { caller: { deadlineMs: 2000, fallback: { latencyMs: 5 } } }] as [string, string, Props];
  const fast = ["api", "fast"] as [string, string];
  const sim = saved([["in", constant(20, 10_000)]], { seed: 86291, durationMs: 10_000 });
  for (const calls of [
    [slow, fast],
    [fast, slow],
  ]) {
    const d = diagram(
      [source("in"), worker("api", 50, 10), worker("fast", 100, 20, { failureRate: 0.05 }), worker("slow", 100, 500)],
      [["in", "api"], ...calls],
      true,
    );
    const { unsure } = playOnce(from(d, "p4-w4"), sim);
    expect(unsure).toEqual({ why: "anyway", node: "in", of: { count: expect.any(Number), total: 200 } });
    const lines = says(from(d, "p4-w4"), saved([["in", constant(2, 10_000)]], { seed: 86291, durationMs: 10_000 }));
    expect(lines).toMatch(/in lost \d+ of [\d,]+ messages\. Some are lost even when they're sent one at a time/);
    expect(lines).not.toMatch(/api|fast|slow/);
  }
});

it("counts no more lost than there were, where several groups read the same messages", () => {
  const topic = (...rates: number[]) =>
    from(
      diagram(
        [
          source("in"),
          node("bus", "azure.service-bus.topic"),
          ...rates.map((failureRate, i) => worker(`r${i}`, 9, 10, { failureRate })),
        ],
        [["in", "bus"], ...rates.map((_, i): [string, string, Props] => ["bus", `r${i}`, { group: `g${i}` }])],
      ),
      "p4-w4",
    );
  const sim = saved([["in", constant(20, 10_000)]], { durationMs: 10_000 });
  // One group: each message is lost once.
  expect(playOnce(topic(1), sim).unsure).toEqual({ why: "anyway", node: "bus", of: { count: 200, total: 200 } });
  // Two that fail everything lose each message twice.
  expect(playOnce(topic(1, 1), sim).unsure).toEqual({ why: "anyway", node: "bus", deliveries: 400 });
  expect(says(topic(1, 1), sim)).toContain(
    "bus gave up on 1,600 deliveries to its readers. It gives some up even when messages are sent one at a time",
  );

  // Both take too long to keep up with a limit that turns most away: 400 deliveries of 200 messages, and no share.
  const limited = topic(0, 0);
  for (const n of limited.nodes)
    if (n.id.startsWith("r"))
      Object.assign(n, { stencil: "generic.external-api", props: { latencyMs: 50, api: perMinute(10) } });
  const [sign] = playOnce(limited, sim).signs.filter((s) => s.what === "dead");
  expect(sign).toMatchObject({ node: "bus" });
  expect(sign.count).toBeGreaterThan(200);
  expect(sign.share).toBeUndefined();
});

it("takes only what a limit turned away for proof, not what a breaker then cancelled", () => {
  const breaker = { failurePercent: 5, windowMs: 1000, minimumCalls: 2, openMs: 500, halfOpenCalls: 1 };
  const d = diagram(
    [source("in"), worker("api", 10, 100, { queue: { limit: 5 } })],
    [["in", "api", { caller: { deadlineMs: 5000, breaker } }]],
    true,
  );
  // 20/s, and once so many more in the middle of it.
  const sim = (count: number) => ({
    ...saved([["in", constant(20, 30_000)]], { durationMs: 30_000 }),
    ...inject("in", count, 10_000),
  });
  // Two of 614 are turned away, and the breaker cancels twelve: over 1%, but that isn't a full queue's doing.
  const few = playOnce(from(d, "p4-w4"), sim(14));
  expect(few).toMatchObject({ signs: [], unsure: { why: "lost", node: "in", of: { count: 14, total: 614 } } });
  // Eight turned away are proof, whatever the breaker does.
  const many = playOnce(from(d, "p4-w4"), sim(20));
  expect(many.signs).toMatchObject([
    { node: "api", what: "refused", count: 8 },
    { node: "in", what: "lost", count: 20 },
  ]);
  expect(many.unsure).toBeUndefined();
});

it("doesn't say that it isn't holding when all it saw is an attempt that failed and was tried again", () => {
  // Three at once for an API that takes two: one is turned away, and 200 ms later it isn't.
  const caller = {
    deadlineMs: 5000,
    retry: { maxAttempts: 5, backoffMs: 200, strategy: "fixed", retryOn: ["throttled"] },
  };
  const d = diagram(
    [
      source("in"),
      source("push"),
      worker("api", 50, 10),
      node("ext", "generic.external-api", { latencyMs: 50, api: { maxInFlight: 2 } }),
    ],
    [
      ["in", "api", { travelMs: 10 }],
      ["api", "ext", { travelMs: 10, caller }],
    ],
    true,
  );
  d.edges.push({ id: "push-ext", from: "push", to: "ext", kind: "async", props: { travelMs: 10 } });
  const sim = saved(
    [
      ["in", { kind: "burst", count: 3 }],
      ["push", { kind: "burst", count: 4, atMs: 5000, spreadMs: 3000 }],
    ],
    { seed: 86291, durationMs: 10_000 },
  );
  const at = from(d, "p4-w4");
  const run = createSimulationRun(at, sim);
  while (!run.state().done) run.step(1000);
  expect(run.engine.snapshot().nodes.ext).toMatchObject({ processed: 7, rejected: 1 });
  const reading = playOnce(at, sim);
  expect(reading).toMatchObject({ signs: [], unsure: { why: "lost", node: "ext" } });
  const plan = planTry(at, sim, false)!;
  const { headline, lines } = tryWords(
    { status: "done", plan, played: new Map([[plan.start, [reading, undefined]]]) },
    (id) => id,
    () => false,
    undefined,
  );
  expect(headline).toBe("Couldn't tell at what traffic it holds");
  expect(lines.join(" ").replace(/[\u2066-\u2069]/g, "")).toBe(
    "At 1×, some attempts failed at ext. Whether messages were lost in the end can't be told from that.",
  );
});

describe("with work that takes longer than one message is waited for", () => {
  const slow = (deadlineMs: number, api: Props = { maxInFlight: 1 }) => {
    const d = diagram(
      [source("in"), source("push"), node("ext", "generic.external-api", { latencyMs: 45_000, api })],
      [],
    );
    d.edges = [
      { id: "in-ext", from: "in", to: "ext", kind: "sync", props: { travelMs: 10, caller: { deadlineMs } } },
      { id: "push-ext", from: "push", to: "ext", kind: "async", props: { travelMs: 10 } },
    ];
    return from(d, "p4-w4");
  };
  const sim = (traffic: number) => ({
    ...saved(
      [
        ["in", { kind: "burst", count: 1 }],
        ["push", { kind: "burst", count: 1, atMs: 60_000 }],
      ],
      { seed: 86291, durationMs: 120_000 },
    ),
    multipliers: { traffic },
  });

  it("doesn't send the next one into it and call that one at a time", () => {
    const { unsure } = playOnce(slow(60_000), sim(5));
    expect(unsure).toMatchObject({ why: "lost", node: "ext" });
    expect(says(slow(60_000), sim(5))).not.toMatch(/one at a time/);
  });

  it("still counts one that is lost before the work ends", () => {
    expect(playOnce(slow(300, {}), sim(1)).unsure).toMatchObject({ why: "anyway", node: "in" });
  });
});
