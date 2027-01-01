import { faultTarget, type DrillPreset, type Fault } from "../model/faults";
import { faultActive, outageMembership } from "../model/faultRuntime";
import type { DiagramFile } from "../model/types";
import { ownFailures } from "../model/deploy";
import { revisionAtLeast } from "../model/revisions";
import { JOINS } from "./joins";
import { follow, type Judged } from "./rollout";
import type { EdgeSimProps, SimEngine } from "./types";

/** One fault window of a run: what a timeline fault cost while it held and after its restore. */
export interface DrillWindow {
  /** The fault as last set (a slowdown or failure rate changed mid-window keeps one window). */
  fault: Fault;
  drill?: DrillPreset;
  startMs: number;
  /** When the timeline restored it; absent while it holds (to the end of the run). */
  endMs?: number;
  /**
   * Messages lost anywhere (drops and shed work), real units, from the fault until losses stopped (or the end). Work
   * dropped under a call its caller then answered from a fallback isn't lost.
   */
  lost: number;
  /** Callers sending into the fault whose messages it lost, or whose own calls timed out, were short-circuited or were
   * answered from a fallback. */
  callers: string[];
  /**
   * Callers that kept answering from a fallback, and how many requests each completed degraded (real units), until
   * neither losses nor fallback answers continued. Absent when none did.
   */
  fallback?: { node: string; requests: number }[];
  /** The slowest source's p95 just before the fault and since its last change (read at the restore), in ms; absent without a reading. */
  p95Before?: number;
  p95During?: number;
  /** For a deployment: what became of the new version. The window ends when it is out and fine, or undone. */
  deploy?: DeployOutcome;
  /** How long after the restore messages kept dropping; absent until known, null when still dropping at the end. */
  recoveredMs?: number | null;
}

/** A deployment's story: requests in real units, times on the simulation's clock. */
export interface DeployOutcome extends Judged {
  /** Requests the new version handled, and how many of those failed there. */
  served: number;
  failed: number;
  /** Requests the component failed while it lasted: by either version, or because nothing was running. */
  failedAll: number;
  /** When its errors passed the limit, and when the old version had everything again. */
  noticedMs?: number;
  undoneMs?: number;
  /** When the new version was fully out and watched. */
  outMs?: number;
  /** Another version went out over it, which ended its window. */
  replaced?: true;
  /**
   * Messages lost meanwhile that those failures don't explain, by component, most first: real units. A request that
   * fails also counts as lost for each caller waiting for it, so of a caller's losses only what is over them is here.
   * `gaveUp`: how many of them because the answer didn't come in time (see `tally`).
   */
  elsewhere?: { node: string; lost: number; gaveUp?: number }[];
}

/** Losses that pause this long after a restore count as stopped. */
export const RECOVERY_QUIET_MS = 2000;
const SAMPLE_MS = 500;

/** A caller's fallback answers and degraded requests when the fault began, and its answers when last read (dots). */
interface FallbackBase {
  node: string;
  calls: number;
  degraded: number;
  last: number;
}

interface Open {
  window: DrillWindow;
  key: string;
  startLost: number;
  lastLost: number;
  lastDropAt?: number;
  lastFallbackAt?: number;
  /** Working state, dropped once the window settles so checkpoints stay small. */
  scratch?: {
    hit: string[];
    hitBase: number;
    callerBase: Record<string, number>;
    /** As `hitBase`, for callers that joined the run since: nothing that was lost before is theirs. */
    joinedBase?: Record<string, number>;
    /** For a deployment: the losses when it began. */
    before?: Tally;
    fallback?: FallbackBase[];
  };
}

/** Losses so far around one component, in dots. */
interface Tally {
  /** By component; `timedOut`: those that began with a timeout on the way to this one. */
  lost: Record<string, number>;
  timedOut: Record<string, number>;
  /** Requests refused on the way because too many were waiting or being handled already. */
  refused: number;
  /** By connection on the way. */
  calls: Record<string, { failed: number; timedOut: number; shortCircuited: number }>;
}

interface State {
  open: Open[];
  lastSample: number;
}

type Engine = Pick<SimEngine, "measure" | "lostTotal" | "fallbackCalls" | "deployment" | "timeoutLosses" | "snapshot">;

/**
 * Records each timeline fault window from the engine's own counters: deterministic, sampled every 500 ms of
 * simulation time, and checkpointed with the run so a seek replays the same report. Windows share one loss
 * counter, so overlapping faults each count the losses of both.
 */
export function createDrillRecorder(
  diagram: DiagramFile,
  sources: readonly string[],
  engine: Engine,
  real: (sampled: number) => number,
) {
  let state: State = { open: [], lastSample: 0 };
  const read = (node: string, field: "dropped" | "failed" | "timedOut" | "shortCircuited" | "degraded" | "p95") =>
    engine.measure({ node, field }) ?? 0;
  // Zero means no request finished (no sync calls, before p3-w1, or a total outage): no reading.
  const p95 = () => Math.max(0, ...sources.map((node) => read(node, "p95"))) || undefined;
  const trouble = (node: string) =>
    read(node, "dropped") + read(node, "timedOut") + read(node, "shortCircuited") + engine.fallbackCalls(node);
  const hitDropped = (hit: readonly string[]) => hit.reduce((sum, node) => sum + read(node, "dropped"), 0);
  const readFlow = () => diagram.edges.filter((e) => !e.relation || e.relation === "flow");
  let flow = readFlow();
  const readFallback = () => [
    ...new Set(flow.filter((e) => (e.props as EdgeSimProps | undefined)?.caller?.fallback).map((e) => e.from)),
  ];
  let withFallback = readFallback();
  const answered = (open: Open, now: number) => {
    const answers = open.scratch!.fallback?.filter((base) => {
      const calls = engine.fallbackCalls(base.node);
      if (calls > base.last) open.lastFallbackAt = now;
      base.last = calls;
      return calls > base.calls;
    });
    if (answers?.length)
      open.window.fallback = answers.map(({ node, degraded }) => ({
        node,
        requests: real(read(node, "degraded") - degraded),
      }));
  };
  const target = (fault: Fault): { hit: string[]; callers: string[] } => {
    if (fault.kind === "link") {
      const edge = diagram.edges.find((e) => e.id === fault.edge);
      return edge ? { hit: [edge.to], callers: [edge.from] } : { hit: [], callers: [] };
    }
    const hit =
      fault.kind === "boundary"
        ? new Set([...outageMembership(diagram, [fault])].flatMap(([id, b]) => (b.id === fault.boundary ? [id] : [])))
        : new Set([fault.node]);
    const callers = new Set<string>();
    for (const e of flow) if (hit.has(e.to) && !hit.has(e.from)) callers.add(e.from);
    return { hit: [...hit], callers: [...callers] };
  };
  const affectedCallers = (open: Open) => {
    const scratch = open.scratch!;
    // Losses inside the fault count against every caller sending into it; a caller's own counters name it alone.
    const dropped = hitDropped(scratch.hit);
    return open.window.callers.filter(
      (id) => dropped > (scratch.joinedBase?.[id] ?? scratch.hitBase) || trouble(id) > scratch.callerBase[id],
    );
  };
  /** Everything that waits for the component's answer, however far up, and the calls it waits on. */
  const waitingFor = (node: string) => {
    const waiting = new Set([node]);
    const way = new Set<string>();
    // Before p3-w1 no caller waits.
    if (revisionAtLeast(diagram.planning?.revision, "p3-w1"))
      for (const id of waiting)
        for (const e of flow)
          if (e.to === id && e.kind === "sync") {
            waiting.add(e.from);
            way.add(e.id);
          }
    return { waiting, way };
  };
  /** Read when a deployment begins and when it ends: a slow version shows in what its callers gave up on, not at it. */
  const tally = (node: string): Tally => {
    const { waiting, way } = waitingFor(node);
    const { nodes, edges } = engine.snapshot();
    return {
      lost: Object.fromEntries(diagram.nodes.map(({ id }) => [id, engine.lostTotal(id)])),
      timedOut: engine.timeoutLosses(way),
      refused: [...waiting].reduce(
        (sum, id) => sum + (nodes[id]?.shed ?? 0) + (nodes[id]?.rejectionReasons?.concurrency ?? 0),
        0,
      ),
      calls: Object.fromEntries(
        [...way].map((id) => {
          const { failed = 0, timedOut = 0, shortCircuited = 0 } = edges[id]?.calls ?? {};
          return [id, { failed, timedOut, shortCircuited }];
        }),
      ),
    };
  };
  /** What a deployment's own failures don't explain, once: at its end. */
  const elsewhere = ({ window: { fault, deploy }, scratch }: Open) => {
    const before = scratch!.before;
    if (fault.kind !== "deploy" || !deploy || !before) return;
    scratch!.before = undefined;
    const { waiting } = waitingFor(fault.node);
    const after = tally(fault.node);
    let refused = real(after.refused - before.refused);
    // A breaker's refusals count too, unless what opened it was mostly failures that aren't the version's.
    const its = refused + ownFailures(fault, deploy);
    for (const [id, call] of Object.entries(after.calls)) {
      // What joined meanwhile had nothing yet when the fault began.
      const from = before.calls[id] ?? { failed: 0, timedOut: 0, shortCircuited: 0 };
      const timedOut = real(call.timedOut - from.timedOut);
      const short = real(call.shortCircuited - from.shortCircuited);
      if (real(call.failed - from.failed) - timedOut - short <= timedOut + its) refused += short;
    }
    const more = diagram.nodes
      .map(({ id }) => {
        const lost = real(after.lost[id] - (before.lost[id] ?? 0)) - (waiting.has(id) ? deploy.failedAll : 0);
        const gaveUp = Math.min(lost, real(after.timedOut[id] - (before.timedOut[id] ?? 0)) + refused);
        return { node: id, lost, ...(waiting.has(id) && id !== fault.node && gaveUp >= 0.5 && { gaveUp }) };
      })
      .filter(({ lost }) => lost >= 0.5)
      .sort((a, b) => b.lost - a.lost);
    if (more.length) deploy.elsewhere = more;
  };
  /** A deployment that ended on this tick: its numbers are read now, not at the next sample. */
  const ending = ({ scratch, window: { fault, startMs, endMs } }: Open) => {
    if (!scratch || endMs !== undefined || fault.kind !== "deploy") return false;
    const r = engine.deployment(fault.node);
    return r?.endedAt !== undefined && !r.bad && r.startedAt === startMs;
  };
  const settle = (open: Open, now: number, total: number, final: boolean) => {
    const { fault } = open.window;
    // A deployment ends by itself, so its window does too: when it is undone, or out and fine.
    if (fault.kind === "deploy") follow(open.window, engine.deployment(fault.node), real, p95);
    if (final || open.window.endMs !== undefined) elsewhere(open);
    if (total > open.lastLost) open.lastDropAt = now;
    open.lastLost = total;
    open.window.lost = real(Math.max(0, total - open.startLost));
    answered(open, now);
    const end = open.window.endMs;
    if (end === undefined) {
      if (final) {
        open.window.p95During = p95();
        open.window.callers = affectedCallers(open);
        open.scratch = undefined;
      }
      return;
    }
    const stoppedAt = Math.max(end, open.lastDropAt ?? end);
    const quiet = now - stoppedAt;
    // A run that ends drains first, so losses quiet for a second before its end had stopped too.
    // A breaker can stay open after the restore, so fallback answers are counted until they pause as long.
    if (now - Math.max(stoppedAt, open.lastFallbackAt ?? 0) >= RECOVERY_QUIET_MS || final) {
      open.window.recoveredMs = quiet >= 2 * SAMPLE_MS ? stoppedAt - end : null;
      open.window.callers = affectedCallers(open);
      open.scratch = undefined;
    }
  };

  const fallbackBase = (node: string): FallbackBase => {
    const calls = engine.fallbackCalls(node);
    return { node, calls, degraded: read(node, "degraded"), last: calls };
  };

  return {
    /**
     * Something joined the run, or a checkpoint from before it is about to be restored: this is its diagram now. Call it
     * after the engine has it. Whoever joined counts in the windows that are open, from nothing.
     */
    extend(next: DiagramFile) {
      if (!JOINS) return;
      diagram = next;
      flow = readFlow();
      withFallback = readFallback();
      for (const { window, scratch } of state.open) {
        if (!scratch) continue;
        ({ hit: scratch.hit, callers: window.callers } = target(window.fault));
        for (const id of window.callers)
          if (!(id in scratch.callerBase)) {
            scratch.callerBase[id] = trouble(id);
            (scratch.joinedBase ??= {})[id] = hitDropped(scratch.hit);
          }
        if (withFallback.length)
          scratch.fallback = withFallback.map(
            (node) => scratch.fallback?.find((base) => base.node === node) ?? fallbackBase(node),
          );
      }
    },
    reset() {
      state = { open: [], lastSample: 0 };
    },
    /** Call before the engine applies a timeline fault, so the window's baseline is the moment before it. */
    fault(fault: Fault, drill: DrillPreset | undefined, now: number) {
      // Rolling back by hand ends a deployment's window once the old version has everything again (follow).
      if (fault.kind === "purge" || (fault.kind === "deploy" && !faultActive(fault))) return;
      const key = `${fault.kind}:${faultTarget(fault)}`;
      // What is lost from here on is this fault's: a deployment that is over is done losing, or nobody can tell.
      if (faultActive(fault))
        for (const over of state.open)
          if (over.scratch && over.window.deploy && over.window.endMs !== undefined) {
            settle(over, now, engine.lostTotal(), true);
            over.window.recoveredMs ??= undefined;
          }
      const held = state.open.find((o) => o.key === key && o.window.endMs === undefined);
      if (faultActive(fault)) {
        if (held) {
          if (fault.kind !== "deploy") {
            held.window.fault = fault;
            return;
          }
          // Another version over the first: a story of its own, which ends the first one's here.
          settle(held, now, engine.lostTotal(), false);
          held.window.endMs = now;
          held.window.p95During = p95();
          held.window.callers = affectedCallers(held);
          if (held.window.deploy) held.window.deploy.replaced = true;
          elsewhere(held);
          held.scratch = undefined;
        }
        const { hit, callers } = target(fault);
        const total = engine.lostTotal();
        state.open.push({
          key,
          window: { fault, drill, startMs: now, lost: 0, callers, p95Before: p95() },
          startLost: total,
          lastLost: total,
          scratch: {
            hit,
            hitBase: hitDropped(hit),
            callerBase: Object.fromEntries(callers.map((id) => [id, trouble(id)])),
            ...(fault.kind === "deploy" && { before: tally(fault.node) }),
            ...(withFallback.length && {
              fallback: withFallback.map(fallbackBase),
            }),
          },
        });
      } else if (held) {
        held.window.endMs = now;
        held.window.p95During = p95();
        settle(held, now, engine.lostTotal(), false);
      }
    },
    /** Call after each tick; reads the engine at most every 500 ms of simulation time, and always at the end. */
    sample(now: number, done: boolean) {
      const due = done || now - state.lastSample >= SAMPLE_MS;
      if (due) state.lastSample = now;
      else if (!state.open.some(ending)) return;
      const pending = state.open.filter((o) => o.scratch);
      if (!pending.length) return;
      const total = engine.lostTotal();
      for (const open of pending) settle(open, now, total, done);
    },
    report(): DrillWindow[] {
      return state.open.map((o) => ({
        ...o.window,
        callers: [...o.window.callers],
        ...(o.window.fallback && { fallback: o.window.fallback.map((f) => ({ ...f })) }),
      }));
    },
    checkpoint: (): State => structuredClone(state),
    restore(saved: State) {
      state = structuredClone(saved);
    },
  };
}
