import "../../sim/cache/cacheRuntime";
import "../../sim/scalingRuntime";
import { isMonitoring } from "../../model/outageEligibility";
import { QUOTA_UNITS, type Quota } from "../../model/admission";
import type { DiagramFile, Simulation, TrafficProfile } from "../../model/types";
import { SOURCE_VOLUME_CAP } from "../../sim/engine";
import { resolveNodeProps } from "../../sim/defaults";
import { startWork } from "../../sim/headless";
import { peakRate } from "../../sim/scale";
import { createSimulationRun, sentBy, trafficWindow } from "../../sim/simulation";
import { brokerRole, compileTopology } from "../../sim/topology";
import { resolveMultiplier, resolveScale } from "../../sim/units";
import { revisionAtLeast } from "../../model/revisions";
import { stencilRole } from "../../stencils/roles";
import { runSeed } from "../../checks/runSeed";
import { DEFAULT_SEED } from "../storm";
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
const PLAY_ON_MS = 10_000;
/** What kept piling up was too much if it still waits so long after the traffic. */
const CATCH_UP_MS = 1000;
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

/** What a component did that can be too much traffic's doing. */
type Loss = Exclude<Sign["what"], "waiting">;
const LOSSES: readonly Loss[] = ["refused", "lost", "dead"];
/** A component's counters, in dots. */
interface Counts extends Record<Loss, number> {
  arrived: number;
  /** Lost for good here, or maybe: what gets here both ways can also have a caller who tries again. */
  gone: number;
  /** Of those, what wouldn't be lost with less traffic. */
  proof: number;
}
const NOTHING: Counts = { refused: 0, lost: 0, dead: 0, arrived: 0, gone: 0, proof: 0 };
/**
 * Plays one level, stopping now and then. Undefined: `outOfTime` said so first.
 *
 * An answer needs proof. It holds when the books balance: every message that nobody else answers for (sent by a source,
 * pushed, or put straight into a component) was finished where it got to, and what is still under way isn't more than in
 * the middle of the run. It doesn't hold when some were lost for good that wouldn't be without this much traffic, or when
 * what piled up is still there after the traffic. Everything else is neither.
 */
export function* playLevel(
  diagram: DiagramFile,
  plan: TryPlan,
  simulation: Simulation,
  outOfTime: () => boolean,
): Generator<void, Reading | undefined, void> {
  const topology = compileTopology(diagram);
  const roles = new Map(diagram.nodes.map((n) => [n.id, stencilRole(n.stencil)]));
  const waits = revisionAtLeast(diagram.planning?.revision, "p3-w1");
  const put = new Set(sending(diagram, simulation).map((p) => p.node));
  /** Something fails by chance, or is refused for what it is: at any traffic. */
  let anyway = false;
  const nodes = diagram.nodes.flatMap((n) => {
    const role = roles.get(n.id)!;
    if (role === "none" || isMonitoring(n.stencil)) return [];
    const { latencyMs, failureRate } = resolveNodeProps(diagram, n, simulation.setup?.props?.[n.id] ?? {});
    anyway ||= !!failureRate;
    const into = topology.edges.filter((e) => e.to === n.id);
    // A caller answers for its calls, and a broker for what it delivers: they try again, or count it as lost.
    const answered = into.filter((e) => (e.sync && waits) || brokerRole(roles.get(e.from)!)).length;
    return [
      {
        id: n.id,
        broker: brokerRole(role),
        brief: role === "processor" && latencyMs > 0 && latencyMs < BRIEF_MS,
        into,
        // Whether all that gets here has nobody else to answer for it, or some of it.
        ends: !answered ? "all" : into.length > answered || put.has(n.id) ? "some" : "none",
      },
    ];
  });
  const ends = new Map(topology.edges.map((e) => [e.id, e.to]));
  const keepsDead = new Set(topology.edges.filter((e) => e.dlq).map((e) => e.to));
  const calls = topology.edges.filter((e) => e.sync);
  const callIds = new Set(calls.map((e) => e.id));
  const run = createSimulationRun(diagram, simulation, { messageBudget: { remaining: WORK } });
  run.setTraceActions(false);
  const { engine } = run;
  const scale = resolveScale(simulation.scale);
  const { fromMs } = plan;
  const durationMs = simulation.durationMs ?? Infinity;
  const endMs = Math.min(
    durationMs,
    Math.max(0, ...sending(diagram, simulation).map((p) => trafficWindow(p.shape).endMs)),
  );
  // Whether work piles up is judged in the last half of a simulation with its own ups and downs.
  const windowMs = plan.own ? fromMs : endMs / 2;
  const every = Math.min(SAMPLE_MS, steps(windowMs, endMs));
  const caughtUpMs = endMs + CATCH_UP_MS;

  /** All that was under way anywhere, and all that waited. */
  const underway: Amount[] = [];
  const waiting: Amount[] = [];
  /** Each component's counters when judging began, and now; and when each kind of loss was first seen. */
  const base = new Map<string, Counts>();
  const now = new Map<string, Counts>();
  const since = new Map<string, number>();
  /** What waited, each time it was read: for each group of a broker's readers, for anything else under "". */
  const waited = new Map<string, { node: string; group: string; all: Amount[] }>();
  let unknown = { node: "", count: 0 };

  const look = (at: number) => {
    const snapshot = engine.snapshot();
    const late = engine.timeoutLosses(callIds);
    const sent = dotsSent(diagram, simulation, at);
    const all = sent.reduce((sum, s) => sum + s.dots, 0);
    let left = engine.metrics().inSystem;
    let queued = 0;
    const missing: { node: string; count: number }[] = [];
    for (const { id, broker, into, ends: whose } of nodes) {
      const n = snapshot.nodes[id];
      if (!n) continue;
      // What nobody reads is kept.
      if (n.noConsumer) left -= n.backlog;
      const rejected = n.rejected ?? 0;
      const refused = Object.entries(n.rejectionReasons ?? {}).reduce(
        (sum, [reason, count]) => sum + (overLimit(reason) ? count : 0),
        0,
      );
      anyway ||= rejected - refused > 1e-6;
      const arrived =
        into.reduce((sum, e) => sum + (snapshot.edges[e.id]?.delivered ?? 0), 0) +
        sent.reduce((sum, s) => sum + (s.node === id ? s.dots : 0), 0);
      const dead = broker ? n.deadLettered + n.dropped : 0;
      const gone = broker ? dead : whose === "none" ? 0 : n.dropped + rejected;
      now.set(id, {
        arrived,
        refused,
        lost: broker ? 0 : anyway ? (late[id] ?? 0) : n.dropped,
        dead: anyway ? 0 : dead,
        gone,
        proof:
          whose === "some"
            ? (n.shedLost ?? 0)
            : !anyway
              ? gone
              : broker || whose === "none"
                ? 0
                : (late[id] ?? 0) + refused,
      });
      if (whose === "all" && !broker) missing.push({ node: id, count: arrived - n.processed - gone });
      if (fromMs && at <= fromMs) base.set(id, now.get(id)!);
      // A queue nobody reads, and one for dead letters, keeps what it gets at any traffic.
      const groups = !broker ? [""] : keepsDead.has(id) ? [] : (topology.groups.get(id) ?? []).map((g) => g.name);
      for (const group of groups) {
        const left = engine.measure(broker ? { node: id, field: "lag", group } : { node: id, field: "backlog" }) ?? 0;
        const key = JSON.stringify([id, group]);
        const place = waited.get(key);
        queued += left;
        if (place) place.all.push({ at, left, sent: all });
        else waited.set(key, { node: id, group, all: [{ at, left, sent: all }] });
      }
    }
    // Not finished, not counted as lost, and not under way either: whatever became of it, it's missing.
    const count = missing.reduce((sum, m) => sum + m.count, 0) - left;
    unknown = { ...missing.reduce((most, m) => (m.count > most.count ? m : most), { node: "", count: 0 }), count };
    underway.push({ at, left, sent: all });
    waiting.push({ at, left: queued, sent: all });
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

  let { time, done, waiting: paused } = run.state();
  /** When the simulation itself was over. */
  let overMs = Infinity;
  look(0);
  watch(0);
  outcomes?.judge(0, done);
  // When the simulation is over, what it sent goes on, until nothing is under way or the time for that is up.
  const over = () => done && (time >= overMs + PLAY_ON_MS || underway.at(-1)!.left < 1e-6);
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
      if (done) overMs = Math.min(overMs, time);
      watch(time);
    }
    look(time);
    yield;
  }

  const last = engine.snapshot();
  const scaling = Object.values(last.nodes).some((n) => n.fleet && n.fleet.desired > n.fleet.ready);
  const signs: Sign[] = [];
  /** Whether enough was lost for good because of the traffic. */
  let tooMuch = false;
  /** The component that lost most, or may have. */
  let most = { node: "", count: 0, total: 0 };
  /** What there still was when what was sent had had time to finish. */
  const afterwards = (all: readonly Amount[], ms = caughtUpMs) => (all.find((r) => r.at >= ms) ?? all.at(-1)!).left;
  let grew = false;
  for (const { node: id, group, all } of waited.values()) {
    const grown = growth(all, windowMs, endMs);
    grew ||= !!grown;
    // Or it stopped growing just before the end, but isn't gone after all that time either.
    if (!grown || (grown.on ? afterwards(all) : all.at(-1)!.left) <= FEW) continue;
    const { broker, brief } = nodes.find((n) => n.id === id)!;
    const threads = last.nodes[id]?.threads;
    const [edge, slots] = threads?.waitingOn[0] ?? ["", 0];
    const because = broker
      ? (topology.groups.get(id)?.find((g) => g.name === group)?.members ?? [])
      : threads && slots >= threads.slots / 2
        ? [ends.get(edge)!]
        : [];
    const count = Math.round(all.filter((r) => r.at <= endMs).at(-1)!.left * scale);
    signs.push({ node: id, what: "waiting", atMs: grown.atMs, count, because, ...(brief && { brief }) });
  }
  for (const { id, brief } of nodes) {
    const [n, b] = [now.get(id), base.get(id) ?? NOTHING];
    if (!n) continue;
    const arrived = n.arrived - b.arrived;
    if (n.gone > most.count) most = { node: id, count: n.gone, total: n.arrived };
    const proof = n.proof - b.proof;
    tooMuch ||= proof >= FEW && proof > LOST_SHARE * arrived;
    for (const what of LOSSES) {
      const count = n[what] - b[what];
      const share = count / Math.max(arrived, count);
      if (count < FEW || share <= LOST_SHARE) continue;
      const failed = (e: (typeof calls)[number]) =>
        e.from === id ? (last.edges[e.id]?.calls?.failed ?? 0) + (last.edges[e.id]?.calls?.timedOut ?? 0) : 0;
      const worstCall = calls.reduce((most, e) => (failed(e) > failed(most) ? e : most), calls[0]);
      signs.push({
        node: id,
        what,
        atMs: since.get(`${what} ${id}`) ?? 0,
        count: Math.round(count * scale),
        share,
        ...(what === "lost" && worstCall && failed(worstCall) && { because: [worstCall.to] }),
        ...(what === "lost" && (engine.timeoutLosses(callIds)[id] ?? 0) < n.lost / 2 && { failed: true as const }),
        ...(brief && { brief }),
      });
    }
  }
  // What was turned away and then tried again, and finished, was no loss.
  const proven = signs.filter((s) => s.what === "waiting" || tooMuch);
  // Which was first is known to a step, or to a reading where something waited. Of those at the same moment, one that
  // called another only followed it: trouble travels back to the caller. What is left gave way together.
  const earliest = Math.min(...proven.map((s) => s.atMs));
  const same = proven.filter((s) => s.atMs - earliest < (s.what === "waiting" ? every : 10));
  const firsts = same.filter((s) => !same.some((o) => o.node !== s.node && calledBy(s.node).has(o.node)));
  proven.sort((x, y) => Number(firsts.includes(y)) - Number(firsts.includes(x)) || x.atMs - y.atMs);
  const beside = [...new Set(firsts.map((s) => s.node))].filter((id) => id !== proven[0].node);
  if (beside.length) proven[0] = { ...proven[0], beside };
  const missed = outcomes?.missed() ?? [];
  const small = smallQuotas(diagram, simulation);
  const coarse = nodes.find(({ id }) => Object.keys(last.nodes[id]?.rejectionReasons ?? {}).some((r) => small.has(r)));
  const few = tooFew(diagram, simulation);
  const doubt =
    (coarse && { why: "coarse" as const, node: coarse.id }) ?? (outcomes ? outcomes.undecided() : unproven());
  // What did happen with each message a dot happened, however little another source sent.
  const happened = scale === 1 && few?.why !== "none" && !doubt && !!(outcomes ? missed : proven).length;
  const unsure = happened ? undefined : (few ?? doubt);
  return { signs: proven, missed, ...(unsure && { unsure }), scale, playedMs: overMs };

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
    if (proven.length) return outage ? { why: "outage" } : scaling ? { why: "scaling" } : undefined;
    if (most.count < 1e-6 && unknown.count > 1 + 1e-6) most = { ...unknown, total: underway.at(-1)!.sent };
    const { node, count, total } = most;
    if (count > 1e-6) {
      if (outage) return { why: "outage" };
      const real = { count: Math.max(1, Math.round(count * scale)), total: Math.round(total * scale) };
      if (anyway) return { why: "anyway", node, ...real };
      return {
        why: "lost",
        node,
        ...real,
        ...((count < FEW || count <= LOST_SHARE * total) && { few: true as const }),
      };
    }
    const spared = nodes.find(({ id }) => engine.fallbackCalls(id) > 1e-6);
    if (spared) return { why: "fallback", node: spared.id };
    // What a saved simulation sends comes to an end, so that all of it was finished is enough. Steady traffic goes on:
    // there, nothing may be waiting in the end, and what is under way may not have grown.
    const held = plan.own
      ? afterwards(waiting) <= FEW &&
        waiting.at(-1)!.left < 1e-6 &&
        isSteady(waiting, fromMs, endMs) &&
        isSteady(underway, fromMs, endMs, Math.sqrt)
      : !grew && underway.at(-1)!.left < 1e-6 && afterwards(waiting, Math.max(caughtUpMs, overMs)) <= FEW;
    return held ? undefined : { why: "rising" };
  }
}
