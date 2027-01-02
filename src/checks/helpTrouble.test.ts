import { describe, expect, it } from "vitest";
import "../sim/cache/cacheRuntime";
import type { DiagramFile, Simulation } from "../model/types";
import { STEP } from "../sim/timing";
import { edge, fast, node } from "../test/outages";
import { randomShop, renamed } from "../test/randomShop";
import { arrivalsOf } from "./arrivals";
import { buildContext } from "./context";
import { helpChanges } from "./helpChanges";
import {
  ENOUGH,
  HELP_KINDS,
  helpDifference,
  pairsOf,
  HELP_RUNS,
  type HelpBefore,
  type HelpKind,
  type HelpPair,
  type HelpTried,
  type HelpTrouble,
} from "./helpPlan";
import { playHelp, type HelpEnd, type HelpOptions } from "./helpPlay";
import { watch } from "./outageDamage";
import { outageSimulation, type Down, type OutageMeasure } from "./outagePlan";
import { baseline, playNormal, playOutage } from "./outageSweep";
import { runSeed } from "./runSeed";

// What would help? for a slow component and a cut connection (docs/research/what-would-help.md).

function play(d: DiagramFile, trouble: HelpTrouble, of: string, opts: Partial<HelpOptions> = {}) {
  const tried = { trouble, callers: new Map(), watchedMs: 0, before: [], after: {} } as unknown as HelpTried & {
    before: HelpBefore[];
    after: Partial<Record<HelpKind, OutageMeasure[]>>;
  };
  const steps = playHelp(d, { node: of, trouble, wallMs: Infinity, ...opts });
  let end: HelpEnd;
  for (;;) {
    const next = steps.next();
    if (next.done) {
      end = next.value;
      break;
    }
    const step = next.value;
    if (step.kind === "choice") tried.choice = step.choice;
    if (step.kind === "before") tried.before[step.run] = step.outcome;
    if (step.kind === "after") (tried.after[step.change] ??= [])[step.run] = step.outcome!;
  }
  return { tried, end, did: (kind: HelpKind) => helpDifference(pairsOf(tried, kind)!) };
}
const only = (...kinds: HelpKind[]) => ({ done: HELP_KINDS.filter((kind) => !kinds.includes(kind)) });
const finish = <T>(steps: Generator<unknown, T, void>): T => {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
};

/** Two kinds of visitors share the shop's threads. Only one of them needs the stock service. */
const shop = (caller?: Record<string, unknown>, stock: Record<string, unknown> = {}): DiagramFile =>
  ({
    format: "diagrams/v2",
    title: "Shop",
    planning: { revision: "p4-w4" },
    nodes: [
      node("buyers", "client.browser", { ratePerSec: 20 }),
      node("shop", "service.node", { latencyMs: 10, concurrency: 100, jitter: 0.2 }),
      node("stock", "service.node", { latencyMs: 400, concurrency: 20, jitter: 0.2, ...stock }),
    ],
    edges: [edge("buyers", "shop"), edge("shop", "stock", "sync", caller ? { caller } : undefined)],
  }) as unknown as DiagramFile;

describe("a slow component", () => {
  it("is slow for as long as an outage lasts, at the same moment, and then isn't", () => {
    const plan = { simulation: { id: "s", title: "", traffic: [] }, startMs: 5000 };
    expect(outageSimulation(plan, { node: "stock", slow: true }).timeline).toEqual([
      { atMs: 5000, action: { do: "fault", fault: { kind: "slow", node: "stock", factor: 5 } } },
      { atMs: 15_000, action: { do: "fault", fault: { kind: "slow", node: "stock", factor: 1 } } },
    ]);
  });

  it("gets back to normal sooner with one more replica, and nothing else is said of it", { timeout: 60_000 }, () => {
    const { tried, did, end } = play(shop(), "slow", "stock", only("replicas"));
    expect(end).toBe("complete");
    expect(tried.after.replicas).toHaveLength(8);
    expect(did("replicas")).toMatchObject({ recovery: -1, met: [], broken: [], standIns: 0 });
  });

  it("giving up sooner is worse where the answer was only late", { timeout: 60_000 }, () => {
    // Each answer takes 1.5 s instead of 300 ms, and the timeout is 2 s: all of them come.
    const d = shop(undefined, { concurrency: 200, latencyMs: 300, jitter: 0 });
    const late = play(d, "slow", "stock", only("timeout"));
    expect(late.tried.before[0].share).toBe(0);
    expect(late.did("timeout").share).toBe(0);
    // Now 2.25 s, and the timeout is still 2 s.
    d.nodes[2].props!.latencyMs = 450;
    const cut = play(d, "slow", "stock", only("timeout"));
    expect(cut.did("timeout").share).toBe(1);
  });

  it("stops at the first run that rules a difference out", { timeout: 60_000 }, () => {
    const { tried, did } = play(shop(undefined, fast), "slow", "stock");
    for (const { kind } of tried.choice.changes) {
      expect(tried.after[kind], kind).toHaveLength(1);
      expect(did(kind), kind).toMatchObject({ share: 0, recovery: 0 });
    }
    expect(tried.before).toHaveLength(1);
  });

  it("compares nothing when hardly anything gets there", { timeout: 60_000 }, () => {
    const d = shop();
    d.nodes[0].props = { ratePerSec: 1 };
    expect(play(d, "slow", "stock").end).toBe("traffic");
    expect(play(d, "cut", "shop-stock").end).toBe("traffic");
    expect(play(d, "down", "stock", only("fallback")).end).toBe("traffic");
  });
});

describe("a cut connection", () => {
  it("tries the settings of that call alone, and none of what it leads to", () => {
    const d = shop();
    d.nodes.push(node("admin", "service.node", fast));
    d.edges.push(edge("admin", "stock"));
    const { changes, skipped } = helpChanges(
      buildContext(d),
      "stock",
      { id: "s", title: "", traffic: [] },
      "cut",
      "shop-stock",
    );
    expect(changes.map(({ kind }) => kind)).toEqual(["timeout", "retry", "breaker", "fallback"]);
    expect(changes.flatMap(({ edits }) => edits.map(({ id }) => id))).toEqual(Array(4).fill("shop-stock"));
    expect(skipped).toEqual([]);
  });

  it("a fallback answers, and its answers are counted as stand-ins", { timeout: 60_000 }, () => {
    const { did } = play(shop({ deadlineMs: 1000 }), "cut", "shop-stock", only("fallback"));
    expect(did("fallback").share).toBe(-1);
    expect(did("fallback").standIns).toBeGreaterThan(150);
  });
});

const o = (share: number | null, recoveredMs: OutageMeasure["recoveredMs"] = 0, there = 1000): HelpBefore => ({
  share,
  there,
  recoveredMs,
  standIns: {},
  places: { web: (-there * (share ?? 0)) / 100 },
  expectations: [],
});
describe("what counts", () => {
  const eight = (before: (run: number) => number, after: (run: number) => number, there = 1000): HelpPair[] =>
    Array.from({ length: 8 }, (_, run) => ({ before: o(before(run), 0, there), after: o(after(run), 0, there) }));

  it("is only what every run shows, against every other run", () => {
    expect(
      helpDifference(
        eight(
          () => 30,
          () => 20,
        ),
      ).share,
    ).toBe(-1);
    // Each run is better than the same one before, and the worst is no better than the best was.
    expect(
      helpDifference(
        eight(
          (run) => 20 + 5 * run,
          (run) => 15 + 5 * run,
        ),
      ).share,
    ).toBe(0);
    expect(
      helpDifference(
        eight(
          () => 30,
          (run) => (run === 7 ? 29 : 10),
        ),
      ).share,
    ).toBe(0);
  });
  it("is more than a few messages", () => {
    // 4 points of 50 messages are 2 of them.
    expect(
      helpDifference(
        eight(
          () => 20,
          () => 16,
          50,
        ),
      ).share,
    ).toBe(0);
    expect(
      helpDifference(
        eight(
          () => 20,
          () => 13,
          50,
        ),
      ).share,
    ).toBe(-1);
  });
  const at = (places: Record<string, number>, share: number) => ({ ...o(share), places });
  const moving = (before: Record<string, number>, after: Record<string, number>) =>
    helpDifference(Array.from({ length: 8 }, () => ({ before: at(before, 30), after: at(after, 20) })));
  it("is only what one place gets more of, and none less", () => {
    expect(moving({ web: -300 }, { web: -200 })).toMatchObject({ share: -1, mixed: false });
    // The percentage moved, and nobody got more.
    expect(moving({ web: -300 }, { web: -300 })).toMatchObject({ share: 0, mixed: false, doubtful: true });
    expect(moving({ web: -300, app: 0 }, { web: -100, app: -100 })).toMatchObject({ share: 0, mixed: true });
    // Too little to be worse, and enough.
    expect(moving({ web: -300, app: 0 }, { web: -200, app: -19 }).share).toBe(-1);
    expect(moving({ web: -300, app: 0 }, { web: -200, app: -21 }).share).toBe(0);
    // One in seven of all the traffic was there, and every one of them gets through now.
    const some = { ...o(14, 0, 20), places: { web: -20 } };
    expect(helpDifference(Array.from({ length: 8 }, () => ({ before: some, after: at({ web: 0 }, 0) }))).share).toBe(
      -1,
    );
  });
  it("never back to normal is later than any time, and no later than never", () => {
    const back = (before: OutageMeasure["recoveredMs"], after: OutageMeasure["recoveredMs"]) =>
      helpDifference(Array.from({ length: 8 }, () => ({ before: o(5, before, 1000), after: o(5, after) }))).recovery;
    expect(back(null, 9000)).toBe(-1);
    expect(back(9000, null)).toBe(1);
    expect(back(null, null)).toBe(0);
    expect(back(3000, 2100)).toBe(0);
    expect(back("unknown", 0)).toBeNull();
  });
});

/** The messages that were there during the trouble, as the product counts them. */
const there = (met?: Readonly<Uint8Array>) => met?.reduce((sum, how) => sum + Number(how === 1 || how === 3), 0) ?? 0;

/** A few components and calls of a design, each with what its slowdown or cut did in every run. */
function measures(d: DiagramFile, pick: number, runs: number, counters = false) {
  const ctx = buildContext(d);
  const plan0 = baseline(d, "s")!;
  const ends = arrivalsOf(ctx, plan0.simulation);
  const calls = ctx.topology.edges.filter((e) => e.sync);
  const way = calls[pick % calls.length];
  const waiting = d.nodes.filter(({ id }) => ctx.role(id) === "source" && ctx.requests(id).length);
  const comps = d.nodes.filter(({ id }) => ctx.role(id) !== "source");
  const slow = comps[pick % comps.length].id;
  const troubles: Down[] = [
    { node: slow },
    { node: slow, slow: true },
    { node: way.id, connection: { from: way.from, to: way.to } },
  ];
  interface Measured {
    measure: HelpBefore;
    /** At each source that waits: answers by the engine's own counter, with nothing wrong and in this run, and those that arrived. */
    answers?: { normal: number; now: number; arrived: number }[];
  }
  const all: Measured[][] = troubles.map(() => []);
  const arrivedIn = (simulation: Simulation) => {
    const watched = watch(ctx, ends, simulation);
    for (let at = 0; at < simulation.durationMs!;) {
      watched.run.step(STEP);
      watched.read((at += STEP));
    }
    const { arrived, totals } = watched.account();
    return (source: string) => ({
      now: totals.get(source)!.processed,
      arrived: arrived.reduce(
        (sum, all) => sum + (all ?? []).reduce((a, { node, dots }) => a + (node === source ? dots : 0), 0),
        0,
      ),
    });
  };
  for (let run = 0; run < runs; run++) {
    const plan = { ...plan0, simulation: { ...plan0.simulation, seed: runSeed(plan0.simulation, run) } };
    const normal = finish(playNormal(ctx, ends, plan, [way], () => false))!;
    troubles.forEach((down, i) => {
      const { visits, ways } = normal.account;
      const count = there((down.connection ? ways : visits).get(down.node)?.met);
      const { measure } = finish(playOutage(ctx, ends, plan, normal, down, () => false))!;
      all[i].push({
        measure: { ...measure, there: count },
        ...(counters && {
          answers: waiting.map(({ id }) => ({
            normal: normal.account.totals.get(id)!.processed,
            ...arrivedIn(outageSimulation(plan, down))(id),
          })),
        }),
      });
    });
  }
  return all;
}

describe("random designs", () => {
  const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);

  // Retries, timeouts, breakers and fallbacks are in most of these designs, and a third of them are sampled.
  it(
    "every source's answers are the engine's own count, and no percentage hides one that is missing",
    { timeout: 120_000 },
    () => {
      let harmful = 0;
      for (let seed = 1; seed <= 24; seed++)
        for (const { measure, answers } of measures(randomShop(seed), seed, 1, true).flat()) {
          const { share } = measure;
          // A request that succeeds on a retry, or from a fallback, arrived once; one that fails in the end never did.
          for (const { normal, now, arrived } of answers!) {
            expect(arrived, `${seed}`).toBeCloseTo(now, 2);
            if (share === 0) expect(normal - now, `${seed}`).toBeLessThanOrEqual(2);
          }
          if (share! > 1) harmful++;
        }
      expect(harmful).toBeGreaterThan(20);
    },
  );

  /** By the first design's names. */
  const named = (measure: OutageMeasure): OutageMeasure => ({
    ...measure,
    places: Object.fromEntries(Object.entries(measure.places).map(([id, n]) => [id.replace(/^other-/, ""), n])),
  });
  it("the same design by other names is never better or worse", { timeout: 180_000 }, () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const d = randomShop(seed);
      const other = measures(renamed(d), seed, HELP_RUNS);
      measures(d, seed, HELP_RUNS).forEach((runs, i) => {
        if (runs.some(({ measure }) => measure.there < ENOUGH)) return;
        const pairs = runs.map(({ measure }, run) => ({ before: measure, after: named(other[i][run].measure) }));
        expect(helpDifference(pairs), `${seed}`).toMatchObject({
          share: pairs.some((p) => p.before.share === null) ? null : 0,
        });
        expect([0, null], `${seed}`).toContain(helpDifference(pairs).recovery);
      });
    }
  });
});
