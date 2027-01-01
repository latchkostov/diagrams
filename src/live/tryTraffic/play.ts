import "../../sim/cache/cacheRuntime";
import "../../sim/scalingRuntime";
import { isMonitoring } from "../../model/outageEligibility";
import { QUOTA_UNITS } from "../../model/admission";
import { faultActive, faultTopology } from "../../model/faultRuntime";
import type { DiagramFile, Simulation } from "../../model/types";
import { SOURCE_VOLUME_CAP } from "../../sim/engine";
import { resolveNodeProps } from "../../sim/defaults";
import { startWork } from "../../sim/headless";
import { autoScale, peakRate } from "../../sim/scale";
import { createSimulationRun, sentBy, trafficWindow } from "../../sim/simulation";
import { brokerRole, compileTopology } from "../../sim/topology";
import { resolveMultiplier, resolveScale } from "../../sim/units";
import { stencilRole } from "../../stencils/roles";
import { runSeed } from "../../checks/runSeed";
import { DEFAULT_SEED } from "../storm";
import { growthOf, steps, type Waiting } from "./growth";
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
/** The most messages a run may make, copies, retries and loops included. Above it, each dot stands for more messages. */
const WORK = 250_000;
/** What each source sends should come to so many dots, and has to come to half of that, or to every message it has. */
const DOTS = 200;
const LEAST_DOTS = DOTS / 2;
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

/** Real messages each source sends of each type while the simulation lasts. Only those that send any. */
function sending(diagram: DiagramFile, { traffic, timeline = [], durationMs = Infinity, multipliers }: Simulation) {
  const nodes = new Set(diagram.nodes.map((n) => n.id));
  const sources = new Map<string, { node: string; messages: number }>();
  const add = (node: string, type: string | undefined, messages: number) => {
    if (!nodes.has(node) || !(messages > 0)) return;
    const key = JSON.stringify([node, type]);
    const at = sources.get(key) ?? { node, messages: 0 };
    sources.set(key, { node, messages: at.messages + messages * resolveMultiplier(multipliers?.traffic) });
  };
  for (const { node, messageType, shape } of traffic) add(node, messageType, sentBy(shape, durationMs));
  for (const { atMs, action } of timeline)
    if (action.do === "inject") add(action.node, action.messageType, atMs <= durationMs ? action.count : 0);
  return [...sources.values()];
}

/** Why a simulation can't show that it holds: too few dots stand for what one of its sources sends. */
function tooFew(diagram: DiagramFile, simulation: Simulation): Unsure | undefined {
  const scale = resolveScale(simulation.scale);
  const dots = sending(diagram, simulation).map(({ node, messages }) => ({ node, dots: messages / scale + 1e-9 }));
  if (!dots.some((s) => s.dots >= 1)) return { why: "none" };
  const few = dots.find((s) => s.dots < (scale > 1 ? LEAST_DOTS : 1));
  return few && { why: "few", node: few.node };
}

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
  const usual =
    own && base.scale === undefined ? autoScale({ ...sim, scale: undefined }, diagram) : resolveScale(base.scale);
  const sent = sending(diagram, sim).map((s) => s.messages);
  // Small enough to show the smallest source, and big enough for the budget. What can't have both is unsure (tooFew).
  const fine = Math.min(usual, ...sent.map((messages) => messages / DOTS));
  const least = Math.max(
    startWork(diagram, { ...sim, scale: 1 }) / WORK,
    sent.reduce((sum, messages) => sum + messages, 0) / SOURCE_VOLUME_CAP,
  );
  // Other luck comes with smaller dots: what only the size of a dot decided shows as a difference.
  return { ...sim, scale: Math.max(1, least, run ? Math.min(fine, Math.round(usual / 4)) : fine) };
}

/** Why a component turned something away: one of its own limits. Not a request it has no route for, or can't read. */
const overLimit = (reason: string) =>
  reason === "concurrency" || reason.startsWith("shed: ") || QUOTA_UNITS.some((unit) => reason.endsWith(`: ${unit}`));

/** What the simulation itself takes down, slows or changes, and from when. */
function changes(diagram: DiagramFile, { setup, timeline = [] }: Simulation): ReadonlyMap<string, number> {
  const from = new Map<string, number>();
  const add = (node: string, atMs: number) => from.set(node, Math.min(atMs, from.get(node) ?? Infinity));
  for (const [node, status] of Object.entries(setup?.status ?? {})) if (status !== "up") add(node, 0);
  for (const { atMs, action } of timeline) {
    if (action.do === "props" || (action.do === "status" && action.status !== "up")) add(action.node, atMs);
    if (action.do !== "fault" || !faultActive(action.fault)) continue;
    const { fault } = action;
    if (fault.kind === "link") for (const e of diagram.edges) if (e.id === fault.edge) add(e.from, atMs);
    if (fault.kind === "boundary") {
      const { members, ranges } = faultTopology(diagram);
      const { start, end } = ranges.get(fault.boundary) ?? { start: 0, end: 0 };
      for (const node of members.slice(start, end)) add(node, atMs);
    } else if ("node" in fault) add(fault.node, atMs);
  }
  return from;
}

type Loss = "refused" | "lost" | "dead";
const LOSSES: readonly Loss[] = ["refused", "lost", "dead"];
/** A component's counters, in dots. */
type Counts = Record<Loss | "handled" | "delivered" | "present", number>;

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
  const few = tooFew(diagram, simulation);
  const topology = compileTopology(diagram);
  const nodes = diagram.nodes.flatMap((n) => {
    const role = stencilRole(n.stencil);
    if (role === "none" || isMonitoring(n.stencil)) return [];
    const { latencyMs } = resolveNodeProps(diagram, n, simulation.setup?.props?.[n.id] ?? {});
    const brief = role === "processor" && latencyMs > 0 && latencyMs < BRIEF_MS;
    return [{ id: n.id, broker: brokerRole(role), brief, into: topology.edges.filter((e) => e.to === n.id) }];
  });
  const out = (id: string) => (topology.outgoing.get(id) ?? []).filter((e) => !e.deny && !e.dlq);
  const ends = new Map(topology.edges.map((e) => [e.id, e.to]));
  const keepsDead = new Set(topology.edges.filter((e) => e.dlq).map((e) => e.to));
  const calls = topology.edges.filter((e) => e.sync);
  const callIds = new Set(calls.map((e) => e.id));
  /** What the simulation loses on purpose: it takes a component down, or makes it fail. */
  const planned = new Map<string, number>();
  const run = createSimulationRun(diagram, simulation, {
    messageBudget: { remaining: WORK },
    onLoss({ intentional, node, dots }) {
      if (intentional) planned.set(node, (planned.get(node) ?? 0) + dots);
    },
  });
  run.setTraceActions(false);
  const { engine } = run;
  const { fromMs } = plan;
  // Whether work piles up is judged while something is sent, and only in the last half of a simulation with its own ups
  // and downs. The rest of it plays all the same: what is still on its way can be lost or turned away.
  const sentMs = Math.max(
    0,
    ...simulation.traffic.map((p) => trafficWindow(p.shape).endMs),
    ...(simulation.timeline ?? []).flatMap(({ atMs, action }) =>
      action.do === "inject" ? [atMs + (action.spreadMs ?? 0)] : [],
    ),
  );
  const endMs = Math.min(simulation.durationMs ?? Infinity, sentMs);
  const windowMs = plan.own ? fromMs : endMs / 2;
  const every = Math.min(SAMPLE_MS, steps(windowMs, endMs));
  const seen = new Map<string, Seen>();
  const missed = new Map<string, Missed>();

  const look = (at: number) => {
    const snapshot = engine.snapshot();
    const late = engine.timeoutLosses(callIds);
    /** Whether calls of this one came back too late, or were turned away: then its failures are the traffic's doing. */
    const overrun = (id: string) =>
      !!snapshot.nodes[id]?.rejected ||
      out(id).some((e) => !!snapshot.edges[e.id]?.calls?.timedOut || !!snapshot.nodes[e.to]?.rejected);
    for (const { id, broker, into } of nodes) {
      const n = snapshot.nodes[id];
      if (!n) continue;
      const now: Counts = {
        refused: Object.entries(n.rejectionReasons ?? {}).reduce(
          (sum, [reason, count]) => sum + (overLimit(reason) ? count : 0),
          0,
        ),
        lost: late[id] ?? 0,
        // Messages that run out of deliveries because their reader fails at random do so at any traffic.
        dead:
          broker && out(id).some((e) => overrun(e.to))
            ? n.deadLettered + Math.max(0, n.dropped - (planned.get(id) ?? 0))
            : 0,
        handled: n.processed,
        delivered: into.reduce((sum, e) => sum + (snapshot.edges[e.id]?.delivered ?? 0), 0),
        // A broker has handled a message once it keeps it.
        present: broker ? 0 : n.backlog + n.inFlight,
      };
      let s = seen.get(id);
      if (!s) seen.set(id, (s = { base: now, now, since: {}, waited: new Map() }));
      if (at <= fromMs) s.base = now;
      s.now = now;
      for (const what of LOSSES) if (now[what] > 1e-6) s.since[what] ??= at;
      // A queue nobody reads, and one for dead letters, keeps what it gets at any traffic.
      const groups = !broker ? [""] : keepsDead.has(id) ? [] : (topology.groups.get(id) ?? []).map((g) => g.name);
      for (const group of groups) {
        const waiting =
          engine.measure(broker ? { node: id, field: "lag", group } : { node: id, field: "backlog" }) ?? 0;
        const list = s.waited.get(group);
        if (list) list.push({ at, waiting, handled: n.processed });
        else s.waited.set(group, [{ at, waiting, handled: n.processed }]);
      }
    }
  };

  const expectations = simulation.expectations ?? [];
  let state = run.state();
  const failed = () => {
    for (const { id, label, status } of state.expectations) {
      if (status !== "fail" || missed.has(id)) continue;
      const e = expectations.find((e) => e.id === id)!;
      missed.set(id, {
        label,
        atMs: state.time,
        ...("node" in e.metric && { node: e.metric.node }),
        ...(needsTraffic(e) && { more: true }),
      });
    }
  };
  look(0);
  failed();
  while (!state.done) {
    if (outOfTime()) return undefined;
    if (state.waiting) run.resume();
    else run.step(state.time < endMs ? every : SAMPLE_MS);
    state = run.state();
    look(state.time);
    failed();
    yield;
  }

  const last = engine.snapshot();
  const scale = state.scale ?? 1;
  const changed = changes(diagram, simulation);
  /**
   * What the simulation itself had changed by then, here or at whoever this one waits for. What came after that isn't
   * known to be the traffic's doing.
   */
  const changedBy = (starts: readonly string[], atMs: number) => {
    const behind = new Set(starts);
    for (const id of behind) {
      if ((changed.get(id) ?? Infinity) <= atMs) return id;
      for (const e of out(id)) if (e.sync) behind.add(e.to);
    }
    return undefined;
  };
  const signs: Sign[] = [];
  const unsure: Unsure[] = [];
  const add = (sign: Sign, starts: readonly string[]) => {
    const node = changedBy(starts, sign.atMs);
    if (node === undefined) signs.push(sign);
    else unsure.push({ why: "outage", node });
  };
  for (const { id, broker, brief } of nodes) {
    const s = seen.get(id);
    if (!s) continue;
    for (const [group, readings] of s.waited) {
      const growth = growthOf(readings, windowMs, endMs);
      if (!growth) continue;
      const readers = topology.groups.get(id)?.find((g) => g.name === group)?.members ?? [];
      if (!growth.whole) {
        unsure.push({ why: "rising", node: id });
        continue;
      }
      const threads = last.nodes[id]?.threads;
      const [edge, slots] = threads?.waitingOn[0] ?? ["", 0];
      const because = broker ? readers : threads && slots >= threads.slots / 2 ? [ends.get(edge)!] : [];
      const { atMs, waiting } = growth;
      add(
        { node: id, what: "waiting", atMs, count: Math.round(waiting * scale), because, ...(brief && { brief }) },
        broker ? readers : [id],
      );
    }
    const since = (key: keyof Counts) => s.now[key] - s.base[key];
    for (const what of LOSSES) {
      const count = since(what);
      // All that came in meanwhile, finished or not. Traffic that starts here came along no connection.
      const arrived = Math.max(since("delivered"), since("handled") + (broker ? 0 : count) + since("present"), count);
      const share = count / arrived;
      if (count < FEW || share <= LOST_SHARE) continue;
      const waitedFor =
        what === "lost"
          ? calls
              .map((e) => ({ to: e.to, lost: engine.timeoutLosses(new Set([e.id]))[id] ?? 0 }))
              .reduce((most, e) => (e.lost > most.lost ? e : most), { to: "", lost: 0 })
          : undefined;
      add(
        {
          node: id,
          what,
          atMs: s.since[what]!,
          count: Math.round(count * scale),
          share,
          ...(waitedFor?.to && { because: [waitedFor.to] }),
          ...(brief && { brief }),
        },
        broker ? [id, ...out(id).map((e) => e.to)] : [id],
      );
    }
  }
  const downstream = (from: string, to: string) => out(from).some((e) => e.to === to);
  // Of two at the same moment, the one the other calls comes first: trouble travels back to the caller.
  signs.sort((x, y) => x.atMs - y.atMs || (downstream(x.node, y.node) ? 1 : downstream(y.node, x.node) ? -1 : 0));
  const judged = new Set(plan.judged);
  const failures = [...missed].filter(([id]) => judged.has(id)).map(([, m]) => m);
  return {
    signs,
    missed: failures,
    unsure: doubt(),
    scale,
    playedMs: state.time,
  };

  /** What keeps this run from saying yes or no, if anything does. */
  function doubt(): Unsure | undefined {
    if (judged.size) {
      const open = state.expectations.flatMap(({ id, label, status }): Unsure[] => {
        if (!judged.has(id)) return [];
        const { metric } = expectations.find((e) => e.id === id)!;
        // A response time of 0 ms with no request finished isn't a good one.
        const timed = "node" in metric && (metric.field === "p95" || metric.field === "p50");
        if (timed && status !== "pending" && !last.nodes[metric.node]?.latency?.samples)
          return [{ why: "unfinished", label }];
        return status === "pending" ? [{ why: "pending", label }] : [];
      });
      // One that wasn't met decides, whatever the others say.
      const unfinished = new Set(open.flatMap((u) => ("label" in u ? [u.label] : [])));
      // (But not when it is short of something that was hardly played.)
      if (failures.some((m) => !unfinished.has(m.label) && !(few && m.more))) return undefined;
      return few ?? open[0];
    }
    if (!signs.length) return unsure[0] ?? few;
    return Object.values(last.nodes).some((n) => n.fleet && n.fleet.desired > n.fleet.ready)
      ? { why: "scaling" }
      : undefined;
  }
}
