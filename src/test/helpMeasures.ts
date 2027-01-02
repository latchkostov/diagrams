import { expect } from "vitest";
import { arrivalsOf, type Arrivals } from "../checks/arrivals";
import { buildContext, type CheckContext } from "../checks/context";
import {
  ENOUGH,
  HELP_KINDS,
  HELP_RUNS,
  helpDifference,
  pairsOf,
  withChange,
  type HelpBefore,
  type HelpChange,
  type HelpKind,
  type HelpTried,
  type HelpTrouble,
} from "../checks/helpPlan";
import { playHelp } from "../checks/helpPlay";
import { watch } from "../checks/outageDamage";
import { outageSimulation, type Down, type OutageMeasure } from "../checks/outagePlan";
import { baseline, playNormal, playOutage } from "../checks/outageSweep";
import { runSeed } from "../checks/runSeed";
import type { DiagramFile, Simulation } from "../model/types";
import { STEP } from "../sim/timing";
import { randomShop, renamed } from "./randomShop";

// What would help? against the engine's own counters, on random designs: a few in helpTrouble.test.ts, many in
// helpTrouble.heavy.test.ts.

export const finish = <T>(steps: Generator<unknown, T, void>): T => {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
};

/** One run by itself, with the luck every run of the ranking has, and what the engine counted in it. */
export function played(ctx: CheckContext, ends: Arrivals, simulation: Simulation) {
  const watched = watch(ctx, ends, simulation);
  for (let at = 0; at < simulation.durationMs!;) {
    watched.run.step(STEP);
    watched.read((at += STEP));
  }
  return watched.account();
}

/** One trouble with one change: every run of both, or only some. */
export function play(
  d: DiagramFile,
  trouble: HelpTrouble,
  of: string,
  kind: HelpKind,
  runs?: number[],
  simulation: string | null = "s",
) {
  const tried = { trouble, callers: new Map(), watchedMs: 0, before: [], after: {} } as unknown as Omit<
    HelpTried,
    "before" | "after"
  > & { before: HelpBefore[]; after: Partial<Record<HelpKind, (OutageMeasure | null)[]>> };
  const done = HELP_KINDS.filter((other) => other !== kind);
  let change: HelpChange | undefined;
  for (const step of playHelp(d, {
    node: of,
    trouble,
    simulation: simulation ?? undefined,
    runs,
    wallMs: Infinity,
    done,
  })) {
    if (step.kind === "choice") change = step.choice.changes.find((c) => c.kind === kind);
    if (step.kind === "before") tried.before[step.run] = step.outcome;
    if (step.kind === "after") (tried.after[step.change] ??= [])[step.run] = step.outcome;
  }
  const pairs = runs
    ? runs.map((run) => ({ before: tried.before[run], after: tried.after[kind]![run]! }))
    : pairsOf(tried, kind)!;
  return { pairs, did: helpDifference(pairs), change };
}

/** What the engine counted with nothing down and with each of these down, and what the ranking makes of it. */
export function outages(d: DiagramFile, downs: string[], simulation: string | null = "s") {
  const ctx = buildContext(d);
  const plan = baseline(d, simulation ?? undefined)!;
  const ends = arrivalsOf(ctx, plan.simulation);
  const ways = ctx.topology.edges.filter((e) => downs.includes(e.id));
  const normal = finish(playNormal(ctx, ends, plan, ways, () => false))!;
  return downs.map((id) => {
    const way = ways.find((e) => e.id === id);
    const down = { node: id, ...(way && { connection: { from: way.from, to: way.to } }) };
    const { outcome, measure: measured } = finish(playOutage(ctx, ends, plan, normal, down, () => false))!;
    const measure = measured();
    const now = played(ctx, ends, outageSimulation(plan, down)).totals;
    const done = (node: string) => [normal.account.totals.get(node)!.processed, now.get(node)!.processed];
    return { share: measure.share, outcome, places: measure.places, twice: measure.twice, done };
  });
}

/**
 * How many messages these components handled, once each, and where several are named together, how many any of them did:
 * by the engine's account of who handled what, whatever What would help? makes of it. The first number leaves out the last
 * second, in which some can still be on their way from there.
 */
type Handled = (at: readonly (string | readonly string[])[]) => [least: number, most: number];

/** That for each of these runs: with nothing wrong, in the outage, and in the outage with a change. */
export function messagesIn(
  d: DiagramFile,
  down: Down,
  change: HelpChange,
  runs: readonly number[],
): { normal: Handled; before: Handled; after: Handled }[] {
  const plan0 = baseline(d, "s")!;
  return runs.map((run) => {
    const plan = { ...plan0, simulation: { ...plan0.simulation, seed: runSeed(plan0.simulation, run) } };
    const end = plan.simulation.durationMs!;
    const handledIn = (diagram: DiagramFile, simulation: Simulation): Handled => {
      const ctx = buildContext(diagram);
      const { handled } = played(ctx, arrivalsOf(ctx, plan.simulation), simulation);
      return (at) => {
        const until = (ms: number) =>
          at.reduce((sum, ids) => {
            const did = new Set<number>();
            for (const id of typeof ids === "string" ? [ids] : ids)
              handled.get(id)!.forEach((time, origin) => time !== undefined && time <= ms && did.add(origin));
            return sum + did.size;
          }, 0);
        return [until(end - 1000), until(end)];
      };
    };
    const trouble = outageSimulation(plan, down);
    return {
      normal: handledIn(d, plan.simulation),
      before: handledIn(d, trouble),
      after: handledIn(withChange(d, change), trouble),
    };
  });
}

/** What these did together with nothing down, and in the outage. */
export const together = (of: ReturnType<typeof outages>[number], nodes: string[]) =>
  [0, 1].map((run) => nodes.reduce((sum, node) => sum + of.done(node)[run], 0));

/** The messages that were there during the trouble, as the product counts them. */
const there = (met?: Readonly<Uint8Array>) => met?.reduce((sum, how) => sum + Number(how === 1 || how === 3), 0) ?? 0;

/** A few components and calls of a design, each with what its slowdown or cut did in every run. */
export function measures(d: DiagramFile, pick: number, runs: number, counters = false) {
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
    const { arrived, totals } = played(ctx, ends, simulation);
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
        measure: { ...measure(), there: count },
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

/**
 * Every source's answers are the engine's own count, and no percentage hides one that is missing. Says how many of these
 * troubles did harm.
 */
export function expectHonest(seed: number): number {
  let harmful = 0;
  for (const { measure, answers } of measures(randomShop(seed), seed, 1, true).flat()) {
    const { share } = measure;
    // A request that succeeds on a retry, or from a fallback, arrived once; one that fails in the end never did.
    for (const { normal, now, arrived } of answers!) {
      expect(arrived, `${seed}`).toBeCloseTo(now, 2);
      if (share === 0) expect(normal - now, `${seed}`).toBeLessThanOrEqual(2);
    }
    if (share! > 1) harmful++;
  }
  return harmful;
}

/** By the first design's names. */
const named = (measure: OutageMeasure): OutageMeasure => ({
  ...measure,
  places: Object.fromEntries(Object.entries(measure.places).map(([id, n]) => [id.replace(/^other-/, ""), n])),
});

/** The same design by other names, which gives it other luck, is never better or worse. Says how many were compared. */
export function expectNoDifference(seed: number): number {
  const d = randomShop(seed);
  const other = measures(renamed(d), seed, HELP_RUNS);
  let compared = 0;
  measures(d, seed, HELP_RUNS).forEach((runs, i) => {
    if (runs.some(({ measure }) => measure.there < ENOUGH)) return;
    compared++;
    const pairs = runs.map(({ measure }, run) => ({ before: measure, after: named(other[i][run].measure) }));
    const did = helpDifference(pairs);
    expect(did, `${seed}`).toMatchObject({
      share: pairs.some((p) => p.before.share === null) ? null : 0,
      mixed: false,
      arrives: undefined,
    });
    expect([0, null], `${seed}`).toContain(did.recovery);
  });
  return compared;
}
