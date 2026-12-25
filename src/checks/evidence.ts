import "../sim/cache/cacheRuntime";
import { faultTimelineProblem } from "../model/faultRuntime";
import type { DiagramFile, Expectation, Simulation, TrafficShape } from "../model/types";
import { createSimulationRun } from "../sim/simulation";
import type { DrillWindow } from "../sim/drillReport";
import { SIM_TICK_MS } from "../sim/scheduler";
import { latencyHops } from "../sim/latencyHops";
import type { ExpectationStatus, NodeSimState, SimulationRunState } from "../sim/types";
import { resolveMultiplier, resolveScale, toRealUnits } from "../sim/units";
import { buildContext, isBroker, type CheckContext } from "./context";
import { findingOrder, runChecks } from "./run";
import { droppedFinding } from "./rules/dropped";
import type { Finding, FindingEvidence } from "./types";
import { EVIDENCE_LIMITS } from "./evidenceLimits";

// Simulation evidence (docs/research/architecture-checks.md, batch 5): Run simulations in the Checks card plays each
// saved simulation headless and counts the messages it loses. This file only plays and counts; what a count means (a
// finding it bears out, a `dropped` finding, a loss on purpose) is decided against the checks as they are when it's
// shown (./evidenceMerge.ts), so turning a check off or on, or ignoring one, never needs another run.
//
// Bounded and deterministic. Each simulation plays at most 60 s of simulated time, one 10 ms engine tick at a time from
// its own seed, so the counts never depend on the machine or on how the work is sliced. A simulation whose traffic
// would start more work than a bound allows isn't played at all (a hostile file can ask for billions of copies in one
// tick), and the whole run stops at a wall-clock budget, checked before, during and after each simulation: one the
// budget cuts short or that ends after it is left out whole. The simulation's own expectation results stay separate
// from the losses and findings. It runs in a worker (src/checks/evidenceWorker.ts).

export { EVIDENCE_LIMITS };

export interface PlayedSimulation {
  id: string;
  title: string;
  /** Simulated time played, ms. */
  playedMs: number;
  /** Stopped at the 60 s cap before it ended. */
  capped: boolean;
}

/** Only a finished run has verdicts, even if some expectations resolved early. */
export type ExpectationSummary = {
  id: string;
  title: string;
  playedMs: number;
  scale: number;
  total: number;
  /** In file order: how each ended, and what was measured. Only when asked for. */
  values?: { status: ExpectationStatus; value: number }[];
  /** How many different messages each tally counted, in the order asked for (EvidenceOptions.tallies). */
  tallies?: number[];
  /** Calls each connection's own fallback answered, when tallies were asked for. */
  standIns?: Record<string, number>;
  /** Messages and requests that got to each connection's other end, when tallies were asked for. */
  arrived?: Record<string, number>;
} & ({ complete: false } | { complete: true; passed: number; failed: number; pending: number; failedLabels: string[] });

/**
 * Counts different messages, by the original each descends from: those that got to one of the parts `at`, however often
 * and in however many copies. With `of`, those that got to `of` and never to `at`.
 */
export interface Tally {
  at: readonly string[];
  of?: string;
}

/** One expectation of one run, as the review report shows it. */
export interface ExpectationResult {
  /** Only a finished run has verdicts. Pending in a finished run: there was nothing to measure. */
  status: ExpectationStatus;
  /** What was measured when it was decided, in real messages. */
  value?: number;
  /** When it was decided. */
  atMs?: number;
  /** A latency budget's slowest step: where the most time is added on the way. */
  hop?: { node: string; addedMs: number; meanMs: number };
}

/** One completed run. Scaled node counters include repeated work and planned drops. */
export interface OutcomeSummary {
  id: string;
  title: string;
  playedMs: number;
  scale: number;
  dropped: number;
  /** Backlog at brokers watched by no-reader. Absent when none are watched. */
  unread?: number;
  /** In file order. A missing destination has no comparable measurement, even when another run lists it. */
  destinations: {
    id: string;
    label: string;
    processed: number;
    /** Full-run async path p95 in unscaled ms. Absent without comparable samples. */
    p95Ms?: number;
  }[];
  moreDestinations: number;
  /** What each timeline fault cost, as the run-end drill report shows it. Only when asked for, and with a fault. */
  drills?: DrillWindow[];
}

/** A loss the simulation causes on purpose: counted, never a finding. */
export interface PlannedLoss {
  node: string;
  simulation: string;
  what: FindingEvidence["what"];
  count: number;
  /** down: it had the node down (or paused); fails: it had it failing; expected: its expectations count on it. */
  why: "down" | "fails" | "expected";
}

/** One simulation's losses at one node, in real messages: raw counts, before anything decides what they mean. */
export interface Loss {
  simulation: string;
  /** The simulation was stopped at the 60 s cap: the count is for its first minute. */
  capped?: true;
  node: string;
  /** Whether the node is a queue, topic or stream (a loss there is messages that ran out of deliveries). */
  broker: boolean;
  what: FindingEvidence["what"];
  count: number;
  /** Of `count`, what was lost while the simulation itself had the node down or failing (its played timeline). */
  onPurpose?: { count: number; why: "down" | "fails" };
  /** The simulation's own expectations about this: "some" count on a loss here, "none" say there's none. */
  expects?: "some" | "none";
}

export interface Evidence {
  /** The simulations played, in the file's order. */
  played: PlayedSimulation[];
  /** Played simulations with expectations, in file order. */
  expectationSummaries?: ExpectationSummary[];
  /** Each played simulation's expectations in file order, by simulation id. Only when asked for. */
  expectationResults?: ReadonlyMap<string, ExpectationResult[]>;
  /** Completed runs in file order, keyed by simulation id (titles can repeat). */
  outcomeSummaries?: ReadonlyMap<string, OutcomeSummary>;
  /** Titles of the simulations the time budget left out. */
  unplayed: string[];
  /** Titles of the simulations that would start too much work to play here. */
  tooBig: string[];
  losses: Loss[];
  /**
   * The `dropped` finding for each node that lost messages the simulation didn't mean to lose, in reading order,
   * without counts: whether it shows depends on the checks as they are (see withEvidence).
   */
  dropped: Finding[];
}

export type EvidenceStep = { kind: "simulation"; index: number; total: number; title: string } | { kind: "slice" };

export interface EvidenceOptions {
  /** The clock for the wall-time budget (tests pass their own). */
  now?: () => number;
  wallMs?: number;
  /** Engine ticks between looks at the clock, each a `slice` the caller may yield at. */
  sliceTicks?: number;
  /** See EVIDENCE_LIMITS.startWork (the main thread, where there's no worker, allows less). */
  startWork?: number;
  /** Keep each run's fault windows, for comparing drills. */
  drills?: boolean;
  /** Keep what each expectation measured: the last value, or the worst one when it must always hold. */
  values?: boolean;
  /** Counts of different messages to keep with each run's expectations. */
  tallies?: readonly Tally[];
  /** Keep each expectation's own result, for the review report. */
  results?: boolean;
}

/** Whether an expectation counts on a positive value (`> 0`, `>= 5`, `== 30`): the loss is the story. */
const expectsSome = (e: Expectation) =>
  (e.op === ">" && e.value >= 0) || ((e.op === ">=" || e.op === "==") && e.value > 0);
/** Whether an expectation says nothing is lost (`== 0`, `< 1`, `<= 0`): a loss there is news, whatever else it does. */
const expectsNone = (e: Expectation) =>
  (e.op === "==" && e.value === 0) || (e.op === "<" && e.value <= 1) || (e.op === "<=" && e.value < 1);

function expectations(sim: Simulation, node: string, fields: readonly string[]): Loss["expects"] {
  const about = (sim.expectations ?? []).filter(
    (e) => "node" in e.metric && e.metric.node === node && fields.includes(e.metric.field),
  );
  return about.some(expectsNone) ? "none" : about.some(expectsSome) ? "some" : undefined;
}

/** Messages a traffic shape sends, in all. */
function messages(shape: TrafficShape): number {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0);
  switch (shape.kind) {
    case "burst":
      return n(shape.count);
    case "constant":
      return (n(shape.ratePerSec) * n(shape.durationMs)) / 1000;
    case "spike":
      return (Math.max(n(shape.baseRate), n(shape.peakRate)) * n(shape.durationMs)) / 1000;
    case "ramp": {
      let total = 0;
      let previous = n(shape.startRate);
      for (const stage of shape.stages) {
        total += (Math.max(previous, n(stage.targetRate)) * n(stage.durationMs)) / 1000;
        previous = n(stage.targetRate);
      }
      return total;
    }
  }
}

/**
 * The most work a simulation can start: the sampled messages its traffic and timeline inject, times the most routes
 * any node sends a copy down. Worked out from the file alone, before the engine allocates anything.
 */
export function startWork(sim: Simulation, ctx: CheckContext): number {
  return runInputs(sim, ctx).work;
}

/** Remember injection sites while estimating work. Their processed counters can include locally started messages. */
function runInputs(sim: Simulation, ctx: CheckContext) {
  let widest = 1;
  for (const routes of ctx.topology.outgoing.values()) widest = Math.max(widest, routes.length);
  const injected = new Set<string>();
  let sent = 0;
  for (const { node, shape } of sim.traffic) {
    injected.add(node);
    sent += messages(shape);
  }
  for (const { action } of sim.timeline ?? []) {
    if (action.do !== "inject") continue;
    injected.add(action.node);
    sent += Math.max(0, action.count || 0);
  }
  const sampled = (sent * Math.max(1, resolveMultiplier(sim.multipliers?.traffic))) / resolveScale(sim.scale);
  return { work: Number.isFinite(sampled) ? sampled * widest : Infinity, injected };
}

interface Counts {
  sim: Simulation;
  played: PlayedSimulation;
  summary?: ExpectationSummary;
  outcome?: OutcomeSummary;
  results?: ExpectationResult[];
  /** Per node: all of it, and what was lost while the simulation had the node down or failing. */
  dropped: Map<string, { count: number; down: number; fails: number }>;
  unread: Map<string, number>;
  /** Nodes that failed anything (to say which consumers a broker's losses came from). */
  failed: Set<string>;
}

type Clock = { now: () => number; deadline: number; sliceTicks: number };

const MAX_FAILED_LABELS = 3;
const MAX_DESTINATIONS = 8;

/** Find a terminal's single input. Retries and redeliveries can repeat the work. */
function destinationInput(ctx: CheckContext, id: string, injected: ReadonlySet<string>) {
  const role = ctx.role(id);
  if (role !== "processor" && role !== "store" && role !== "sink") return;
  if (injected.has(id) || ctx.routes(id).length) return;
  const incoming = ctx.incoming(id);
  if (incoming.length !== 1) return;
  const [edge] = incoming;
  if (!edge.deny && !edge.dlq) return edge;
}

function summarizeExpectations(
  sim: Simulation,
  state: SimulationRunState,
  scale: number,
  worst?: ReadonlyMap<number, number>,
): ExpectationSummary | undefined {
  const total = state.expectations.length;
  if (!total) return undefined;
  const values = worst && {
    values: state.expectations.map(({ status, value }, i) => ({ status, value: worst.get(i) ?? value })),
  };
  const run = { id: sim.id, title: sim.title, playedMs: state.time, scale, total, ...values };
  if (!state.done) return { ...run, complete: false };
  const counts = { pass: 0, fail: 0, pending: 0 };
  const failedLabels: string[] = [];
  for (const { status, label } of state.expectations) {
    counts[status]++;
    if (status === "fail" && failedLabels.length < MAX_FAILED_LABELS) failedLabels.push(label);
  }
  return { ...run, complete: true, passed: counts.pass, failed: counts.fail, pending: counts.pending, failedLabels };
}

/** What each expectation measured at the moment it was decided: "always" fails and "eventually" passes on the way. */
class Verdicts {
  private readonly decided: { value: number; atMs: number }[] = [];
  constructor(private readonly expectations: readonly Expectation[]) {}

  watch(state: SimulationRunState) {
    state.expectations.forEach(({ status, value }, i) => {
      if (status !== "pending") this.decided[i] ??= { value, atMs: state.time };
    });
  }

  finish(state: SimulationRunState, diagram: DiagramFile, nodes: Record<string, NodeSimState>): ExpectationResult[] {
    return this.expectations.map(({ metric, op }, i) => {
      const decided = this.decided[i];
      const { status } = state.expectations[i];
      if (!state.done || status === "pending" || !decided) return { status: "pending" };
      const budget =
        "node" in metric && (metric.field === "p50" || metric.field === "p95") && (op === "<" || op === "<=")
          ? latencyHops(diagram, nodes, metric.node)
          : undefined;
      const top = budget && budget.meanMs > 0 ? budget.hops[0] : undefined;
      return { status, ...decided, ...(top ? { hop: { ...top, meanMs: budget!.meanMs } } : {}) };
    });
  }
}

/**
 * Plays one simulation to its end or the 60 s cap, a tick at a time, yielding a slice every `sliceTicks` ticks.
 * Returns undefined when the clock passes the deadline first, or the simulation ends after it: it isn't counted.
 */
function* play(
  ctx: CheckContext,
  sim: Simulation,
  injected: ReadonlySet<string>,
  watch: readonly string[],
  clock: Clock,
  keep: Pick<EvidenceOptions, "drills" | "values" | "tallies" | "results">,
): Generator<EvidenceStep, Counts | undefined, void> {
  const { diagram } = ctx;
  const { values: withValues = false, tallies } = keep;
  const lost = new Map<string, { down: number; fails: number }>();
  const roots = new Map(
    tallies?.flatMap(({ at, of }) => [...at, ...(of ? [of] : [])]).map((id) => [id, new Set<number>()]),
  );
  const run = createSimulationRun(diagram, sim, {
    ...(tallies && { onProcessed: (node: string, root: number) => void roots.get(node)?.add(root) }),
    onLoss: (loss) => {
      if (!loss.intentional) return;
      const counts = lost.get(loss.node) ?? { down: 0, fails: 0 };
      counts[loss.intentional] += loss.dots;
      lost.set(loss.node, counts);
    },
  });
  run.setTraceActions(false);
  if (clock.now() > clock.deadline) return undefined;
  const cap = EVIDENCE_LIMITS.simulatedMs;
  // Pausing notes are resumed at once; each is passed once, so the run always moves on.
  const maxTicks = Math.ceil(cap / SIM_TICK_MS) + (sim.timeline?.length ?? 0) + 1;
  const verdicts = keep.results && sim.expectations?.length ? new Verdicts(sim.expectations) : undefined;
  let state = run.state();
  /** By index: the worst value so far of each expectation that must always hold. */
  const worst = new Map<number, number>();
  verdicts?.watch(state);
  for (let ticks = 0; !state.done && state.time < cap && ticks < maxTicks;) {
    if (state.waiting) run.resume();
    else {
      run.step(SIM_TICK_MS);
      if (++ticks % clock.sliceTicks === 0) {
        if (clock.now() > clock.deadline) return undefined;
        yield { kind: "slice" };
      }
    }
    state = run.state();
    if (withValues)
      sim.expectations?.forEach(({ when, op }, i) => {
        if (when !== "always") return;
        const { value } = state.expectations[i];
        const before = worst.get(i) ?? value;
        worst.set(
          i,
          op.startsWith("<") ? Math.max(before, value) : op.startsWith(">") ? Math.min(before, value) : value,
        );
      });
    verdicts?.watch(state);
  }
  if (clock.now() > clock.deadline) return undefined;
  const scale = state.scale ?? 1;
  const real = (v: number | undefined) => Math.round(toRealUnits(v ?? 0, scale));
  const snapshot = run.engine.snapshot();
  const outcome: OutcomeSummary | undefined = state.done
    ? {
        id: sim.id,
        title: sim.title,
        playedMs: state.time,
        scale,
        dropped: 0,
        ...(watch.length ? { unread: 0 } : {}),
        destinations: [],
        moreDestinations: 0,
        ...(keep.drills && state.drills?.length ? { drills: state.drills } : {}),
      }
    : undefined;
  const dropped: Counts["dropped"] = new Map();
  const failed = new Set<string>();
  for (const n of diagram.nodes) {
    const count = real(
      (run.engine.measure({ node: n.id, field: "dropped" }) ?? 0) + (snapshot.nodes[n.id]?.shedLost ?? 0),
    );
    const l = lost.get(n.id);
    if (count > 0) dropped.set(n.id, { count, down: real(l?.down), fails: real(l?.fails) });
    if ((run.engine.measure({ node: n.id, field: "failed" }) ?? 0) > 0) failed.add(n.id);
    if (!outcome) continue;
    outcome.dropped += count;
    const input = destinationInput(ctx, n.id, injected);
    if (!input) continue;
    if (outcome.destinations.length < MAX_DESTINATIONS) {
      const { processed, latency, cache } = snapshot.nodes[n.id];
      // Compare native dots before scaling. A fault can reset the window even before the first completion.
      const comparable =
        !input.sync &&
        !cache &&
        latency &&
        latency.samples > 0 &&
        latency.samples === processed &&
        !latency.sinceFault?.atMs;
      outcome.destinations.push({
        id: n.id,
        label: ctx.name(n.id),
        processed: real(processed),
        ...(comparable ? { p95Ms: latency.p95 } : {}),
      });
    } else outcome.moreDestinations++;
  }
  const summary = summarizeExpectations(sim, state, scale, withValues ? worst : undefined);
  if (summary && tallies) {
    summary.tallies = tallies.map(({ at, of }) => {
      const there = new Set(at.flatMap((id) => [...roots.get(id)!]));
      return real(of ? [...roots.get(of)!].filter((root) => !there.has(root)).length : there.size);
    });
    summary.standIns = {};
    summary.arrived = {};
    for (const [id, { calls, delivered }] of Object.entries(snapshot.edges)) {
      if (calls?.fallback) summary.standIns[id] = real(calls.fallback);
      if (delivered) summary.arrived[id] = real(delivered);
    }
  }
  const unread = new Map<string, number>();
  for (const id of watch) {
    const count = real(run.engine.measure({ node: id, field: "backlog" }));
    if (count > 0) unread.set(id, count);
    if (outcome?.unread !== undefined) outcome.unread += count;
  }
  return {
    sim,
    played: { id: sim.id, title: sim.title, playedMs: state.time, capped: !state.done && state.time >= cap },
    summary,
    outcome,
    results: verdicts?.finish(state, diagram, snapshot.nodes),
    dropped,
    unread,
    failed,
  };
}

/**
 * Plays every saved simulation of `diagram` and counts what they lose. A generator: it yields at the start of each
 * simulation (for "Playing 2 of 5…") and between slices of work, and returns the counts. A caller that stops pulling
 * has cancelled it. The same diagram always gives the same counts (within the wall-clock budget).
 */
export function* gatherEvidence(diagram: DiagramFile, opts: EvidenceOptions = {}): Generator<EvidenceStep, Evidence> {
  const now = opts.now ?? (() => performance.now());
  const clock: Clock = {
    now,
    deadline: now() + (opts.wallMs ?? EVIDENCE_LIMITS.wallMs),
    sliceTicks: Math.max(1, Math.floor(opts.sliceTicks ?? EVIDENCE_LIMITS.sliceTicks)),
  };
  const limit = opts.startWork ?? EVIDENCE_LIMITS.startWork;
  const sims = diagram.simulations ?? [];
  const ctx = buildContext(diagram);
  // Counts are kept for every check, so turning one on later shows its counts without another run. Queues nobody
  // reads are watched for what's left in them, whether or not that check is on: the one check this needs (never the
  // request checks, which may still be working off-thread when Run simulations starts here).
  const watch = runChecks({ ...diagram, checks: undefined }, { rules: ["no-reader"] }).findings.map((f) => f.target);

  const runs: Counts[] = [];
  const unplayed: string[] = [];
  const tooBig: string[] = [];
  let outOfTime = false;
  for (const [i, sim] of sims.entries()) {
    outOfTime ||= clock.now() > clock.deadline;
    if (outOfTime) {
      unplayed.push(sim.title);
      continue;
    }
    yield { kind: "simulation", index: i + 1, total: sims.length, title: sim.title };
    const { work, injected } = runInputs(sim, ctx);
    if (work > limit || faultTimelineProblem(diagram, sim)) {
      tooBig.push(sim.title);
      continue;
    }
    const counts = yield* play(ctx, sim, injected, watch, clock, opts);
    if (counts) runs.push(counts);
    else {
      outOfTime = true;
      unplayed.push(sim.title);
    }
  }

  const losses: Loss[] = [];
  const expectationSummaries: ExpectationSummary[] = [];
  const outcomeSummaries = new Map<string, OutcomeSummary>();
  const expectationResults = new Map<string, ExpectationResult[]>();
  /** Nodes with losses a simulation didn't mean, and the consumers that failed there. */
  const unmeant = new Map<string, Set<string>>();
  for (const { sim, played, summary, outcome, results, dropped, unread, failed } of runs) {
    if (summary) expectationSummaries.push(summary);
    if (outcome) outcomeSummaries.set(sim.id, outcome);
    if (results) expectationResults.set(sim.id, results);
    const capped = played.capped ? ({ capped: true } as const) : {};
    for (const [node, d] of dropped) {
      const broker = isBroker(ctx, node);
      const expects = expectations(sim, node, ["dropped"]);
      const purpose = d.down
        ? { count: d.down + d.fails, why: "down" as const }
        : d.fails
          ? { count: d.fails, why: "fails" as const }
          : undefined;
      losses.push({
        simulation: sim.title,
        ...capped,
        node,
        broker,
        what: "dropped",
        count: d.count,
        ...(purpose ? { onPurpose: purpose } : {}),
        ...(expects ? { expects } : {}),
      });
      if (expects !== "some" && (expects === "none" || d.count > (purpose?.count ?? 0))) {
        const set = unmeant.get(node) ?? new Set<string>();
        if (broker) for (const r of ctx.routes(node)) if (failed.has(r.to)) set.add(r.to);
        unmeant.set(node, set);
      }
    }
    for (const [node, count] of unread) {
      const expects = expectations(sim, node, ["backlog", "lag"]);
      losses.push({
        simulation: sim.title,
        ...capped,
        node,
        broker: true,
        what: "unread",
        count,
        ...(expects ? { expects } : {}),
      });
    }
  }
  const dropped = [...unmeant]
    .map(([node, failing]) => droppedFinding(ctx, node, [], [...failing]))
    .sort(findingOrder(ctx.rank));
  return {
    played: runs.map((r) => r.played),
    ...(expectationSummaries.length ? { expectationSummaries } : {}),
    ...(expectationResults.size ? { expectationResults } : {}),
    ...(outcomeSummaries.size ? { outcomeSummaries } : {}),
    unplayed,
    tooBig,
    losses,
    dropped,
  };
}

/** Plays them all at once (the worker's way, and tests'). */
export function collectEvidence(
  diagram: DiagramFile,
  opts: EvidenceOptions = {},
  onStep?: (step: EvidenceStep) => void,
): Evidence {
  const it = gatherEvidence(diagram, opts);
  for (;;) {
    const next = it.next();
    if (next.done) return next.value;
    onStep?.(next.value);
  }
}
