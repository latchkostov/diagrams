import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, Simulation } from "../model/types";
import { advanceHeadless, createHeadlessRun, startWork } from "../sim/headless";
import { WorkBudgetError } from "../sim/engine";
import { isDenyRule } from "../stencils/netDevices";
import { stencilRole } from "../stencils/roles";
import { HARD_MS, WALL_MS } from "./limits";

// The planned side: the simulation played to its end, as Live plays it, and what its clients saw.

export interface Played {
  /** False for a diagram with an older model, which doesn't record how long a client waits. */
  timed: boolean;
  /** By source node: response times of its calls, errors and timeouts included, as k6 counts them too. */
  sources: Record<string, { p50: number; p95: number }>;
  /** The components a client calls that had requests waiting for a free place at some moment. */
  queued: string[];
  /** By connection: calls sent, and those that failed or took too long. Absent where the file is too old to count calls. */
  calls: Record<string, { sent: number; lost: number }>;
  /** By id. */
  expectations: Record<string, { status: "pass" | "fail" | "pending"; value: number }>;
}

/** How often the queues are looked at, in simulated time. */
const LOOK_MS = 100;

/**
 * A client's call that a rule blocks fails at once in the simulation, and would be among its answers: half of them after
 * no time at all. k6 never makes that call. So here the rule still blocks and counts it, and the client doesn't wait.
 */
function withoutBlockedAnswers(diagram: DiagramFile): DiagramFile {
  const clients = new Set(diagram.nodes.filter((n) => stencilRole(n.stencil) === "source").map((n) => n.id));
  return {
    ...diagram,
    edges: diagram.edges.map((e) =>
      e.kind === "sync" && clients.has(e.from) && isDenyRule(e.props) ? { ...e, kind: "async" } : e,
    ),
  };
}

export function play(
  file: DiagramFile,
  simulation: Simulation,
  now: () => number = () => performance.now(),
  wallMs = WALL_MS,
): Played {
  const diagram = withoutBlockedAnswers(file);
  if (startWork(diagram, simulation) > 5_000_000) throw new WorkBudgetError("Too much traffic to play");
  const run = createHeadlessRun(diagram, simulation, { remaining: 20_000_000 });
  const stop = now() + wallMs;
  // A request's own times don't tell its wait from the work it waited for, so the queues are looked at as it plays.
  const clients = new Set(diagram.nodes.filter((n) => stencilRole(n.stencil) === "source").map((n) => n.id));
  const watched = new Set(diagram.edges.filter((e) => e.kind === "sync" && clients.has(e.from)).map((e) => e.to));
  const queued = new Set<string>();
  advanceHeadless(
    run,
    HARD_MS,
    () => {
      if (now() > stop) throw new WorkBudgetError("The simulation took too long to play");
      for (const node of watched) if ((run.engine.measure({ node, field: "backlog" }) ?? 0) > 0) queued.add(node);
    },
    LOOK_MS,
  );
  const { nodes, edges } = run.units.realSnapshot();
  const sources: Played["sources"] = {};
  for (const node of Object.values(nodes)) {
    const l = node.latency;
    if (!l?.samples) continue;
    sources[node.id] = { p50: l.p50, p95: l.p95 };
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
    queued: [...queued],
    calls,
    expectations: Object.fromEntries(run.state().expectations.map(({ id, status, value }) => [id, { status, value }])),
  };
}
