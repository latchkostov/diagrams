import { expect, it } from "vitest";
import { validateDiagram } from "../../interop/native";
import type { DiagramFile, DiagramNode, Expectation, Simulation, TrafficShape } from "../../model/types";
import { LiveController } from "../controller";
import { draftProblem } from "../draftProblem";
import { emptyInputs, freePlaySimulation } from "../playbackInputs";
import { answerOf, verdictOf, type Level, type Reading, type TryPlan } from "./plan";
import { planTry, playLevel, simulationAt } from "./play";
import { searchTraffic, type TryOptions } from "./search";
import { shown, tryWords } from "./words";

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
  const sim = (e: Expectation) => saved([["in", constant(10, 10_000)]], { durationMs: 0, expectations: [e] });
  expect(playOnce(small, sim(expects("processed", "<", 0)))).toMatchObject({
    missed: [{ atMs: 0 }],
    unsure: { why: "none" },
  });
  // Nothing was sent: that says nothing about traffic, met or not.
  expect(playOnce(small, sim(expects("processed", "<", 1))).unsure).toEqual({ why: "none" });
  expect(search(small, sim(expects("rejected", "==", 0))).holds).toBeUndefined();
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
  expect(a).toMatchObject([{ node: "ext", what: "refused" }]);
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
    ["a", "waiting"],
  ]);
  expect(signs[1].atMs).toBeGreaterThan(5500);
  expect(signs[1].atMs).toBeLessThan(7500);
});

it("doesn't take what waits for growing when it stopped growing, nor for done when nobody works it off", () => {
  const d = diagram([source("in"), worker("api", 1, 100)], [["in", "api"]]);
  // 90 too many after 9 s, and then exactly as many as it can do.
  const flat: [string, TrafficShape][] = [
    ["in", constant(20, 9000)],
    ["in", constant(10, 3000, 9000)],
  ];
  expect(playOnce(d, saved(flat, { durationMs: 12_000 }))).toMatchObject({
    signs: [],
    unsure: { why: "rising", node: "api" },
  });
  // At half of what it can do, it is being worked off.
  flat[1][1] = constant(5, 3000, 9000);
  const reading = playOnce(d, saved(flat, { durationMs: 12_000 }));
  expect(reading.signs).toEqual([]);
  expect(reading.unsure).toBeUndefined();
});

it("can't tell when what waits only began to grow near the end", () => {
  const d = diagram([source("in"), worker("api", 1, 100)], [["in", "api"]]);
  const late: [string, TrafficShape][] = [
    ["in", constant(5, 10_000)],
    ["in", constant(40, 2000, 10_000)],
  ];
  const reading = playOnce(d, saved(late, { durationMs: 12_000 }));
  expect(reading).toMatchObject({ signs: [], unsure: { why: "rising", node: "api" } });
  // Played on until it's worked off, it was a peak.
  const on = playOnce(d, saved(late, { durationMs: 30_000 }));
  expect(on.signs).toEqual([]);
  expect(on.unsure).toBeUndefined();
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
  expect(found.level(1)[0]).toMatchObject({ unsure: { why: "outage" }, playedMs: 0 });
  expect(found.simulations.size, "nothing was played, so there's nothing to open").toBe(0);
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
  expect(inject(301)).toMatchObject([{ node: "api", what: "refused", count: 4 }]);
  expect(inject(301)[0].share).toBeCloseTo(4 / 301, 6);
});

const one = diagram([source("in"), worker("api", 1, 100)], [["in", "api"]], true);

it("can't tell when what waits jumps at the end, and doesn't call it growing once it's flat", () => {
  const jump: [string, TrafficShape][] = [
    ["in", constant(10, 11_500)],
    ["in", constant(200, 500, 11_500)],
  ];
  expect(playOnce(one, saved(jump, { durationMs: 12_000 }))).toMatchObject({
    signs: [],
    unsure: { why: "rising", node: "api" },
  });
  const flat: [string, TrafficShape][] = [
    ["in", constant(20, 11_000)],
    ["in", constant(10, 1000, 11_000)],
  ];
  expect(playOnce(one, saved(flat, { durationMs: 12_000 }))).toMatchObject({
    signs: [],
    unsure: { why: "rising", node: "api" },
  });
});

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
  expect(notes.join(" ")).toContain("Not every lower setting that was played held");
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
  expect(reading).toMatchObject({ signs: [], unsure: { why: "rising", node: "api" } });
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
