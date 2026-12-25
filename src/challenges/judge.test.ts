import { describe, expect, it } from "vitest";
import type { Evidence } from "../checks/evidence";
import { answered } from "./answers.fixture";
import { challenges } from "./catalog";
import { request } from "./catalog/parts";
import { verdict } from "./judge";
import { challengeRun, challengeStart } from "./rules";

const [sale] = challenges;
/** How many different orders were packed in each run; more may have arrived. Null: it didn't finish. */
const evidence = (runs: (number | null)[]) =>
  ({
    expectationSummaries: runs.map((packed, i) => ({
      id: `seed-${i + 1}`,
      complete: packed !== null,
      ...(packed === null ? {} : { values: [{ status: "pass", value: 2_000 }], tallies: [packed], standIns: {} }),
    })),
  }) as unknown as Evidence;
const ok = 700;

it("holds a goal only when it held in every run, and says what happened in the one it didn't", () => {
  const start = challengeStart(sale);
  expect(verdict(sale, start, evidence([ok, ok, ok]))).toMatchObject({ solved: true, replicas: 3 });
  const failed = verdict(sale, start, evidence([ok, 640, ok]));
  if (failed.kind !== "played") throw new Error(failed.kind);
  expect(failed.solved).toBe(false);
  expect(failed.goals[0]).toMatchObject({ id: "packed", held: false, seed: 2 });
  expect(failed.goals[0].why!()).toContain("640 orders");
});

it("never calls a run that didn't finish a failure", () => {
  expect(verdict(sale, challengeStart(sale), evidence([ok, null, ok]))).toEqual({ kind: "unfinished" });
  expect(verdict(sale, challengeStart(sale), { ...evidence([]) })).toEqual({ kind: "unfinished" });
});

it("fails the budget by itself", () => {
  const big = challengeStart(sale);
  big.nodes.find((n) => n.id === "packers")!.props!.replicas = 30;
  const result = verdict(sale, big, evidence([ok, ok, ok]));
  expect(result).toMatchObject({ solved: false, goals: [{ held: true }, { id: "replicas", held: false }] });
});

describe("a check with copies", () => {
  const news = challenges.find((c) => c.id === "everyone-asks-again")!;
  const withCopy = answered(challengeStart(news), ({ add }) =>
    add(
      { id: "second", stencil: "generic.service", label: "Second" },
      request("cache", "second"),
      request("second", "articles"),
    ),
  );
  const judged = (values: number[], counts: { standIns?: object; arrived?: object } = {}, diagram = withCopy) =>
    verdict(
      news,
      diagram,
      {
        expectationSummaries: [1, 2, 3].map((seed) => ({
          id: `seed-${seed}`,
          complete: true,
          values: values.map((value, i) => ({ status: value < (i < 2 ? 10 : 1) ? "pass" : "fail", value })),
          tallies: [],
          standIns: {},
          arrived: {},
          ...counts,
        })),
      } as unknown as Evidence,
      [1, 2, 3],
    );
  it("reads each check's own measurements, and says the worst of the copies", () => {
    expect(judged([5, 5, 0, 0])).toMatchObject({ solved: true });
    const failed = judged([5, 24, 0, 0]);
    if (failed.kind !== "played") throw new Error(failed.kind);
    expect(failed.goals.map((g) => g.held)).toEqual([false, true, true, true]);
    expect(failed.goals[0].why!()).toContain("24 requests");
  });
  it("adds up what every copy was asked", () => {
    const into = Object.fromEntries(withCopy.edges.filter((e) => e.to === "api").map((e) => [e.id, 16]));
    const second = withCopy.edges.find((e) => e.to === "second")!.id;
    expect(judged([5, 5, 0, 0], { arrived: { ...into, [second]: 14 } })).toMatchObject({ solved: true });
    const failed = judged([5, 5, 0, 0], { arrived: { ...into, [second]: 15 } });
    if (failed.kind !== "played") throw new Error(failed.kind);
    expect(failed.goals.filter((g) => !g.held).map((g) => [g.id, g.why!()])).toEqual([
      ["asked", expect.stringContaining("31")],
    ]);
  });
  it("counts an answer made up in front of a copy", () => {
    const shop = challenges.find((c) => c.id === "one-slow-service")!;
    const { stencil } = challengeStart(shop).nodes.find((n) => n.id === "products")!;
    const copied = answered(challengeStart(shop), ({ add }) =>
      add({ id: "second", stencil }, request("page", "second")),
    );
    const madeUp = (count: number) => {
      const run = { values: Array(9).fill({ status: "pass", value: 100 }), tallies: Array(9).fill(1_000) };
      const result = verdict(
        shop,
        copied,
        {
          expectationSummaries: [1, 2, 3].map((seed) => ({
            ...run,
            id: `seed-${seed}`,
            complete: true,
            standIns: { "page-second": count },
          })),
        } as unknown as Evidence,
        [1, 2, 3],
      );
      if (result.kind !== "played") throw new Error(result.kind);
      return result.goals.filter((g) => !g.held).length;
    };
    expect([madeUp(0), madeUp(5_000)]).toEqual([0, 1]);
  });
  it("breaks the copy with the part, and empties every cache", () => {
    const outage = challenges.find((c) => c.id === "mail-is-down")!;
    const two = answered(challengeStart(outage), ({ add }) => add({ id: "second", stencil: "service.node" }));
    const hit = (run: ReturnType<typeof challengeRun>) =>
      run.timeline!.map(({ atMs, action }) => [
        atMs,
        action.do === "fault" && "node" in action.fault && action.fault.node,
      ]);
    expect(hit(challengeRun(outage, 1, two))).toEqual([
      [8_000, "mail"],
      [8_000, "second"],
      [16_000, "mail"],
      [16_000, "second"],
    ]);
    const caches = answered(challengeStart(news), ({ add }) => {
      add({ id: "redis", stencil: "redis.cache", props: { cache: { rules: [], default: { ttlMs: 1_000 } } } });
      add({ id: "empty", stencil: "redis.cache" });
    });
    expect(hit(challengeRun(news, 1, caches))).toEqual([
      [10_000, "cache"],
      [10_000, "redis"],
    ]);
  });
});

describe("when nothing arrives", () => {
  /** What a run measures when every request hangs from the start: nothing at all, except a crowd that waits. */
  const nothing = (challenge: (typeof challenges)[number]) => {
    const start = challengeStart(challenge);
    const { expectations = [] } = challengeRun(challenge, 1, start);
    return verdict(challenge, start, {
      expectationSummaries: [1, 2, 3].map((seed) => ({
        id: `seed-${seed}`,
        complete: true,
        values: expectations.map(({ op }) => ({ status: op.startsWith("<") ? "pass" : "fail", value: 0 })),
        tallies: Array(5).fill(0),
        standIns: {},
        arrived: {},
      })),
    } as unknown as Evidence);
  };
  it.each(challenges.map((c) => [c.id, c] as const))("%s isn't solved", (_, challenge) => {
    expect(nothing(challenge)).toMatchObject({ kind: "played", solved: false });
  });
  it("says so, and never that it was fast", () => {
    const said = (id: string) => {
      const result = nothing(challenges.find((c) => c.id === id)!);
      if (result.kind !== "played") throw new Error(result.kind);
      return result.goals.flatMap((g) => (g.why ? [g.why()] : []));
    };
    const untimed = "Nobody got an answer, so there was nothing to time.";
    expect(said("one-slow-service")).toEqual(["No visitor got a page.", untimed]);
    expect(said("everyone-asks-again")).toEqual(["No reader got a page by the end."]);
    expect(said("mail-is-down")).toEqual(["No shopper got an answer.", untimed, "0 mails arrived, of 250."]);
    expect(said("outage-that-stays")).toContain(untimed);
  });
  it("counts who was served", () => {
    const { checks } = challenges.find((c) => c.id === "one-slow-service")!.goals[0];
    expect(checks.map((check) => check.why(40))).toContain("Only 40 visitors of 1,000 got a page.");
  });
});
