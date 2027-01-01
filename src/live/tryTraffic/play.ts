import "../../sim/cache/cacheRuntime";
import "../../sim/scalingRuntime";
import { QUOTA_UNITS, type Quota } from "../../model/admission";
import type { DiagramFile, Simulation, TrafficProfile } from "../../model/types";
import { SOURCE_VOLUME_CAP } from "../../sim/engine";
import { resolveNodeProps } from "../../sim/defaults";
import { startWork } from "../../sim/headless";
import { peakRate } from "../../sim/scale";
import { createSimulationRun, sentBy, trafficWindow } from "../../sim/simulation";
import { resolveMultiplier, resolveScale } from "../../sim/units";
import { runSeed } from "../../checks/runSeed";
import { DEFAULT_SEED } from "../storm";
import { lostAlone } from "./alone";
import { createBooks, failedCalls, type Counts } from "./books";
import { createOutcomes } from "./outcomes";
import { FEW, growth, isSteady, steps, type Amount } from "./growth";
import { isExact, levelsFor, LOST_SHARE, TRY_LIMITS, type Reading, type Sign, type TryPlan, type Unsure } from "./plan";

// One run of Try it in the simulation: the panel's simulation at one traffic level, and what gave way in it. Pure and
// deterministic: the same plan, level and luck always give the same reading, on any machine.

/** How often a run is read at the most, simulated. */
const SAMPLE_MS = 500;
/** The most messages a run may make, copies, retries and loops included. */
const WORK = 250_000;
/** What the two runs of a level aim for, by an estimate: a dot is one message up to there, and several above it. */
const AIM = [50_000, 150_000];
/** Where a dot is several messages, each source has to send at least so many dots. */
const LEAST_DOTS = 100;
/** How long a run plays on at the most when nothing more is sent, so that what is under way can finish. */
const PLAY_ON_MS = 30_000;
/** What kept piling up was too much if it still waits so long after the traffic. */
const CATCH_UP_MS = 1000;

const scales = (diagram: DiagramFile, sim: Simulation) =>
  diagram.nodes.some((n) => resolveNodeProps(diagram, n, sim.setup?.props?.[n.id] ?? {}).autoscaling?.mode === "on");

/** What to play, and how it's judged. Undefined: nothing sends any traffic. */
export function planTry(diagram: DiagramFile, simulation: Simulation, own: boolean): TryPlan | undefined {
  const nodes = new Set(diagram.nodes.map((n) => n.id));
  const peak = simulation.traffic.reduce((sum, p) => sum + (nodes.has(p.node) ? peakRate(p.shape) : 0), 0);
  const injects = simulation.timeline?.some((s) => s.action.do === "inject" && s.action.count > 0);
  if (!(peak > 0) && !injects) return undefined;
  const expectations = simulation.expectations ?? [];
  return {
    base: simulation,
    own,
    ...levelsFor(resolveMultiplier(simulation.multipliers?.traffic)),
    peak,
    judged: expectations.flatMap((e, i) => (isExact(e) ? [] : [i])),
    exact: expectations.filter(isExact).map((e) => e.label),
    // A saved simulation counts from its first message, as its expectations do.
    fromMs: !own ? 0 : scales(diagram, simulation) ? TRY_LIMITS.scalingWarmMs : TRY_LIMITS.warmMs,
  };
}

/** What a simulation sends by a moment: its profiles, and what its timeline sends as if they were that too. */
function sending(diagram: DiagramFile, { traffic, timeline = [], durationMs = Infinity }: Simulation) {
  const nodes = new Set(diagram.nodes.map((n) => n.id));
  const all: Pick<TrafficProfile, "node" | "messageType" | "shape">[] = [
    ...traffic,
    ...timeline.flatMap(({ atMs, action }) =>
      action.do === "inject" ? [{ ...action, shape: { ...action, kind: "burst" as const, atMs } }] : [],
    ),
  ];
  // A batch that is due at the very end is still sent, and what it spreads over more time goes on.
  return all.filter(
    ({ node, shape }) =>
      nodes.has(node) &&
      (shape.kind === "burst"
        ? shape.count > 0 && trafficWindow(shape).startMs <= durationMs
        : sentBy(shape, durationMs) > 0),
  );
}
/** In dots, for each kind of message each component sends, or is sent from outside. Each profile sends whole dots. */
function dotsSent(diagram: DiagramFile, simulation: Simulation, untilMs: number) {
  const perDot = resolveScale(simulation.scale) / resolveMultiplier(simulation.multipliers?.traffic);
  const sent = new Map<string, { node: string; dots: number }>();
  for (const { node, messageType, shape } of sending(diagram, simulation)) {
    const key = JSON.stringify([node, messageType]);
    const until = shape.kind === "burst" ? untilMs : Math.min(untilMs, simulation.durationMs ?? Infinity);
    const dots = Math.floor(sentBy(shape, until) / perDot + 1e-9);
    sent.set(key, { node, dots: dots + (sent.get(key)?.dots ?? 0) });
  }
  return [...sent.values()];
}

/** Why a run can't say anything: a source of its simulation hardly shows in it, or not at all. */
function tooFew(diagram: DiagramFile, simulation: Simulation): Unsure | undefined {
  const sent = dotsSent(diagram, simulation, Infinity);
  if (!sent.some((s) => s.dots)) return { why: "none" };
  const few = sent.find((s) => s.dots < (resolveScale(simulation.scale) > 1 ? LEAST_DOTS : 1));
  return few && { why: "few", node: few.node };
}

/**
 * Whether the simulation itself takes something down, or changes it. Without expectations nothing says what should still
 * work then, so what goes wrong may be that, or the traffic.
 */
const breaksThings = ({ setup, timeline = [] }: Simulation) =>
  Object.values(setup?.status ?? {}).some((status) => status !== "up") ||
  timeline.some(({ action: { do: what } }) => what === "fault" || what === "status" || what === "props");

/** The simulation one run plays, which is what Play opens in Live. */
export function simulationAt(diagram: DiagramFile, plan: TryPlan, level: number, run = 0): Simulation {
  const { base, own, levels, start, fromMs } = plan;
  const traffic = levels[level];
  const sim: Simulation = {
    ...base,
    seed: runSeed({ seed: base.seed ?? (own ? DEFAULT_SEED : undefined) }, run),
    multipliers: { ...base.multipliers, traffic },
  };
  if (own) {
    // It climbs from today's traffic: starting anything at ten times the load would be a test of starting.
    const climbMs = (fromMs * 2) / 3;
    const holdMs = scales(diagram, base) ? TRY_LIMITS.scalingHoldMs : TRY_LIMITS.holdMs;
    sim.durationMs = fromMs + holdMs;
    sim.traffic = base.traffic.map((p) => {
      const targetRate = peakRate(p.shape);
      return {
        ...p,
        shape: {
          kind: "ramp",
          startRate: targetRate * Math.min(1, levels[start] / traffic),
          stages: [
            { durationMs: climbMs, targetRate },
            { durationMs: fromMs - climbMs + holdMs, targetRate },
          ],
        },
      };
    });
  }
  // Each dot is one message as long as the budget allows, so small limits count as they do in the diagram. Above that the
  // second run has smaller dots than the first: what only their size decided shows as a difference.
  const batches = sending(diagram, sim).map((p) => ({
    ...p,
    id: "",
    shape: {
      kind: "burst" as const,
      count: sentBy(p.shape, p.shape.kind === "burst" ? Infinity : (sim.durationMs ?? Infinity)),
    },
  }));
  const once = { ...sim, scale: 1, traffic: batches, timeline: [] };
  const messages = batches.reduce((sum, { shape }) => sum + shape.count * traffic, 0);
  const work = startWork(diagram, once);
  // No source should show too little to judge it, as long as the second run's dots are big enough for that.
  const least = Math.min(...batches.map(({ shape }) => (shape.count * traffic) / LEAST_DOTS));
  const scale = Math.max(work / AIM[1], run ? 0 : Math.min(work / AIM[0], least));
  return { ...sim, scale: Math.max(1, scale, messages / SOURCE_VOLUME_CAP) };
}

/** All rate limits, and what the dearest request takes of each unit: a component has them, its endpoints, or a route. */
function quotasOf(diagram: DiagramFile, simulation: Simulation) {
  const quotas: Quota[] = [];
  const costs: Partial<Record<string, number>> = {};
  const props = diagram.nodes.map((n) => resolveNodeProps(diagram, n, simulation.setup?.props?.[n.id] ?? {}));
  JSON.stringify([diagram, props], (key, value) => {
    if (value?.unit && value.windowMs) quotas.push(value);
    if (key === "costPerRequest")
      for (const unit of QUOTA_UNITS) costs[unit] = Math.max(costs[unit] ?? 0, value?.[unit] ?? 0);
    return value;
  });
  // In requests.
  return quotas.map((q) => {
    const cost = costs[q.unit] || 1;
    return { ...q, amount: q.amount / cost, burst: (q.burst ?? q.amount) / cost };
  });
}

/** What each component loses at the lightest load, for each simulation that was asked about. */
const alone = new WeakMap<TryPlan, ReadonlyMap<string, number>>();

/** What a component did that can be too much traffic's doing. */
type Loss = Exclude<Sign["what"], "waiting">;
const LOSSES: readonly Loss[] = ["refused", "lost", "dead"];
const NOTHING: Counts = { arrived: 0, refused: 0, lost: 0, dead: 0, gone: 0, sure: 0, blamed: 0 };

/**
 * Plays one level, stopping now and then. Undefined: `outOfTime` said so first.
 *
 * An answer needs proof. It holds when every message was finished that nobody else answers for (./books.ts). It doesn't
 * hold when some were lost for good, clearly more than when they are sent one at a time (./alone.ts), or when what piled up
 * is still there after the traffic. Everything else is neither.
 */
export function* playLevel(
  diagram: DiagramFile,
  plan: TryPlan,
  simulation: Simulation,
  outOfTime: () => boolean,
): Generator<void, Reading | undefined, void> {
  const profiles = sending(diagram, simulation);
  const run = createSimulationRun(diagram, simulation, { messageBudget: { remaining: WORK } });
  run.setTraceActions(false);
  const { engine } = run;
  const books = createBooks(diagram, simulation, new Set(profiles.map((p) => p.node)), engine);
  const { nodes, topology, calls, callIds } = books;
  const scale = resolveScale(simulation.scale);
  const { fromMs } = plan;
  const durationMs = simulation.durationMs ?? Infinity;
  // A batch that is spread over some time is sent to its end, also when that is after the simulation's own.
  const endMs = Math.max(
    0,
    ...profiles.map(({ shape }) =>
      Math.min(trafficWindow(shape).endMs, shape.kind === "burst" ? Infinity : durationMs),
    ),
  );
  // Whether work piles up is judged in the last half of a simulation with its own ups and downs.
  const windowMs = plan.own ? fromMs : endMs / 2;
  const every = Math.min(SAMPLE_MS, steps(windowMs, endMs));

  /** All that was under way anywhere, and all that waited. */
  const underway: Amount[] = [];
  const waiting: Amount[] = [];
  /** What waited, each time it was read: for each group of a broker's readers, for anything else under "". */
  const waited = new Map<string, { node: string; group: string; all: Amount[] }>();
  /** When each kind of loss was first seen at each component. */
  const since = new Map<string, number>();
  /** The counters when judging began. */
  let base: ReadonlyMap<string, Counts> = new Map();

  const keepsDead = new Set(topology.edges.filter((e) => e.dlq).map((e) => e.to));
  const look = (at: number) => {
    const given = dotsSent(diagram, simulation, at);
    const sent = given.reduce((sum, s) => sum + s.dots, 0);
    if (fromMs && at <= fromMs) base = books.read(given, false);
    let queued = 0;
    for (const { id, broker } of nodes) {
      // A queue nobody reads, and one for dead letters, keeps what it gets at any traffic.
      const groups = !broker ? [""] : keepsDead.has(id) ? [] : (topology.groups.get(id) ?? []).map((g) => g.name);
      for (const group of groups) {
        const left = engine.measure(broker ? { node: id, field: "lag", group } : { node: id, field: "backlog" }) ?? 0;
        const key = JSON.stringify([id, group]);
        const place = waited.get(key);
        queued += left;
        if (place) place.all.push({ at, left, sent });
        else waited.set(key, { node: id, group, all: [{ at, left, sent }] });
      }
    }
    underway.push({ at, left: books.underWay(), sent });
    waiting.push({ at, left: queued, sent });
  };
  /** Each step: when a component first lost something, turned it away or ran out of deliveries. */
  const FIRST = { refused: "rejected", lost: "dropped", dead: "deadLettered" } as const;
  const watch = (at: number) => {
    for (const { id, broker } of nodes)
      for (const what of LOSSES) {
        const key = `${what} ${id}`;
        if (since.has(key)) continue;
        const fields = what === "dead" && broker ? (["deadLettered", "dropped"] as const) : [FIRST[what]];
        if (fields.some((field) => (engine.measure({ node: id, field }) ?? 0) > 1e-6)) since.set(key, at);
      }
  };
  const asked = (simulation.expectations ?? []).filter((_, i) => plan.judged.includes(i));
  const outcomes = asked.length ? createOutcomes(engine, asked, scale) : undefined;

  /** What there still was when what was sent had had time to finish. */
  const afterwards = (all: readonly Amount[]) => (all.find((r) => r.at >= endMs + CATCH_UP_MS) ?? all.at(-1)!).left;
  /** Where what waited grew all the time, and whether it was still there afterwards. */
  const grown = () =>
    [...waited.values()].flatMap((place) => {
      const how = growth(place.all, windowMs, endMs);
      return how ? [{ ...place, ...how, stays: afterwards(place.all) > FEW, left: place.all.at(-1)!.left }] : [];
    });

  let { time, done, waiting: paused } = run.state();
  /** When the simulation itself was over, and all it planned was sent. */
  let overMs = Infinity;
  /** Whether it's plain that something piled up: known a little after the traffic. */
  let piled: boolean | undefined;
  const over = () => {
    if (!done || time < endMs || engine.metrics().pendingInjections) return false;
    overMs = Math.min(overMs, time);
    return !underway.at(-1)!.left || time >= overMs + PLAY_ON_MS || !!piled;
  };
  look(0);
  watch(0);
  outcomes?.judge(0, done);
  // When the simulation is over, what it sent goes on, until nothing is under way or the time for that is up.
  while (!over()) {
    if (outOfTime()) return undefined;
    const next = time + (time < endMs ? every : SAMPLE_MS);
    while (time < next && !over()) {
      if (done) {
        engine.step(10);
        time += 10;
      } else {
        if (paused) run.resume();
        else run.step(10);
        ({ time, done, waiting: paused } = run.state());
        outcomes?.judge(time, done);
      }
      watch(time);
    }
    look(time);
    if (time > endMs + CATCH_UP_MS) piled ??= grown().some((g) => g.on && g.stays);
    yield;
  }

  const last = engine.snapshot();
  const scaling = Object.values(last.nodes).some((n) => n.fleet && n.fleet.desired > n.fleet.ready);
  const counts = books.read(dotsSent(diagram, simulation, time), !underway.at(-1)!.left);
  const pileUps = grown();
  /** How much of it since judging began, and its share of what got there. */
  const judged = (id: string, what: keyof Counts) => {
    const [now, before] = [counts.get(id) ?? NOTHING, base.get(id) ?? NOTHING];
    const count = now[what] - before[what];
    return { count, share: count / Math.max(now.arrived - before.arrived, count, 1e-9) };
  };
  const enough = ({ count, share }: { count: number; share: number }, than = 0) =>
    count >= FEW && share > LOST_SHARE + 2 * than;
  let blamed = nodes.filter((n) => enough(judged(n.id, "blamed")));
  /** One that loses as much when messages are sent one at a time. */
  let itself = books.itself();
  if (blamed.length) {
    let lost = alone.get(plan);
    if (!lost) alone.set(plan, (lost = yield* lostAlone(diagram, plan.base, profiles, quotasOf(diagram, simulation))));
    const clear = blamed.filter((n) => enough(judged(n.id, "blamed"), lost.get(n.id)));
    if (!clear.length) itself ??= blamed[0].id;
    blamed = clear;
  }
  // What was turned away and then tried again, and finished, was no loss: only what was lost in the end has causes.
  const causes = books.behind(blamed.map((n) => n.id));
  const signs: Sign[] = [];
  for (const { node: id, group, all, atMs, on, stays, left } of pileUps) {
    // Or it stopped growing just before the end, but isn't gone after all that time either.
    if (on ? !stays : left <= FEW) continue;
    const { broker, brief } = nodes.find((n) => n.id === id)!;
    const threads = last.nodes[id]?.threads;
    const [edge, slots] = threads?.waitingOn[0] ?? ["", 0];
    const because = broker
      ? (topology.groups.get(id)?.find((g) => g.name === group)?.members ?? [])
      : threads && slots >= threads.slots / 2
        ? [calls.find((e) => e.id === edge)!.to]
        : [];
    const count = Math.round(all.filter((r) => r.at <= endMs).at(-1)!.left * scale);
    signs.push({ node: id, what: "waiting", atMs, count, because, ...(brief && { brief }) });
  }
  for (const { id, brief } of nodes)
    for (const what of causes.has(id) ? LOSSES : []) {
      const lost = judged(id, what);
      if (!enough(lost)) continue;
      const failed = (e: (typeof calls)[number]) => (e.from === id ? failedCalls(last.edges[e.id]) : 0);
      const worst = calls.reduce((most, e) => (failed(e) > failed(most) ? e : most), calls[0]);
      signs.push({
        node: id,
        what,
        atMs: since.get(`${what} ${id}`) ?? 0,
        count: Math.round(lost.count * scale),
        share: lost.share,
        ...(what === "lost" && worst && failed(worst) && { because: [worst.to] }),
        ...(what === "lost" &&
          (engine.timeoutLosses(callIds)[id] ?? 0) < counts.get(id)!.lost / 2 && { failed: true as const }),
        ...(brief && { brief }),
      });
    }
  const playedMs = overMs;
  // Which was first is known to a step, or to a reading where something waited. Of those at the same moment, one that
  // called another only followed it: trouble travels back to the caller. What is left gave way together.
  const earliest = Math.min(...signs.map((s) => s.atMs));
  const same = signs.filter((s) => s.atMs - earliest < (s.what === "waiting" ? every : 10));
  const firsts = same.filter((s) => !same.some((o) => o.node !== s.node && calledBy(s.node).has(o.node)));
  signs.sort((x, y) => Number(firsts.includes(y)) - Number(firsts.includes(x)) || x.atMs - y.atMs);
  const beside = [...new Set(firsts.map((s) => s.node))].filter((id) => id !== signs[0].node);
  if (signs.length) {
    if (beside.length) signs[0] = { ...signs[0], beside };
    if (earliest > playedMs) signs[0] = { ...signs[0], afterMs: signs[0].atMs - endMs };
  }
  const missed = outcomes?.missed() ?? [];
  const small = new Set(
    scale > 1
      ? quotasOf(diagram, simulation)
          .filter((q) => q.burst < FEW * scale)
          .map((q) => `${q.id}: ${q.unit}`)
      : [],
  );
  const coarse = nodes.find(({ id }) => Object.keys(last.nodes[id]?.rejectionReasons ?? {}).some((r) => small.has(r)));
  const few = tooFew(diagram, simulation);
  const doubt =
    (coarse && { why: "coarse" as const, node: coarse.id }) ?? (outcomes ? outcomes.undecided() : unproven());
  // What did happen with each message a dot happened, however little another source sent.
  const happened = scale === 1 && few?.why !== "none" && !doubt && !!(outcomes ? missed : signs).length;
  const unsure = happened ? undefined : (few ?? doubt);
  return { signs, missed, ...(unsure && { unsure }), scale, playedMs };

  /** All that a component calls, and what those call. */
  function calledBy(id: string, found = new Set<string>()): Set<string> {
    for (const e of calls)
      if (e.from === id && !found.has(e.to)) {
        found.add(e.to);
        calledBy(e.to, found);
      }
    return found;
  }
  /** Without expectations: why this is neither proof that it holds nor that it doesn't. */
  function unproven(): Unsure | undefined {
    const outage = breaksThings(simulation);
    if (signs.length) return outage ? { why: "outage" } : scaling ? { why: "scaling" } : undefined;
    const [most] = [...counts].sort(([, a], [, b]) => b.gone - a.gone);
    if (most && most[1].gone > 1e-6) {
      if (outage) return { why: "outage" };
      const [node, { gone, arrived }] = most;
      const real = { count: Math.max(1, Math.round(gone * scale)), total: Math.round(arrived * scale) };
      if (itself) return { why: "anyway", node, ...real, itself };
      return {
        why: "lost",
        node,
        ...real,
        ...((gone < FEW || gone <= LOST_SHARE * arrived) && { few: true as const }),
      };
    }
    const spared = nodes.find(({ id }) => engine.fallbackCalls(id) > 1e-6);
    if (spared) return { why: "fallback", node: spared.id };
    // What a saved simulation sends comes to an end, and then all of it was finished. Steady traffic goes on: there, what
    // waits and what is under way may not have grown either.
    const held =
      !underway.at(-1)!.left &&
      !pileUps.length &&
      (!plan.own ||
        (afterwards(waiting) <= FEW &&
          isSteady(waiting, fromMs, endMs) &&
          isSteady(underway, fromMs, endMs, Math.sqrt)));
    return held ? undefined : { why: "rising" };
  }
}
