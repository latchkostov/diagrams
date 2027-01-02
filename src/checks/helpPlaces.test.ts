import { describe, expect, it } from "vitest";
import "../sim/cache/cacheRuntime";
import type { DiagramFile } from "../model/types";
import { edge, node, seeded, sweep } from "../test/outages";
import { randomSystem } from "../test/randomSystems";
import { arrivalsOf } from "./arrivals";
import { buildContext } from "./context";
import {
  HELP_KINDS,
  helpDifference,
  pairsOf,
  type HelpBefore,
  type HelpKind,
  type HelpTried,
  type HelpTrouble,
} from "./helpPlan";
import { playHelp } from "./helpPlay";
import type { OutageMeasure } from "./outagePlan";
import { baseline, playNormal, playOutage } from "./outageSweep";

// What would help? says that something helps only where somebody gets more, and nobody less: an answer that never came
// isn't made up for by what arrives somewhere else.

function play(d: DiagramFile, trouble: HelpTrouble, of: string, kind: HelpKind) {
  const tried = { trouble, callers: new Map(), watchedMs: 0, before: [], after: {} } as unknown as Omit<
    HelpTried,
    "before" | "after"
  > & { before: HelpBefore[]; after: Partial<Record<HelpKind, (OutageMeasure | null)[]>> };
  const done = HELP_KINDS.filter((other) => other !== kind);
  for (const step of playHelp(d, { node: of, trouble, simulation: "s", wallMs: Infinity, done })) {
    if (step.kind === "before") tried.before[step.run] = step.outcome;
    if (step.kind === "after") (tried.after[step.change] ??= [])[step.run] = step.outcome;
  }
  const pairs = pairsOf(tried, kind)!;
  return { pairs, did: helpDifference(pairs) };
}
const file = (over: Partial<DiagramFile> & Pick<DiagramFile, "nodes" | "edges">, rates: Record<string, object>) =>
  ({
    format: "diagrams/v2",
    title: "T",
    planning: { revision: "p4-w4" },
    simulations: [
      {
        id: "s",
        title: "S",
        seed: 1,
        durationMs: 30_000,
        traffic: Object.entries(rates).map(([id, shape]) => ({ id, node: id, shape: { kind: "constant", ...shape } })),
      },
    ],
    ...over,
  }) as unknown as DiagramFile;
const service = (id: string, props: object = {}) =>
  node(id, "service.node", { latencyMs: 20, concurrency: 200, jitter: 0, ...props });

describe("extra deliveries", () => {
  /** An audit log gets a copy of every request, also of one that is answered too late and asked again. */
  const audited = () =>
    file(
      {
        nodes: [node("web", "client.browser"), service("api", { latencyMs: 200 }), service("audit")],
        edges: [edge("web", "api", "sync", { caller: { deadlineMs: 400 } }), edge("api", "audit", "async")],
      },
      { web: { ratePerSec: 20, durationMs: 2000, startMs: 5000 } },
    );
  it("don't make up for answers that never came", { timeout: 60_000 }, () => {
    const { pairs, did } = play(audited(), "slow", "api", "retry");
    const [{ before, after }] = pairs;
    expect(before.places.web).toBeLessThan(-20);
    expect(Math.abs(after.places.web - before.places.web)).toBeLessThan(3);
    // Half of what normally arrives are the answers.
    expect(after.share).toBeGreaterThan(30);
    expect(did.share).toBe(0);
  });
});

describe("somebody gets less", () => {
  /** Who asks the ledger directly waits behind what the shop sends it. */
  const ledger = () =>
    file(
      {
        nodes: [
          node("buyers", "client.browser"),
          node("clerks", "client.browser"),
          service("shop"),
          service("orders"),
          service("ledger", { latencyMs: 80, concurrency: 1, queue: { limit: 1 } }),
        ],
        edges: [
          edge("buyers", "shop"),
          edge("shop", "orders", "sync", { caller: { deadlineMs: 60 } }),
          edge("shop", "ledger", "async"),
          edge("clerks", "ledger", "sync", { caller: { deadlineMs: 120 } }),
        ],
      },
      { buyers: { ratePerSec: 5, durationMs: 30_000 }, clerks: { ratePerSec: 5, durationMs: 29_960, startMs: 40 } },
    );
  it("is not an improvement, however much more the others get", { timeout: 60_000 }, () => {
    const { pairs, did } = play(ledger(), "slow", "orders", "fallback");
    const [{ before, after }] = pairs;
    expect(after.places.buyers).toBeGreaterThan(before.places.buyers + 30);
    expect(after.places.clerks).toBeLessThan(before.places.clerks - 20);
    expect(did).toMatchObject({ share: 0, mixed: true });
  });
});

describe("stand-ins", () => {
  /** Two sites ask for orders, and every price in them is a stand-in already. */
  const priced = () =>
    file(
      {
        nodes: [
          node("first", "client.browser"),
          node("second", "client.browser"),
          service("orders", { latencyMs: 200 }),
          service("quote", { failureRate: 1 }),
        ],
        edges: [
          edge("first", "orders", "sync", { caller: { deadlineMs: 500 } }),
          edge("second", "orders"),
          edge("orders", "quote", "sync", { caller: { fallback: {} } }),
        ],
      },
      { first: { ratePerSec: 10, durationMs: 30_000 }, second: { ratePerSec: 10, durationMs: 30_000 } },
    );
  it("are the changed caller's own, whatever others give fewer of", { timeout: 60_000 }, () => {
    const { did } = play(priced(), "cut", "first-orders", "fallback");
    expect(did.share).toBe(-1);
    expect(did.standIns).toBeGreaterThan(95);
    expect(did.standIns).toBeLessThan(110);
    expect(did.standInsBefore).toBe(0);
  });
  it("are counted in an outage too", { timeout: 60_000 }, () => {
    const { did } = play(priced(), "down", "orders", "fallback");
    expect(did.standIns).toBeGreaterThan(190);
  });
});

it("the ranking doesn't call it nothing missing when retries fill the log", () => {
  const d = file(
    {
      nodes: [node("web", "client.browser"), service("api"), service("stock"), service("audit")],
      edges: [
        edge("web", "api", "sync", { caller: { retry: { maxAttempts: 3, backoffMs: 100, retryOn: ["transient"] } } }),
        edge("api", "stock"),
        edge("api", "audit", "async"),
      ],
    },
    { web: { ratePerSec: 10, durationMs: 30_000 } },
  );
  expect(sweep(d, { simulation: "s" }).by("stock").missing).toBeGreaterThanOrEqual(50);
});

describe("a worker that stays stuck", () => {
  // Every answer comes. Behind a queue, a worker whose call was cut waits for ever, and with all its places taken it does
  // nothing more: it's short of 25 s of work, where the cut lasted 10.
  const finish = <T>(work: Generator<unknown, T, void>): T => {
    for (;;) {
      const next = work.next();
      if (next.done) return next.value;
    }
  };
  const sharesOf = (system: number, cuts: string[]) => {
    const d = seeded(randomSystem(system), 1);
    const ctx = buildContext(d);
    const plan = baseline(d, "s")!;
    const ends = arrivalsOf(ctx, plan.simulation);
    const ways = cuts.map((id) => ctx.topology.edges.find((e) => e.id === id)!);
    const normal = finish(playNormal(ctx, ends, plan, ways, () => false))!;
    return ways.map(({ id, from, to }) => {
      const down = { node: id, connection: { from, to } };
      return finish(playOutage(ctx, ends, plan, normal, down, () => false))!.measure.share;
    });
  };
  it("counts for more than its own ten seconds, and together for no more than all", () => {
    // 200 answers, and 200 jobs at each of two workers. One of them is short of about 500 of those 600: 83%, and not 67%.
    // Cut behind both, it's about 1,000 of 600.
    const [one, both] = sharesOf(301, ["s01-s10", "s20-db"]);
    expect(one).toBeGreaterThan(80);
    expect(one).toBeLessThan(87);
    expect(both).toBe(100);
    // The only worker, short of about 500 of 400.
    expect(sharesOf(304, ["s20-db"])).toEqual([100]);
  });
});
