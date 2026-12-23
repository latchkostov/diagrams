import { faultTarget, type DrillPreset, type Fault } from "../model/faults";
import { faultActive, outageMembership } from "../model/faultRuntime";
import type { DiagramFile, Expectation } from "../model/types";

type Metric = Expectation["metric"];

/** One fault window of a run: what a timeline fault cost while it held and after its restore. */
export interface DrillWindow {
  fault: Fault;
  drill?: DrillPreset;
  startMs: number;
  /** When the timeline restored it; absent while it holds (to the end of the run). */
  endMs?: number;
  /** Messages lost anywhere, real units, from the fault until losses stopped (or now). */
  lost: number;
  /** Callers outside the fault whose calls into it were dropped, timed out or short-circuited. */
  callers: string[];
  /** The slowest source's p95 just before the fault, and over the fault (read at its restore), in ms. */
  p95Before: number;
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
  startDropped: number;
  callerBase: Record<string, number>;
  /** The faulted nodes, and what they had dropped before it. */
  hit: string[];
  hitBase: number;
  lastDropped: number;
  lastDropAt?: number;
  settled: boolean;
}

interface State {
  open: Open[];
  lastSample: number;
}

/**
 * Records each timeline fault window from the engine's own counters: deterministic, sampled every 500 ms, and
 * checkpointed with the run so a seek replays the same report.
 */
export function createDrillRecorder(
  diagram: DiagramFile,
  sources: readonly string[],
  read: (metric: Metric) => number | undefined,
  real: (sampled: number) => number,
) {
  let state: State = { open: [], lastSample: 0 };
  const dropped = () => {
    let sum = 0;
    for (const node of diagram.nodes) sum += read({ node: node.id, field: "dropped" }) ?? 0;
    return sum;
  };
  const p95 = () => Math.max(0, ...sources.map((node) => read({ node, field: "p95" }) ?? 0));
  const trouble = (node: string) =>
    (read({ node, field: "dropped" }) ?? 0) +
    (read({ node, field: "timedOut" }) ?? 0) +
    (read({ node, field: "shortCircuited" }) ?? 0);
  const affected = (fault: Fault): Set<string> => {
    if (fault.kind === "boundary")
      return new Set(
        [...outageMembership(diagram, [fault])].flatMap(([id, b]) => (b.id === fault.boundary ? [id] : [])),
      );
    if (fault.kind === "link") return new Set([diagram.edges.find((e) => e.id === fault.edge)?.to ?? ""]);
    return new Set([fault.node]);
  };
  const callersOf = (hit: Set<string>): string[] => {
    const callers = new Set<string>();
    for (const e of diagram.edges)
      if ((!e.relation || e.relation === "flow") && hit.has(e.to) && !hit.has(e.from)) callers.add(e.from);
    return [...callers];
  };
  const hitDropped = (hit: readonly string[]) =>
    hit.reduce((sum, node) => sum + (read({ node, field: "dropped" }) ?? 0), 0);
  // Drops inside the fault count against every caller sending into it; a caller's own counters name it alone.
  const affectedCallers = (open: Open) =>
    hitDropped(open.hit) > open.hitBase
      ? open.window.callers
      : open.window.callers.filter((id) => trouble(id) > open.callerBase[id]);
  const settle = (open: Open, now: number, final: boolean) => {
    const total = dropped();
    if (total > open.lastDropped) open.lastDropAt = now;
    open.lastDropped = total;
    open.window.lost = real(total - open.startDropped);
    const end = open.window.endMs;
    if (end === undefined) {
      if (final) {
        open.window.p95During = p95();
        open.window.callers = affectedCallers(open);
      }
      return;
    }
    const stoppedAt = Math.max(end, open.lastDropAt ?? end);
    if (now - stoppedAt >= RECOVERY_QUIET_MS || final) {
      open.window.recoveredMs = now - stoppedAt >= RECOVERY_QUIET_MS ? stoppedAt - end : null;
      open.window.callers = affectedCallers(open);
      open.settled = true;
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
        if (held) return;
        const hit = affected(fault);
        const callers = callersOf(hit);
        const total = dropped();
        state.open.push({
          key,
          window: { fault, drill, startMs: now, lost: 0, callers, p95Before: p95() },
          startDropped: total,
          lastDropped: total,
          callerBase: Object.fromEntries(callers.map((id) => [id, trouble(id)])),
          hit: [...hit],
          hitBase: hitDropped([...hit]),
          settled: false,
        });
      } else if (held) {
        held.window.endMs = now;
        held.window.p95During = p95();
        settle(held, now, false);
      }
    },
    /** Call after each tick; reads the engine at most every 500 ms of simulation time, and always at the end. */
    sample(now: number, done: boolean) {
      if (!done && now - state.lastSample < SAMPLE_MS) return;
      state.lastSample = now;
      for (const open of state.open) if (!open.settled) settle(open, now, done);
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
