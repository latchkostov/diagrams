import type { Simulation } from "../model/types";
import type { CacheTable } from "../model/caching";
import { flowEdges } from "../model/relations";
import { stencilRole } from "../stencils/roles";
import { simulationEdges } from "../sim/topology";
import { joinedLater, playedDiagram } from "../sim/playedDiagram";
import { advanceHeadless, createHeadlessRun, startWork, type VerificationContext } from "../sim/headless";
import { estimateTotalMs } from "../sim/simulation";
import { realSnapshot } from "../sim/units";
import { coalesceRule, staleRule } from "../sim/cachePresets";
import { THREAD_FIX_LIMITS, THREAD_FIX_WORK, threadFixWork } from "./threadFixPlan";
import type { TroubleAction } from "./observedTrouble";
import { herdThreshold } from "./cacheHerd";
import { cacheAsideOrigins } from "../model/cacheAside";

export function cacheLadder(table: CacheTable, rule: string, fetchMs = 0) {
  const policy = rule === "" ? table.default : table.rules.find((r) => r.id === rule)?.policy;
  if (!policy || policy.noStore) return [];
  const collapsed = coalesceRule(table, rule);
  return [
    ...(!policy.coalesce ? [{ step: "coalesce" as const, cache: collapsed }] : []),
    ...(!policy.staleWhileRevalidateMs ? [{ step: "stale" as const, cache: staleRule(collapsed, rule, fetchMs) }] : []),
  ];
}

export interface CacheFixEvidence {
  preBacklog: number;
  preP95: number;
  threads: number;
  maxFetches: number;
  maxBacklog: number;
  maxP95: number;
  expiries: number;
  herd: boolean;
  fetchMs?: number;
  /** Every herd seen by the time asked about that began once replies were measurable, what it began with and its most fetches at once. */
  herds?: { at: number; backlog: number; p95: number; fetches: number }[];
}
export function cacheRecovers(before: CacheFixEvidence, after: CacheFixEvidence): boolean {
  return (
    before.herd &&
    before.preP95 > 0 &&
    after.expiries >= 2 &&
    after.maxFetches <= 1 &&
    after.maxBacklog <= before.preBacklog + before.threads &&
    after.maxP95 <= 1.2 * before.preP95
  );
}

/**
 * Shared evidence for the callout and future Checks/planner. A refused rerun proves nothing.
 *
 * The answer must not depend on which moment of a herd `time` is, nor on how much of the run is left after it. So the
 * fix is judged from the start of a herd, not from `time`: from any herd seen by then, latest first, through at least
 * two expiries and through `time` itself. A herd that began before any reply was measured has no baseline to recover to.
 */
export function confirmedCacheFix({
  context,
  node,
  rule,
  item = 1,
  edge,
  time,
  budget,
  proven,
  failed,
  baseline,
  step,
}: {
  context: VerificationContext;
  node: string;
  rule: string;
  item?: number;
  edge?: string;
  time: number;
  budget?: { work: number; messages: { remaining: number } };
  proven?: (before: CacheFixEvidence, after: CacheFixEvidence) => void;
  /** A change was replayed to the end and didn't recover. */
  failed?: () => void;
  /** Checks may reuse the identical baseline while independently proving the other policy option. */
  baseline?: CacheFixEvidence;
  step?: "coalesce" | "stale";
}): Extract<TroubleAction, { kind: "cache" }> | undefined {
  if (joinedLater(context, node) || (edge && joinedLater(context, edge))) return;
  const d = playedDiagram(context),
    base = context.origin.simulation;
  const horizon = Math.min(60000, estimateTotalMs(base));
  const cost = threadFixWork(d.nodes.length, d.edges.length, horizon);
  if (time > horizon || 2 * cost > THREAD_FIX_WORK) return;
  const effective = simulationEdges(d, base);
  const table = effective.nodes.find((n) => n.id === node)?.props?.cache as CacheTable | undefined;
  if (!table) return;
  const ladder = cacheLadder(table, rule);
  if (!ladder.length) return;
  const origins = [
    ...flowEdges(effective.edges).filter((e) => e.from === node && e.kind === "sync"),
    ...cacheAsideOrigins(effective, node),
  ];
  const origin = origins.find((e) => !edge || e.id === edge)?.to;
  if (!origin) return;
  const ancestors = new Set([node]);
  for (let changed = true; changed;) {
    changed = false;
    for (const edge of effective.edges)
      if (ancestors.has(edge.to) && !ancestors.has(edge.from)) {
        ancestors.add(edge.from);
        changed = true;
      }
  }
  const sources = effective.nodes.filter((n) => ancestors.has(n.id) && stencilRole(n.stencil) === "source");
  const sim = { ...base, durationMs: horizon };
  if (startWork(d, sim) > THREAD_FIX_LIMITS.startWork) return;
  const work = budget ?? { work: THREAD_FIX_WORK, messages: { remaining: THREAD_FIX_LIMITS.messages } };
  /** The baseline (no `herds`), or the candidate judged from each of the baseline's herds. */
  const measure = (candidate: Simulation, herds?: CacheFixEvidence["herds"]): CacheFixEvidence[] | undefined => {
    if (cost > work.work) return;
    work.work -= cost;
    const run = createHeadlessRun(d, candidate, work.messages, context);
    const empty = {
      preBacklog: 0,
      preP95: 0,
      threads: 0,
      maxFetches: 0,
      maxBacklog: 0,
      maxP95: 0,
      expiries: 0,
      herd: false,
    };
    const own: CacheFixEvidence = { ...empty, herds: [] };
    const windows = (herds ?? []).map(({ at }) => ({ at, out: { ...empty }, seen: new Set<number>(), done: false }));
    let previousFlight = 0,
      fetchStarted = 0,
      lastBacklog = 0,
      lastP95 = 0;
    /** The herd under way: its fetches count until they are all back. */
    let current: NonNullable<CacheFixEvidence["herds"]>[number] | undefined;
    const sample = () => {
      const s = realSnapshot(run.engine.snapshot()),
        target = s.nodes[origin];
      const herd = run.engine.observeCacheItem(node, rule, item);
      const flight = herd?.fetches ?? 0;
      if (flight && !previousFlight) fetchStarted = s.time;
      if (!flight && previousFlight) own.fetchMs = Math.max(own.fetchMs ?? 0, s.time - fetchStarted);
      const p95 = Math.max(0, ...sources.map((source) => s.nodes[source.id]?.latency?.p95 ?? 0));
      const backlog = target?.backlog ?? 0;
      if (s.time <= time && flight >= herdThreshold(s.scale)) {
        own.herd = true;
        if (previousFlight < herdThreshold(s.scale) && lastP95 > 0)
          own.herds!.push((current = { at: s.time, backlog: lastBacklog, p95: lastP95, fetches: 0 }));
      }
      if (!flight) current = undefined;
      else if (current) current.fetches = Math.max(current.fetches, flight);
      own.threads =
        target?.threads?.slots ?? (target?.replicas ?? 1) * Number(run.engine.effectiveProps(origin).concurrency ?? 4);
      for (const w of windows) {
        if (w.done || s.time < w.at) continue;
        if (flight > 0 && herd!.expiredAt >= w.at) w.seen.add(herd!.expiredAt);
        w.out.expiries = w.seen.size;
        w.out.maxFetches = Math.max(w.out.maxFetches, flight);
        w.out.maxBacklog = Math.max(w.out.maxBacklog, backlog);
        w.out.maxP95 = Math.max(w.out.maxP95, p95);
        w.done = s.time >= time && w.seen.size >= 2 && previousFlight > 0 && flight === 0;
      }
      previousFlight = flight;
      lastBacklog = backlog;
      lastP95 = p95;
    };
    advanceHeadless(run, horizon, sample, 10);
    if (run.state().time < horizon) return;
    return herds ? windows.map((w) => w.out) : [own];
  };
  try {
    const before = baseline ?? measure(sim)?.[0];
    if (!before?.herds?.length) return;
    for (const candidate of cacheLadder(table, rule, before.fetchMs)) {
      if (step && candidate.step !== step) continue;
      const next = structuredClone(sim);
      next.setup = {
        ...next.setup,
        props: { ...next.setup?.props, [node]: { ...next.setup?.props?.[node], cache: candidate.cache } },
      };
      const after = measure(next, before.herds);
      if (!after) return;
      for (let i = after.length - 1; i >= 0; i--) {
        const { backlog, p95, fetches } = before.herds[i];
        const from = { ...before, preBacklog: backlog, preP95: p95, maxFetches: fetches };
        if (!cacheRecovers(from, after[i])) continue;
        proven?.(from, after[i]);
        return { kind: "cache", node, rule, item, edge, ...candidate };
      }
      failed?.();
    }
  } catch {
    // Same work/message budgets as thread fixes; incomplete or refused playback offers Events.
  }
}
