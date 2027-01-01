import "../../sim/cache/cacheRuntime";
import "../../sim/scalingRuntime";
import { isMonitoring } from "../../model/outageEligibility";
import { QUOTA_UNITS, type Quota } from "../../model/admission";
import type { DiagramFile, Expectation, Simulation, TrafficProfile } from "../../model/types";
import { SOURCE_VOLUME_CAP } from "../../sim/engine";
import { resolveNodeProps } from "../../sim/defaults";
import { startWork } from "../../sim/headless";
import { peakRate } from "../../sim/scale";
import { createSimulationRun, sentBy, trafficWindow } from "../../sim/simulation";
import { brokerRole, compileTopology } from "../../sim/topology";
import { resolveMultiplier, resolveScale } from "../../sim/units";
import { stencilRole } from "../../stencils/roles";
import { runSeed } from "../../checks/runSeed";
import { DEFAULT_SEED } from "../storm";
import { steps, trendOf, type Waiting } from "./growth";
import {
  isExact,
  levelsFor,
  LOST_SHARE,
  needsTraffic,
  TRY_LIMITS,
  type Missed,
  type Reading,
  type Sign,
  type TryPlan,
  type Unsure,
} from "./plan";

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
/** With fewer dots than this lost or turned away, it's nothing. */
const FEW = 3;
/** Work shorter than this loses more than a tenth of its pace to the engine's 10 ms steps. */
const BRIEF_MS = 50;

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
    judged: expectations.filter((e) => !isExact(e)).map((e) => e.id),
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
  return all.filter((p) => nodes.has(p.node) && sentBy(p.shape, durationMs) > 0);
}
/** In dots, for each kind of message each component sends, or is sent from outside. Each profile sends whole dots. */
function dotsSent(diagram: DiagramFile, simulation: Simulation, untilMs: number) {
  const perDot = resolveScale(simulation.scale) / resolveMultiplier(simulation.multipliers?.traffic);
  const sent = new Map<string, { node: string; dots: number }>();
  for (const { node, messageType, shape } of sending(diagram, simulation)) {
    const key = JSON.stringify([node, messageType]);
    const dots = Math.floor(sentBy(shape, untilMs) / perDot + 1e-9);
    sent.set(key, { node, dots: dots + (sent.get(key)?.dots ?? 0) });
  }
  return [...sent.values()];
}

/** Why a run can't say anything: a source of its simulation hardly shows in it, or not at all. */
function tooFew(diagram: DiagramFile, simulation: Simulation): Unsure | undefined {
  const sent = dotsSent(diagram, simulation, simulation.durationMs ?? Infinity);
  if (!sent.some((s) => s.dots)) return { why: "none" };
  const few = sent.find((s) => s.dots < (resolveScale(simulation.scale) > 1 ? LEAST_DOTS : 1));
  return few && { why: "few", node: few.node };
}

/**
 * Whether the simulation itself takes something down, or changes it. Without expectations nothing says what should still
 * work then, so what goes wrong may be that, or the traffic.
 */
export const breaksThings = ({ setup, timeline = [] }: Simulation) =>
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
    shape: { kind: "burst" as const, count: sentBy(p.shape, sim.durationMs ?? Infinity) },
  }));
  const once = { ...sim, scale: 1, traffic: batches, timeline: [] };
  const messages = batches.reduce((sum, { shape }) => sum + shape.count * traffic, 0);
  const work = startWork(diagram, once);
  // No source should show too little to judge it, as long as the second run's dots are big enough for that.
  const least = Math.min(...batches.map(({ shape }) => (shape.count * traffic) / LEAST_DOTS));
  const scale = Math.max(work / AIM[1], run ? 0 : Math.min(work / AIM[0], least));
  return { ...sim, scale: Math.max(1, scale, messages / SOURCE_VOLUME_CAP) };
}

/** Why a component turned something away: one of its own limits. Not a request it has no route for, or can't read. */
const overLimit = (reason: string) =>
  reason === "concurrency" || reason.startsWith("shed: ") || QUOTA_UNITS.some((unit) => reason.endsWith(`: ${unit}`));

/** The rate limits that take less than a few dots at once, as refusals name them: they take or refuse a whole dot. */
function smallQuotas(diagram: DiagramFile, simulation: Simulation): Set<string> {
  const scale = resolveScale(simulation.scale);
  if (scale <= 1) return new Set();
  const quotas: Quota[] = [];
  const costs: Partial<Record<string, number>> = {};
  // A component has them, its endpoints, a route's rule, or the whole diagram; the dearest request counts for all.
  const props = diagram.nodes.map((n) => resolveNodeProps(diagram, n, simulation.setup?.props?.[n.id] ?? {}));
  JSON.stringify([diagram, props], (key, value) => {
    if (value?.unit && value.windowMs) quotas.push(value);
    if (key === "costPerRequest")
      for (const unit of QUOTA_UNITS) costs[unit] = Math.max(costs[unit] ?? 0, value?.[unit] ?? 0);
    return value;
  });
  const room = (q: Quota) => (q.burst ?? q.amount) / (costs[q.unit] || 1);
  return new Set(quotas.filter((q) => room(q) < FEW * scale).map((q) => `${q.id}: ${q.unit}`));
}

type Loss = "refused" | "lost" | "dead";
const LOSSES: readonly Loss[] = ["refused", "lost", "dead"];
/** A component's counters, in dots. */
type Counts = Record<Loss | "arrived", number>;
const NOTHING: Counts = { refused: 0, lost: 0, dead: 0, arrived: 0 };
/** What an expectation can be about that isn't a number of messages; but for the last, 0 when there's nothing to measure. */
const SHARES: readonly string[] = ["p50", "p95", "hitRatio", "originOffload", "amplification"];
const isShare = ({ metric }: Expectation) => "field" in metric && SHARES.includes(metric.field);
/** The engine keeps response times in steps of 12%. */
const SHARE_STEP = 0.12;

/** One component through a run. */
interface Seen {
  /** Its counters when judging began, and now. */
  base: Counts;
  now: Counts;
  /** When each kind of loss was first seen, also before that. */
  since: Partial<Record<Loss, number>>;
  /** What waited, each time it was read: for each group of a broker's readers, for anything else under "". */
  waited: Map<string, Waiting[]>;
}

/** Plays one level, stopping now and then. Undefined: `outOfTime` said so first. */
export function* playLevel(
  diagram: DiagramFile,
  plan: TryPlan,
  simulation: Simulation,
  outOfTime: () => boolean,
): Generator<void, Reading | undefined, void> {
  const topology = compileTopology(diagram);
  /** Something fails by chance, and so its messages also run out of deliveries: at any traffic. */
  let random = false;
  const nodes = diagram.nodes.flatMap((n) => {
    const role = stencilRole(n.stencil);
    if (role === "none" || isMonitoring(n.stencil)) return [];
    const { latencyMs, failureRate } = resolveNodeProps(diagram, n, simulation.setup?.props?.[n.id] ?? {});
    random ||= !!failureRate;
    const brief = role === "processor" && latencyMs > 0 && latencyMs < BRIEF_MS;
    return [{ id: n.id, broker: brokerRole(role), brief, into: topology.edges.filter((e) => e.to === n.id) }];
  });
  const out = (id: string) => (topology.outgoing.get(id) ?? []).filter((e) => !e.deny && !e.dlq);
  const ends = new Map(topology.edges.map((e) => [e.id, e.to]));
  const keepsDead = new Set(topology.edges.filter((e) => e.dlq).map((e) => e.to));
  const calls = topology.edges.filter((e) => e.sync);
  const callIds = new Set(calls.map((e) => e.id));
  const run = createSimulationRun(diagram, simulation, { messageBudget: { remaining: WORK } });
  run.setTraceActions(false);
  const { engine } = run;
  const scale = resolveScale(simulation.scale);
  const { fromMs } = plan;
  // Whether work piles up is judged while something is sent, and only in the last half of a simulation with its own ups
  // and downs. The rest of it plays all the same: what is still on its way can be lost or turned away.
  const sentMs = Math.max(0, ...sending(diagram, simulation).map((p) => trafficWindow(p.shape).endMs));
  const endMs = Math.min(simulation.durationMs ?? Infinity, sentMs);
  const windowMs = plan.own ? fromMs : endMs / 2;
  const every = Math.min(SAMPLE_MS, steps(windowMs, endMs));
  const seen = new Map<string, Seen>();

  const look = (at: number) => {
    const snapshot = engine.snapshot();
    const late = engine.timeoutLosses(callIds);
    const straight = dotsSent(diagram, simulation, at);
    for (const { id, broker, into } of nodes) {
      const n = snapshot.nodes[id];
      if (!n) continue;
      const now: Counts = {
        refused: Object.entries(n.rejectionReasons ?? {}).reduce(
          (sum, [reason, count]) => sum + (overLimit(reason) ? count : 0),
          0,
        ),
        lost: late[id] ?? 0,
        // What overloads a reader also shows at the reader itself.
        dead: broker && !random ? n.deadLettered + n.dropped : 0,
        arrived:
          into.reduce((sum, e) => sum + (snapshot.edges[e.id]?.delivered ?? 0), 0) +
          straight.reduce((sum, s) => sum + (s.node === id ? s.dots : 0), 0),
      };
      let s = seen.get(id);
      if (!s) seen.set(id, (s = { base: NOTHING, now, since: {}, waited: new Map() }));
      if (fromMs && at <= fromMs) s.base = now;
      s.now = now;
      for (const what of LOSSES) if (now[what] > 1e-6) s.since[what] ??= at;
      // A queue nobody reads, and one for dead letters, keeps what it gets at any traffic.
      const groups = !broker ? [""] : keepsDead.has(id) ? [] : (topology.groups.get(id) ?? []).map((g) => g.name);
      for (const group of groups) {
        const waiting =
          engine.measure(broker ? { node: id, field: "lag", group } : { node: id, field: "backlog" }) ?? 0;
        const reading = { at, waiting, handled: n.processed };
        const list = s.waited.get(group);
        if (list) list.push(reading);
        else s.waited.set(group, [reading]);
      }
    }
  };

  const judged = (simulation.expectations ?? []).filter((e) => plan.judged.includes(e.id));
  /** How each expectation was decided, and when; and by how much it cleared its limit, or missed it (below 0). */
  const decided = new Map<Expectation, { met: boolean; atMs: number; measured: boolean }>();
  const margins = new Map<Expectation, number>();
  const decide = ({ time, expectations }: typeof state) => {
    for (const e of judged) {
      const { status, value } = expectations.find((s) => s.id === e.id)!;
      const margin =
        e.op === "==" ? -Math.abs(value - e.value) : e.op.startsWith("<") ? e.value - value : value - e.value;
      const before = margins.get(e);
      if (e.when === "always") margins.set(e, Math.min(before ?? Infinity, margin));
      else if (e.when === "eventually") margins.set(e, Math.max(before ?? -Infinity, margin));
      const met = status === "pass";
      if (status === "pending" || decided.get(e)?.met === met) continue;
      // A share or a time reads 0 as long as there is nothing to take it from.
      decided.set(e, { met, atMs: time, measured: !isShare(e) || !!value });
      if (e.when !== "always" && e.when !== "eventually") margins.set(e, margin);
    }
  };
  /** Where a dot is several messages, a few more or less would have decided it the other way. None at all is none. */
  const isClose = (e: Expectation) => {
    const margin = margins.get(e)!;
    const none = !e.op.startsWith(">") && margin === e.value;
    return scale > 1 && !none && Math.abs(margin) < (isShare(e) ? e.value * SHARE_STEP : FEW * scale);
  };
  let state = run.state();
  look(0);
  decide(state);
  while (!state.done) {
    if (outOfTime()) return undefined;
    // Never past a moment at which something is decided: what it's decided on is read there.
    const due = judged.flatMap(({ when, atMs = 0 }) => (when === "at" && atMs > state.time ? [atMs - state.time] : []));
    if (state.waiting) run.resume();
    else run.step(Math.min(state.time < endMs ? every : SAMPLE_MS, ...due.map((ms) => Math.ceil(ms / 10) * 10)));
    state = run.state();
    look(state.time);
    decide(state);
    yield;
  }

  const last = engine.snapshot();
  const signs: Sign[] = [];
  let rising: Unsure | undefined;
  for (const { id, broker, brief } of nodes) {
    const s = seen.get(id);
    if (!s) continue;
    for (const [group, readings] of s.waited) {
      const trend = trendOf(readings, windowMs, endMs);
      if (trend?.how === "rises") rising ??= { why: "rising", node: id };
      if (trend?.how !== "grows") continue;
      const threads = last.nodes[id]?.threads;
      const [edge, slots] = threads?.waitingOn[0] ?? ["", 0];
      const because = broker
        ? (topology.groups.get(id)?.find((g) => g.name === group)?.members ?? [])
        : threads && slots >= threads.slots / 2
          ? [ends.get(edge)!]
          : [];
      const count = Math.round(trend.waiting * scale);
      signs.push({ node: id, what: "waiting", atMs: trend.atMs, count, because, ...(brief && { brief }) });
    }
    for (const what of LOSSES) {
      const count = s.now[what] - s.base[what];
      const share = count / Math.max(s.now.arrived - s.base.arrived, count);
      if (count < FEW || share <= LOST_SHARE) continue;
      const waitedFor =
        what === "lost"
          ? calls
              .map((e) => ({ to: e.to, lost: engine.timeoutLosses(new Set([e.id]))[id] ?? 0 }))
              .reduce((most, e) => (e.lost > most.lost ? e : most), { to: "", lost: 0 })
          : undefined;
      signs.push({
        node: id,
        what,
        atMs: s.since[what]!,
        count: Math.round(count * scale),
        share,
        ...(waitedFor?.to && { because: [waitedFor.to] }),
        ...(brief && { brief }),
      });
    }
  }
  const downstream = (from: string, to: string) => out(from).some((e) => e.to === to);
  // Of two at the same moment, the one the other calls comes first: trouble travels back to the caller.
  signs.sort((x, y) => x.atMs - y.atMs || (downstream(x.node, y.node) ? 1 : downstream(y.node, x.node) ? -1 : 0));
  const missed = [...decided].flatMap(([e, { met, atMs, measured }]): Missed[] =>
    met || !measured
      ? []
      : [
          {
            label: e.label,
            atMs,
            ...("node" in e.metric && { node: e.metric.node }),
            ...(needsTraffic(e) && { more: true }),
          },
        ],
  );
  const small = smallQuotas(diagram, simulation);
  const coarse = nodes.find(({ id }) => Object.keys(last.nodes[id]?.rejectionReasons ?? {}).some((r) => small.has(r)));
  const unsure =
    tooFew(diagram, simulation) ??
    (coarse && { why: "coarse" as const, node: coarse.id }) ??
    (judged.length ? undecided() : undetermined());
  return { signs, missed, ...(unsure && { unsure }), scale, playedMs: state.time };

  /** One that plainly wasn't met decides, whatever became of the others. */
  function undecided(): Unsure | undefined {
    const plain = (e: Expectation) => !!decided.get(e)?.measured && !isClose(e);
    const open = judged.find((e) => !plain(e));
    if (!open || judged.some((e) => plain(e) && !decided.get(e)!.met)) return undefined;
    return { why: !decided.has(open) ? "pending" : isClose(open) ? "close" : "unmeasured", label: open.label };
  }
  function undetermined(): Unsure | undefined {
    if (!signs.length) return rising;
    const scaling = Object.values(last.nodes).some((n) => n.fleet && n.fleet.desired > n.fleet.ready);
    return scaling ? { why: "scaling" } : undefined;
  }
}
