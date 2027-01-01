import { expect, it } from "vitest";
import { validateDiagram } from "../../interop/native";
import type { DiagramFile, Simulation } from "../../model/types";
import { propertyRuns } from "../../test/fastCheck";
import { judge, miscountedOf, miswordedOf, wrongOf } from "../../test/judgedTraffic";
import { plainly, type Claim } from "../../test/plainTraffic";
import { random } from "../../test/randomSystems";
import { randomTraffic, TAILED, TWISTED } from "../../test/randomTraffic";
import { answerOf, levelsFor, nextRun, verdictOf, type Level, type Reading, type TryPlan } from "./plan";
import { aboutWords, tryWords } from "./words";

// The judge of Try it in the simulation against a plain one (src/test/judgedTraffic.ts): every diagram that once got a
// wrong answer, and a few others. Many more are in judge.property.heavy.test.ts.

/** Each got a wrong answer once, from either judge; 20665 in its second run. */
const FOUND = [
  37, 121, 127, 161, 208, 256, 273, 337, 341, 448, 471, 656, 878, 882, 918, 1854, 2358, 2490, 3303, 3353, 20665,
];
/** Wrong as well, in diagrams with what got past both judges: see randomTraffic's twist(). */
const FOUND_TWISTED = [50001, 50048, 50071, 50095, 50104, 50106, 50109, 50154, 50157, 50161, 50244, 50277, 50715];
/** And in diagrams with a call that some answers are too late for: see its tail(). */
const FOUND_TAILED = [60050, 60057, 60087];
/** The same with six times the traffic. */
const FOUND_BUSY = [54, 10225];
/** And these with eight times the traffic, and several messages a dot. */
const FOUND_COARSE = [24, 52, 83, 108, 111];
/** A few seconds here, and several times that with coverage. */
const SLOW = { timeout: 60_000 };

it("never says the opposite of a plain count", SLOW, () => {
  const all = [
    ...[...FOUND, 1001, 1003].flatMap((seed) => judge(seed, 1, 1)),
    ...judge(20665, 1, 1, 1),
    ...FOUND_BUSY.flatMap((seed) => judge(seed, 6, 1)),
  ];
  expect(wrongOf(all)).toEqual([]);
});

it("nor where things fail by themselves, are planned for later, or are forgotten by an old revision", SLOW, () => {
  expect(wrongOf([...FOUND_TWISTED, TWISTED + 1001].flatMap((seed) => judge(seed, 1, 1)))).toEqual([]);
});

it("nor where some answers are late by chance", SLOW, () => {
  expect(wrongOf([...FOUND_TAILED, TAILED + 1001].flatMap((seed) => judge(seed, 1, 1)))).toEqual([]);
});

it("nor where a dot is several messages", SLOW, () => {
  expect(wrongOf(FOUND_COARSE.flatMap((seed) => [...judge(seed, 8, 6), ...judge(seed, 8, 2, 1)]))).toEqual([]);
});

it("never counts more lost than there was, nor another total than was sent", SLOW, () => {
  // All of these did, where a component gets its messages in several ways.
  const all = [10, 39, 40, 50001, 50048, 50071].flatMap((seed) => judge(seed, 1, 1));
  expect(miscountedOf(all)).toEqual([]);
  expect(all.filter((j) => j.reading.unsure).length).toBeGreaterThan(3);
  // And where it isn't certain, it says that, and never that it isn't holding.
  expect(miswordedOf(all)).toEqual([]);
});

it("has a plain judge that contradicts the wrong answers of two reviews", () => {
  const at = (id: string, stencil: string, props = {}) => ({ id, stencil, label: id, x: 0, y: 0, props });
  const api = (props: object) => at("api", "generic.external-api", { latencyMs: 50, api: props });
  const few = (burst: number) => ({
    quotas: [{ id: "q", unit: "requests", algorithm: "token-bucket", amount: 1, windowMs: 60_000, burst }],
  });
  const way = (from: string, to: string, kind: "sync" | "async", props = {}) => ({
    id: `${from}-${to}`,
    from,
    to,
    kind,
    props,
  });
  // It answers in 50 to 150 ms, and one in ten is too late.
  const varies = at("api", "service.go", { replicas: 1, jitter: 0.5, concurrency: 100, latencyMs: 100 });
  const close = way("in", "api", "sync", { travelMs: 10, caller: { deadlineMs: 160 } });
  const slowly = (ratePerSec: number) => ({
    durationMs: 100_000,
    traffic: [{ id: "t", node: "in", shape: { kind: "constant", ratePerSec, durationMs: 100_000 } }],
  });
  const late = way("in", "api", "sync", { caller: { deadlineMs: 300 } });
  const burst = (node: string, count: number, spreadMs = 0) => ({
    id: "t",
    node,
    shape: { kind: "burst", count, spreadMs },
  });
  const rate = { id: "t", node: "in", shape: { kind: "constant", ratePerSec: 2, durationMs: 10_000 } };
  const planned = { atMs: 10_000, action: { do: "inject", node: "in", count: 10, spreadMs: 10_000 } };
  const cases: [string, Claim, string, object[], object[], object][] = [
    ["planned for the end", "holds", "p4-w4", [api(few(1))], [way("in", "api", "sync")], { timeline: [planned] }],
    [
      "forgotten by Service Bus",
      "holds",
      "p4",
      [at("bus", "azure.service-bus.queue"), api(few(1))],
      [way("in", "bus", "async"), way("bus", "api", "async")],
      { traffic: [burst("in", 20)] },
    ],
    [
      "called and put straight in",
      "holds",
      "p4-w4",
      [api({ errorRate: 1 })],
      [way("in", "api", "sync")],
      { traffic: [burst("api", 20)] },
    ],
    ["always failing", "fails", "p4-w4", [api({ errorRate: 1 })], [way("in", "api", "sync")], { traffic: [rate] }],
    [
      "always too late",
      "fails",
      "p4-w4",
      [at("api", "service.go", { replicas: 1, jitter: 0, concurrency: 50, latencyMs: 500 })],
      [late],
      { traffic: [rate] },
    ],
    ["sometimes too late", "fails", "p4-w4", [varies], [close], slowly(2)],
    ["sometimes too late, but not one of a few", "holds", "p4-w4", [varies], [close], slowly(0.1)],
  ];
  for (const [name, said, revision, nodes, edges, more] of cases) {
    const diagram = {
      format: "diagrams/v2",
      title: name,
      planning: { revision },
      nodes: [at("in", "client.browser"), ...nodes],
      edges,
    } as unknown as DiagramFile;
    const sim = { id: "s", title: "S", scale: 1, seed: 7, durationMs: 10_000, traffic: [], ...more } as Simulation;
    expect(plainly(diagram, sim, said)?.wrong[said], name).toBeTruthy();
  }
});

it("plays random diagrams that the app would open", () => {
  for (const from of [1, TWISTED, TAILED])
    for (let seed = from; seed < from + 100; seed++)
      expect(validateDiagram(randomTraffic(seed).diagram).ok, `${seed}`).toBe(true);
});

it("says nothing in words that its runs don't say", () => {
  const good: Reading = { signs: [], missed: [], scale: 1, playedMs: 60_000 };
  const kinds: Reading[] = [
    good,
    { ...good, missed: [{ label: "Enough", atMs: 1, more: true }] },
    { ...good, missed: [{ label: "Quick", atMs: 1 }] },
    { ...good, unsure: { why: "rising" } },
    { ...good, unsure: { why: "few", node: "api" } },
  ];
  const plan: TryPlan = {
    base: { id: "s", title: "S", traffic: [] },
    own: false,
    ...levelsFor(1),
    judged: [0],
    exact: [],
    fromMs: 0,
  };
  const seen = { all: 0, none: 0, some: 0 };
  for (let seed = 1; seed <= propertyRuns(2000); seed++) {
    const next = random(seed);
    // What the search would play, of a system that mostly holds or mostly doesn't, each level by its own luck.
    const mostly = next() < 0.7 ? kinds[0] : kinds[2];
    const clear = next() ** 0.3;
    const played = new Map<number, Level>();
    for (let to; (to = nextRun(plan, played));) {
      const found = next() < clear ? mostly : kinds[Math.floor(next() * kinds.length)];
      const runs = played.get(to.level) ?? [undefined, undefined];
      played.set(
        to.level,
        runs.map((r, i) => (i === to.run ? found : r)),
      );
    }
    const view = { status: "done" as const, plan, played };
    const { headline } = tryWords(
      view,
      (id) => id,
      () => false,
      undefined,
    );
    const levels = [...played];
    const says = levels.map(([, runs]) => runs.flatMap((r) => (r ? [verdictOf(plan, r)] : [])));
    const { holds, fails } = answerOf(plan, played);
    const [all, none] = [headline.includes("holds at all"), headline.includes("at any traffic")];
    seen[all ? "all" : none ? "none" : "some"]++;
    if (all) expect(new Set(says.flat()), `${seed}`).toEqual(new Set(["holds"]));
    if (none) expect(new Set(says.flat()), `${seed}`).toEqual(new Set(["fails"]));
    if (aboutWords(view, "S").join(" ").includes("other luck"))
      for (const i of [holds, fails]) if (i !== undefined) expect(played.get(i)![1], `${seed}`).toBeDefined();
  }
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(100);
});
