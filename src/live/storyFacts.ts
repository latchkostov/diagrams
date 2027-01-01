// Nothing else loads what plays caches, scaling and deployments in this worker.
import "../sim/cache/cacheRuntime";
import type { ResolvedProps } from "../sim/defaults";
import { flowEdges } from "../model/relations";
import { faultTopology } from "../model/faultRuntime";
import type { DiagramFile } from "../model/types";
import { CallPaths } from "../sim/callPath";
import { resolveNodeProps } from "../sim/defaults";
import { advanceHeadless, createHeadlessRun, startWork, type VerificationContext } from "../sim/headless";
import { dispatchReplayControl } from "../sim/replayControls";
import { brokerFeeds, brokerRole, compileTopology, deadLetterRoutes } from "../sim/topology";
import type { NodeStatus, SimulationRun } from "../sim/types";
import { representedOf, resolveScale } from "../sim/units";
import { stencilRole } from "../stencils/roles";
import { FOLLOW_LIMITS } from "./followCalls";
import { endMark } from "./storyMark";
import { DoubledCalls, FullThreads, GrowingQueue, MOMENT_MS, type FaultReading, type Span } from "./storyRules";

// What happened in a finished run, in order of time. The run is played again on the same seed with everything done by
// hand, and read on every step of the engine, so how somebody watched it (speed, pauses, jumps, a reload) can't change
// the story. Only a worker imports this. What counts as what: ./storyRules.ts.

/** What a moment of the story says. Times and thresholds are simulated ms and real messages. */
export type StoryEvent =
  /** `start`: it was so when the run began. */
  | { kind: "status"; node: string; status: NodeStatus; start?: true }
  | { kind: "boundary"; boundary: string; down: boolean }
  /** `again`: it was slowed (or failing) already, by another amount. */
  | { kind: "slow"; node: string; factor: number; again?: true }
  | { kind: "fail"; node: string; rate: number; again?: true }
  | { kind: "link"; edge: string; cut: boolean }
  /** `part`: one rule of its cache. */
  | { kind: "purge"; node: string; part?: true }
  | { kind: "release"; node: string }
  | { kind: "threads"; node: string }
  | { kind: "queue"; node: string }
  | { kind: "retries"; from: string; to: string };
export type StoryMoment = { atMs: number } & StoryEvent;

export interface StoryRequest {
  context: VerificationContext;
  /** When the run on screen ended, simulated. */
  untilMs: number;
  /** Which run it was, and what it had counted by then (./storyMark.ts). */
  mark: string;
}

const ORDER: Record<StoryEvent["kind"], number> = {
  status: 0,
  boundary: 0,
  slow: 0,
  fail: 0,
  link: 0,
  purge: 0,
  release: 0,
  threads: 1,
  retries: 2,
  queue: 3,
};
const EPS = 1e-6;

/** Whether its work takes time at all: a slowdown of anything else can't be seen. */
const takesTime = (p: ResolvedProps) =>
  p.latencyMs > 0 ||
  (p.resources?.cpuMsPerMessage ?? 0) > 0 ||
  // An outside API's own time, or that of one of its operations.
  behaviours(p).some((api) => (api?.latencyMs ?? 0) > 0);
const failsByItself = (p: ResolvedProps) => p.failureRate > 0 || behaviours(p).some((api) => (api?.errorRate ?? 0) > 0);
const behaviours = (p: ResolvedProps) => [p.admission?.api, ...(p.admission?.endpoints ?? []).map((e) => e.behaviour)];

/** The faults of a run, moment by moment (./storyRules.ts). */
class Faults {
  readonly told: StoryMoment[] = [];
  #was: FaultReading = { status: new Map(), outages: new Set(), cuts: new Set(), slow: new Map(), fail: new Map() };
  #changed = true;
  #deploying = false;
  /** Purged in this moment: a whole cache, or only parts of it. */
  #purged = new Map<string, boolean>();
  #released = new Set<string>();
  readonly #pausedFromStart = new Set<string>();
  readonly #members: ReadonlyMap<string, readonly string[]>;
  readonly #run: SimulationRun;
  readonly #diagram: DiagramFile;
  readonly #origin: VerificationContext["origin"];

  constructor(run: SimulationRun, origin: VerificationContext["origin"]) {
    const { diagram, simulation } = (this.#origin = origin);
    this.#run = run;
    this.#diagram = diagram;
    const { members, ranges } = faultTopology(diagram);
    this.#members = new Map([...ranges].map(([id, { start, end }]) => [id, members.slice(start, end)]));
    const { engine } = run;
    const { setFault, setNodeStatus } = engine;
    engine.setFault = (fault, applying) =>
      setFault(fault, () => {
        applying?.();
        this.#changed = true;
        if (fault.kind === "purge") this.#purge(fault.node, fault.rule);
        if (fault.kind === "deploy" && fault.strategy !== "undo") this.#released.add(fault.node);
      });
    engine.setNodeStatus = (node, status) => {
      setNodeStatus(node, status);
      this.#changed = true;
    };
    // The run is at its start, and what its timeline does there is done. Nothing of that shows a purge any more.
    for (const { atMs, action } of [...(simulation.timeline ?? [])].sort((a, b) => a.atMs - b.atMs)) {
      if (atMs > 0 || (action.do === "note" && action.pause)) break;
      if (action.do !== "fault" || action.fault.kind !== "purge") continue;
      this.#purge(action.fault.node, action.fault.rule);
    }
    for (const fault of engine.frame().faults ?? []) if (fault.kind === "deploy") this.#released.add(fault.node);
  }

  #purge(node: string, rule: string | undefined): void {
    this.#purged.set(node, rule === undefined || !!this.#purged.get(node));
  }

  /** A moment is over. */
  read(atMs: number): void {
    if (!this.#changed) return;
    // A deployment takes instances down and up by itself, from its start on.
    this.#changed = this.#deploying ||= this.#released.size > 0;
    const frame = this.#run.engine.frame();
    const faults = frame.faults ?? [];
    const was = this.#was;
    const is: FaultReading = {
      status: new Map(Object.entries(frame.nodes).map(([id, n]) => [id, n.status])),
      outages: new Set(faults.flatMap((f) => (f.kind === "boundary" ? [f.boundary] : []))),
      cuts: new Set(faults.flatMap((f) => (f.kind === "link" ? [f.edge] : []))),
      slow: new Map(faults.flatMap((f) => (f.kind === "slow" ? [[f.node, f.factor]] : []))),
      fail: new Map(faults.flatMap((f) => (f.kind === "fail" ? [[f.node, f.rate]] : []))),
    };
    this.#was = is;
    const deployed = new Set(faults.flatMap((f) => (f.kind === "deploy" ? [f.node] : [])));
    const tell = (event: StoryEvent) => this.told.push({ atMs, ...event });
    const changed = (node: string) => (was.status.get(node) ?? "up") !== is.status.get(node);

    const explained = new Set<string>();
    for (const [boundary, members] of this.#members) {
      const down = is.outages.has(boundary);
      if (down === was.outages.has(boundary)) continue;
      if (members.some(changed)) tell({ kind: "boundary", boundary, down });
      for (const node of members) explained.add(node);
    }
    // What is down by itself from the start is so under a boundary's outage too.
    const first = atMs === 0;
    const own = first && explained.size ? this.#ownStart() : is.status;
    const broken = new Set(faults.flatMap((f) => (f.kind === "node" ? [f.node] : [])));
    for (const { id: node } of this.#diagram.nodes) {
      const status = (first ? own : is.status).get(node) as NodeStatus | undefined;
      if (!status) continue;
      if (first) {
        if (status === "paused") this.#pausedFromStart.add(node);
        if (status === "down") tell({ kind: "status", node, status, ...(!broken.has(node) && { start: true }) });
        continue;
      }
      if (!changed(node) || explained.has(node)) continue;
      if (status === "up" && was.status.get(node) === "paused" && this.#pausedFromStart.delete(node)) continue;
      tell({ kind: "status", node, status });
    }

    for (const { id: node, stencil } of this.#diagram.nodes) {
      const [slow, slower] = [was.slow.get(node) ?? 1, is.slow.get(node) ?? 1];
      const [fail, fails] = [was.fail.get(node) ?? 0, is.fail.get(node) ?? 0];
      if ((slow === slower && fail === fails) || is.status.get(node) !== "up") continue;
      if (!["processor", "gateway", "store", "sink"].includes(stencilRole(stencil))) continue;
      const props = resolveNodeProps(
        this.#diagram,
        { id: node, stencil, label: "", x: 0, y: 0 },
        this.#run.engine.effectiveProps(node),
      );
      if (slow !== slower && takesTime(props))
        tell({ kind: "slow", node, factor: slower, ...(slow !== 1 && { again: true }) });
      if (fail !== fails && !failsByItself(props) && !deployed.has(node))
        tell({ kind: "fail", node, rate: fails, ...(fail !== 0 && { again: true }) });
    }
    for (const { id: edge } of this.#diagram.edges)
      if (is.cuts.has(edge) !== was.cuts.has(edge)) tell({ kind: "link", edge, cut: is.cuts.has(edge) });
    for (const [node, whole] of this.#purged) tell({ kind: "purge", node, ...(!whole && { part: true }) });
    for (const node of this.#released) if (deployed.has(node)) tell({ kind: "release", node });
    this.#purged = new Map();
    this.#released = new Set();
  }

  /** The statuses a run starts with, had no boundary an outage then. */
  #ownStart(): ReadonlyMap<string, string> {
    const { diagram, simulation } = this.#origin;
    const timeline = simulation.timeline?.filter(
      ({ atMs, action }) => atMs > 0 || action.do !== "fault" || action.fault.kind !== "boundary",
    );
    const run = createHeadlessRun(diagram, { ...simulation, timeline }, { remaining: FOLLOW_LIMITS.messages });
    return new Map(Object.entries(run.engine.frame().nodes).map(([id, n]) => [id, n.status]));
  }
}

/** Calls as they leave, which are first tries and which are retries. Scheduled ones that never leave don't count. */
class SentCalls extends CallPaths {
  /** By caller and callee: what left since the last moment. */
  readonly #pairs = new Map<string, { from: string; to: string; first: number; again: number; rule: DoubledCalls }>();
  readonly told: StoryMoment[] = [];
  readonly #scale: number;
  #moment = 0;
  constructor(scale: number) {
    super([]);
    this.#scale = scale;
  }
  override branch(...[call, edge, state]: Parameters<CallPaths["branch"]>): void {
    if (state !== "there") return;
    const from = edge.from.id;
    const to = edge.to.id;
    const key = JSON.stringify([from, to]);
    let pair = this.#pairs.get(key);
    if (!pair) this.#pairs.set(key, (pair = { from, to, first: 0, again: 0, rule: new DoubledCalls(this.#scale) }));
    const branch = call.branches.get(edge.id)!;
    const count = representedOf(branch.represented === undefined ? call.work.message : branch, this.#scale);
    if ((branch.attempt ?? 1) > 1) pair.again += count;
    else pair.first += count;
  }
  read(atMs: number): void {
    const moment = this.#moment++;
    for (const pair of this.#pairs.values()) {
      const { from, to, first, again, rule } = pair;
      pair.first = pair.again = 0;
      if (
        rule.read(moment, first, again) &&
        !this.told.some((m) => m.kind === "retries" && m.from === from && m.to === to)
      )
        this.told.push({ atMs, kind: "retries", from, to });
    }
  }
}

/** The story, in order of time; empty for a run with nothing to tell, undefined when it can't be told. */
export function tellStory({ context, untilMs, mark }: StoryRequest): StoryMoment[] | undefined {
  const { diagram, simulation } = context.origin;
  if (startWork(diagram, simulation) > FOLLOW_LIMITS.startWork) return;
  const scale = resolveScale(simulation.scale);
  const calls = new SentCalls(scale);
  // What was done once the run had ended isn't part of it.
  const during = context.controls.filter(({ time }) => time < untilMs);
  const later = context.controls.slice(during.length);
  const budget = { remaining: FOLLOW_LIMITS.messages };
  const run = createHeadlessRun(diagram, simulation, budget, { ...context, controls: during }, calls);
  const { engine } = run;
  const faults = new Faults(run, context.origin);

  const roles = new Map(diagram.nodes.map((n) => [n.id, stencilRole(n.stencil)]));
  const compiled = compileTopology({ ...diagram, edges: flowEdges(diagram.edges) });
  const feeds = brokerFeeds(compiled, (id) => roles.get(id));
  // What a dead-letter queue holds stays there on purpose.
  const parks = new Set([...deadLetterRoutes(compiled).values()].filter((e) => !e.deny).map((e) => e.to));
  const queues = new Map<string, GrowingQueue>();
  const threads = new Map<string, FullThreads>();
  for (const { id } of diagram.nodes) {
    const role = roles.get(id)!;
    if (role === "processor" || role === "gateway" || (brokerRole(role) && !parks.has(id)))
      queues.set(id, new GrowingQueue(scale));
    if (role === "processor") threads.set(id, new FullThreads());
  }

  const level = (node: string) => (engine.measure({ node, field: "backlog" }) ?? 0) * scale;
  const readThreads = (now: number) => {
    let frame: ReturnType<typeof engine.frame> | undefined;
    for (const [node, rule] of threads) {
      if (rule.known) continue;
      const usage = engine.threadUsage(node);
      // How many threads there are is worth asking only when all of them may wait, or did just now.
      if (rule.idle && (!usage || usage.waiting <= 0 || usage.working > EPS)) continue;
      const slots = usage && (frame ??= engine.frame()).nodes[node].threads?.slots;
      rule.read(
        now,
        slots === undefined
          ? undefined
          : {
              ...usage!,
              slots,
              here: level(node) > EPS,
              before: (feeds.get(node) ?? []).some((id) => level(id) > EPS),
            },
      );
    }
  };
  const read = () => {
    const { time } = engine.metrics();
    faults.read(time);
    calls.read(time);
    for (const [node, queue] of queues) queue.read(time, level(node));
    readThreads(time);
  };
  // A moment is over when the next step begins: by then a pausing note is passed, and what waited behind it is done.
  const { step } = run;
  run.step = (ms) => {
    read();
    step(ms);
  };
  advanceHeadless(run, untilMs, undefined, MOMENT_MS);
  read();
  // A story of any other run would tell something nobody has seen.
  for (const { op } of later)
    dispatchReplayControl(op, {
      engine,
      resume: () => run.resume(),
      inject: (node, count, opts) => run.inject(node, count, opts),
      setMultipliers: (patch) => run.setMultipliers(patch),
    });
  if (endMark(run.units.realSnapshot(), context) !== mark) return;

  const moments = [...faults.told, ...calls.told];
  for (const queue of queues.values()) queue.end();
  for (const [node, rule] of threads) {
    const growing: Span[] = (feeds.get(node) ?? []).flatMap((id) => queues.get(id)?.growths ?? []);
    const at = rule.first(growing);
    if (at !== undefined) moments.push({ atMs: at, kind: "threads", node });
  }
  for (const [node, { growths }] of queues)
    if (growths.length) moments.push({ atMs: growths[0].start, kind: "queue", node });
  return moments.sort((a, b) => a.atMs - b.atMs || ORDER[a.kind] - ORDER[b.kind]);
}
