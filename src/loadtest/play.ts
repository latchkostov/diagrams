import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, Simulation } from "../model/types";
import { advanceHeadless, createHeadlessRun, startWork } from "../sim/headless";
import { WorkBudgetError } from "../sim/engine";
import { HARD_MS, WALL_MS } from "./limits";

// The planned side: the simulation played to its end, as Live plays it, and what its clients saw.

export interface Played {
  /** False for a diagram with an older model, which doesn't record how long a client waits. */
  timed: boolean;
  /** By source node: response times of its calls, errors and timeouts included, as k6 counts them too. */
  sources: Record<string, { p50: number; p95: number }>;
  /** By node: how much of a request's time there was waiting for a free place, not work. */
  waits: Record<string, number>;
  /** By connection: calls sent, and those that failed or took too long. Absent where the file is too old to count calls. */
  calls: Record<string, { sent: number; lost: number }>;
  /** By id. */
  expectations: Record<string, { status: "pass" | "fail" | "pending"; value: number }>;
}

/** Without what the timeline does to the system: k6 can't do that to the real one. Traffic and notes stay. */
export const withoutFaults = (sim: Simulation): Simulation => ({
  ...sim,
  timeline: sim.timeline?.filter(({ action }) => !["fault", "status", "props"].includes(action.do)),
});

export function play(
  diagram: DiagramFile,
  simulation: Simulation,
  now: () => number = () => performance.now(),
  wallMs = WALL_MS,
): Played {
  if (startWork(diagram, simulation) > 5_000_000) throw new WorkBudgetError("Too much traffic to play");
  const run = createHeadlessRun(diagram, simulation, { remaining: 20_000_000 });
  const stop = now() + wallMs;
  advanceHeadless(run, HARD_MS, () => {
    if (now() > stop) throw new WorkBudgetError("The simulation took too long to play");
  });
  const { nodes, edges } = run.units.realSnapshot();
  const sources: Played["sources"] = {};
  const waits: Played["waits"] = {};
  for (const node of Object.values(nodes)) {
    const l = node.latency;
    if (!l?.samples) continue;
    sources[node.id] = { p50: l.p50, p95: l.p95 };
    if (l.waitMs > 0) waits[node.id] = l.waitMs / (l.waitMs + l.workMs);
  }
  const calls: Played["calls"] = {};
  for (const edge of Object.values(edges)) {
    const c = edge.calls;
    if (!c) continue;
    // With retries, `failed` counts attempts; a request is lost when none of them worked.
    calls[edge.id] =
      c.requests === undefined || c.succeeded === undefined
        ? { sent: edge.delivered, lost: c.failed }
        : { sent: c.requests, lost: Math.max(0, c.requests - c.succeeded - c.inFlight - (c.backingOff ?? 0)) };
  }
  return {
    timed: revisionAtLeast(diagram.planning?.revision, "p3-w1"),
    sources,
    waits,
    calls,
    expectations: Object.fromEntries(run.state().expectations.map(({ id, status, value }) => [id, { status, value }])),
  };
}
