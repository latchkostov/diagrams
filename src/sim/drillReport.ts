import { faultTarget, type DrillPreset, type Fault } from "../model/faults";
import { faultActive, outageMembership } from "../model/faultRuntime";
import type { DiagramFile } from "../model/types";
import type { SimEngine } from "./types";

/** One fault window of a run: what a timeline fault cost while it held and after its restore. */
export interface DrillWindow {
  /** The fault as last set (a slowdown or failure rate changed mid-window keeps one window). */
  fault: Fault;
  drill?: DrillPreset;
  startMs: number;
  /** When the timeline restored it; absent while it holds (to the end of the run). */
  endMs?: number;
  /** Messages lost anywhere (drops and shed work), real units, from the fault until losses stopped (or the end). */
  lost: number;
  /** Callers sending into the fault whose messages it lost, or whose own calls timed out or were short-circuited. */
  callers: string[];
  /** The slowest source's p95 just before the fault and since its last change (read at the restore), in ms; absent without a reading. */
  p95Before?: number;
  p95During?: number;
  /** How long after the restore messages kept dropping; absent until known, null when still dropping at the end. */
  recoveredMs?: number | null;
}

/** Losses that pause this long after a restore count as stopped. */
export const RECOVERY_QUIET_MS = 2000;
const SAMPLE_MS = 500;

interface Open {
  window: DrillWindow;
  key: string;
  startLost: number;
  lastLost: number;
  lastDropAt?: number;
  /** Working state, dropped once the window settles so checkpoints stay small. */
  scratch?: { hit: string[]; hitBase: number; callerBase: Record<string, number> };
}

interface State {
  open: Open[];
  lastSample: number;
}

type Engine = Pick<SimEngine, "measure" | "lostTotal">;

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
  const read = (node: string, field: "dropped" | "timedOut" | "shortCircuited" | "p95") =>
    engine.measure({ node, field }) ?? 0;
  // Zero means no request finished (no sync calls, before p3-w1, or a total outage): no reading.
  const p95 = () => Math.max(0, ...sources.map((node) => read(node, "p95"))) || undefined;
  const trouble = (node: string) => read(node, "dropped") + read(node, "timedOut") + read(node, "shortCircuited");
  const hitDropped = (hit: readonly string[]) => hit.reduce((sum, node) => sum + read(node, "dropped"), 0);
  const flow = diagram.edges.filter((e) => !e.relation || e.relation === "flow");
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
    return hitDropped(scratch.hit) > scratch.hitBase
      ? open.window.callers
      : open.window.callers.filter((id) => trouble(id) > scratch.callerBase[id]);
  };
  const settle = (open: Open, now: number, total: number, final: boolean) => {
    if (total > open.lastLost) open.lastDropAt = now;
    open.lastLost = total;
    open.window.lost = real(total - open.startLost);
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
    if (quiet >= RECOVERY_QUIET_MS || final) {
      open.window.recoveredMs = stoppedAt === end || quiet >= 2 * SAMPLE_MS ? stoppedAt - end : null;
      open.window.callers = affectedCallers(open);
      open.scratch = undefined;
    }
  };

  return {
    reset() {
      state = { open: [], lastSample: 0 };
    },
    /** Call before the engine applies a timeline fault, so the window's baseline is the moment before it. */
    fault(fault: Fault, drill: DrillPreset | undefined, now: number) {
      if (fault.kind === "purge") return;
      const key = `${fault.kind}:${faultTarget(fault)}`;
      const held = state.open.find((o) => o.key === key && o.window.endMs === undefined);
      if (faultActive(fault)) {
        if (held) {
          held.window.fault = fault;
          return;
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
      if (!done && now - state.lastSample < SAMPLE_MS) return;
      state.lastSample = now;
      const pending = state.open.filter((o) => o.scratch);
      if (!pending.length) return;
      const total = engine.lostTotal();
      for (const open of pending) settle(open, now, total, done);
    },
    report(): DrillWindow[] {
      return state.open.map((o) => ({ ...o.window, callers: [...o.window.callers] }));
    },
    checkpoint: (): State => structuredClone(state),
    restore(saved: State) {
      state = structuredClone(saved);
    },
  };
}
