// Nothing else loads what plays caches, scaling and deployments in this worker.
import "../sim/cache/cacheRuntime";
import { faultTarget, type Fault } from "../model/faults";
import { flowEdges } from "../model/relations";
import type { DiagramFile } from "../model/types";
import { CallPaths } from "../sim/callPath";
import { resolveNodeProps } from "../sim/defaults";
import { advanceHeadless, createHeadlessRun, startWork, type VerificationContext } from "../sim/headless";
import { SIM_TICK_MS } from "../sim/scheduler";
import { brokerFeeds, brokerRole, compileTopology, deadLetterRoutes } from "../sim/topology";
import type { NodeStatus, SimulationRun } from "../sim/types";
import { representedOf, resolveScale } from "../sim/units";
import { stencilRole } from "../stencils/roles";
import { FOLLOW_LIMITS } from "./followCalls";
import { queueGrowthThreshold } from "./healthWindow";
import { endMark } from "./storyMark";

// What happened in a finished run, in order of time. The run is played again on the same seed with everything done by
// hand, and read on every step of the engine, so how somebody watched it (speed, pauses, jumps, a reload) can't change
// the story. Only a worker imports this. The facts and their limits: docs/SIMULATIONS.md, "The story of a run".

/** What a moment of the story says. Times and thresholds are simulated ms and real messages. */
export type StoryEvent =
  /** `start`: it was so when the run began. */
  | { kind: "status"; node: string; status: NodeStatus; start?: true }
  | { kind: "boundary"; boundary: string; down: boolean }
  /** `again`: it was slowed (or failing) already, by another amount. */
  | { kind: "slow"; node: string; factor: number; again?: true }
  | { kind: "fail"; node: string; rate: number; again?: true }
  | { kind: "link"; edge: string; cut: boolean }
  | { kind: "purge"; node: string }
  | { kind: "release"; node: string }
  | { kind: "threads"; node: string }
  | { kind: "queue"; node: string }
  | { kind: "retries"; from: string; to: string };
export type StoryMoment = { atMs: number } & StoryEvent;

export interface StoryRequest {
  context: VerificationContext;
  /** When the run on screen ended, simulated. */
  untilMs: number;
  /** What it had counted by then (./storyMark.ts). */
  mark: string;
}

/** Full threads: how long, from then on, a thread that comes free must have a request waiting for it already. */
export const THREADS_HOLD_MS = 2_000;
/** And how much of the threads' time must pass waiting for calls meanwhile, not working. */
export const THREADS_WAITING = 0.8;
/**
 * A growing queue: its lowest level in each of these slices is clearly above the one before, this many times in a row.
 * Clearly: by a share of what Live calls growth in ten seconds (./healthWindow.ts), so at least two messages.
 */
export const QUEUE_SLICE_MS = 2_000;
export const QUEUE_RISES = 5;
/** Extra calls: how far back first tries and retries are counted, and the fewest retries worth a line. */
export const RETRY_WINDOW_S = 10;
export const MIN_RETRIES = 10;
const EPS = 1e-6;

interface Change {
  atMs: number;
  /** What changed, and what it was before this moment. */
  key?: string;
  before?: unknown;
  event: StoryEvent;
}

/** Faults, and components taken down or put back: taken from the engine's own setters, so the time is exact. */
function watchFaults(run: SimulationRun, diagram: DiagramFile): Change[] {
  const { engine } = run;
  const changes: Change[] = [];
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  const factors = new Map<string, number>();
  const rates = new Map<string, number>();
  const now = () => engine.metrics().time;
  const statuses = () => new Map(Object.entries(engine.frame().nodes).map(([id, n]) => [id, n.status]));
  /** Of several changes of one thing in one moment only the outcome happened, and none if it is as it was. */
  const change = (key: string, before: unknown, after: unknown, event: StoryEvent) => {
    const atMs = now();
    const same = changes.findIndex((c) => c.key === key && c.atMs === atMs);
    const was = same < 0 ? before : changes.splice(same, 1)[0].before;
    if (was !== after) changes.push({ atMs, key, before: was, event });
  };
  /** Whether its work takes time at all: a slowdown of anything else can't be seen. */
  const slowable = (id: string) => {
    const node = nodes.get(id)!;
    const props = resolveNodeProps(diagram, node, engine.effectiveProps(id));
    return (
      ["processor", "gateway", "store", "sink"].includes(stencilRole(node.stencil)) &&
      (props.latencyMs > 0 ||
        (props.resources?.cpuMsPerMessage ?? 0) > 0 ||
        // An outside API's own time, or that of one of its operations.
        [props.admission?.api, ...(props.admission?.endpoints ?? []).map((e) => e.behaviour)].some(
          (api) => (api?.latencyMs ?? 0) > 0,
        ))
    );
  };
  const tell = (fault: Fault, was: ReadonlyMap<string, NodeStatus>, is: ReadonlyMap<string, NodeStatus>) => {
    const target = faultTarget(fault);
    switch (fault.kind) {
      case "node":
        return status(target, was, is);
      case "boundary":
        // One inside another that is down, or an empty one, changes nothing.
        if ([...is].some(([id, now]) => now !== was.get(id)))
          change(`boundary:${target}`, !fault.down, fault.down, {
            kind: "boundary",
            boundary: target,
            down: fault.down,
          });
        return;
      case "slow": {
        const before = factors.get(target) ?? 1;
        factors.set(target, fault.factor);
        if (slowable(target))
          change(`slow:${target}`, before, fault.factor, {
            kind: "slow",
            node: target,
            factor: fault.factor,
          });
        return;
      }
      case "fail": {
        const before = rates.get(target) ?? 0;
        rates.set(target, fault.rate);
        change(`fail:${target}`, before, fault.rate, {
          kind: "fail",
          node: target,
          rate: fault.rate,
        });
        return;
      }
      case "link":
        return change(`link:${target}`, !fault.cut, fault.cut, { kind: "link", edge: target, cut: fault.cut });
      case "purge":
        changes.push({ atMs: now(), event: { kind: "purge", node: target } });
        return;
      case "deploy":
        // How it went is in the drill report.
        if (fault.strategy !== "undo") changes.push({ atMs: now(), event: { kind: "release", node: target } });
    }
  };
  const paused = new Set<string>();
  const status = (node: string, was: ReadonlyMap<string, NodeStatus>, is: ReadonlyMap<string, NodeStatus>) => {
    const after = is.get(node);
    const before = was.get(node);
    if (!after || after === before) return;
    if (after === "paused") paused.add(node);
    // What starts paused is meant to be (a dead-letter queue's reader), and so is its start.
    else if (before === "paused" && !paused.has(node) && after === "up") return;
    change(`status:${node}`, before, after, { kind: "status", node, status: after });
  };

  // The run is at its start, with what it starts with already done.
  const { faults = [], nodes: first } = engine.frame();
  const up = new Map(Object.keys(first).map((id) => [id, "up" as const]));
  const start = new Map(Object.entries(first).map(([id, n]) => [id, n.status]));
  for (const fault of faults) tell(fault, up, start);
  const down = faults.some((f) => f.kind === "boundary");
  const held = new Set(faults.flatMap((f) => (f.kind === "node" ? [f.node] : [])));
  for (const [node, status] of start)
    // Under a boundary that starts down, whether a component is also down itself isn't known.
    if (status === "down" && !held.has(node) && !down)
      changes.push({ atMs: 0, event: { kind: "status", node, status, start: true } });

  const { setFault, setNodeStatus } = engine;
  engine.setFault = (fault, applying) => {
    const was = statuses();
    let applied = false;
    setFault(fault, () => {
      applying?.();
      applied = true;
    });
    if (applied) tell(fault, was, statuses());
  };
  engine.setNodeStatus = (node, value) => {
    const was = statuses();
    setNodeStatus(node, value);
    status(node, was, statuses());
  };
  return changes;
}

/** Calls as they leave, which are first tries and which are retries. Scheduled ones that never leave don't count. */
class SentCalls extends CallPaths {
  /** By caller and callee: real calls in each second. */
  readonly #pairs = new Map<string, { from: string; to: string; first: number[]; again: number[] }>();
  readonly doubled = new Map<string, StoryMoment>();
  readonly #scale: number;
  constructor(scale: number) {
    super([]);
    this.#scale = scale;
  }
  override branch(...[call, edge, state, at]: Parameters<CallPaths["branch"]>): void {
    if (state !== "there") return;
    const from = edge.from.id;
    const to = edge.to.id;
    const key = JSON.stringify([from, to]);
    if (this.doubled.has(key)) return;
    let pair = this.#pairs.get(key);
    if (!pair) this.#pairs.set(key, (pair = { from, to, first: [], again: [] }));
    const branch = call.branches.get(edge.id)!;
    const units = representedOf(branch.represented === undefined ? call.work.message : branch, this.#scale);
    const second = Math.floor(at / 1000);
    const retry = (branch.attempt ?? 1) > 1;
    const counts = retry ? pair.again : pair.first;
    counts[second] = (counts[second] ?? 0) + units;
    if (!retry) return;
    const sum = (list: number[], end: number) => {
      let total = 0;
      for (let s = Math.max(0, end - RETRY_WINDOW_S + 1); s <= end; s++) total += list[s] ?? 0;
      return total;
    };
    const again = sum(pair.again, second);
    // Also against the ten seconds before: when the traffic stops, late retries meet almost no first tries.
    const first = Math.max(sum(pair.first, second), sum(pair.first, second - RETRY_WINDOW_S));
    if (again >= Math.max(MIN_RETRIES, 3 * this.#scale) - EPS && again >= first - EPS)
      this.doubled.set(key, { atMs: at, kind: "retries", from, to });
  }
}

interface Span {
  start: number;
  end: number;
}

/** When a queue grew: from the last moment it was near its old level, for as long as its lowest level kept rising. */
class Queue {
  readonly growths: Span[] = [];
  /** Which slice this is, and its levels so far. */
  #slice = 0;
  #levels: number[] = [];
  /** The slices that rose so far, from the one they rose from: the lowest level, and when it was last near that. */
  #rising: { low: number; at: number }[] = [];
  readonly #scale: number;
  constructor(scale: number) {
    this.#scale = scale;
  }
  read(level: number, now: number): void {
    // A slice ends with the step on its boundary.
    const slice = Math.ceil(now / QUEUE_SLICE_MS);
    if (slice !== this.#slice) this.#close();
    this.#slice = slice;
    this.#levels.push(level);
  }
  /** The run ended: its last slice counts if it is whole. */
  end(): void {
    if (this.#levels.length * SIM_TICK_MS >= QUEUE_SLICE_MS) this.#close();
  }
  #step(level: number): number {
    return queueGrowthThreshold(level, this.#scale) / QUEUE_RISES;
  }
  #close(): void {
    if (!this.#levels.length) return;
    const end = this.#slice * QUEUE_SLICE_MS;
    const low = this.#levels.reduce((a, b) => Math.min(a, b));
    const near = low + this.#step(low) + EPS;
    let after = 0;
    while (this.#levels[this.#levels.length - 1 - after] > near) after++;
    const last = this.#rising.at(-1);
    if (last && low < last.low + this.#step(last.low) - EPS) this.#rising = [];
    this.#rising.push({ low, at: end - after * SIM_TICK_MS });
    this.#levels = [];
    if (this.#rising.length > QUEUE_RISES + 1) this.growths.at(-1)!.end = end;
    else if (this.#rising.length === QUEUE_RISES + 1) {
      // A queue that settles at a few messages, and only then grows, starts to grow then.
      const rises = this.#rising.slice(1).map((slice, i) => slice.low - this.#rising[i].low);
      const first = rises.findIndex((rise) => rise >= Math.max(...rises) / 10);
      this.growths.push({ start: this.#rising[first].at, end });
    }
  }
}

/** When every thread of a component waited, and from then on requests waited for threads, not threads for requests. */
interface Threads {
  node: string;
  /** The queues it takes its work from. */
  feeds: readonly string[];
  since?: number;
  /** The time its threads spent waiting since then, and all the time they had. */
  waited: number;
  had: number;
  /** Such times while nothing waited at the component itself: told if one of its queues grew meanwhile. */
  held: Span[];
  /** When it began, the first time requests waited for a thread. */
  told?: number;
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

/** The story, in order of time; empty for a run with nothing to tell, undefined when it can't be told. */
export function tellStory({ context, untilMs, mark }: StoryRequest): StoryMoment[] | undefined {
  const { diagram, simulation } = context.origin;
  if (startWork(diagram, simulation) > FOLLOW_LIMITS.startWork) return;
  const scale = resolveScale(simulation.scale);
  const calls = new SentCalls(scale);
  const run = createHeadlessRun(diagram, simulation, { remaining: FOLLOW_LIMITS.messages }, context, calls);
  const { engine } = run;
  const changes = watchFaults(run, diagram);

  const roles = new Map(diagram.nodes.map((n) => [n.id, stencilRole(n.stencil)]));
  const compiled = compileTopology({ ...diagram, edges: flowEdges(diagram.edges) });
  const feeds = brokerFeeds(compiled, (id) => roles.get(id));
  // What a dead-letter queue holds stays there on purpose.
  const parks = new Set([...deadLetterRoutes(compiled).values()].filter((e) => !e.deny).map((e) => e.to));
  const queues = new Map<string, Queue>();
  const threads: Threads[] = [];
  for (const { id } of diagram.nodes) {
    const role = roles.get(id)!;
    const broker = brokerRole(role);
    if (role === "processor" || role === "gateway" || (broker && !parks.has(id))) queues.set(id, new Queue(scale));
    if (role === "processor") threads.push({ node: id, feeds: feeds.get(id) ?? [], waited: 0, had: 0, held: [] });
  }

  const waits = (node: string) => (engine.measure({ node, field: "backlog" }) ?? 0) > EPS;
  const readThreads = (now: number) => {
    let frame: ReturnType<typeof engine.frame> | undefined;
    for (const t of threads) {
      if (t.told !== undefined) continue;
      const usage = engine.threadUsage(t.node);
      // Only while it holds, or may begin, is it worth asking how many threads there are.
      if (!usage || (t.since === undefined && (usage.waiting <= 0 || usage.working > EPS))) continue;
      const { working, waiting } = usage;
      const { slots } = (frame ??= engine.frame()).nodes[t.node].threads!;
      const here = waits(t.node);
      if (t.since === undefined) {
        if (slots <= 0 || waiting < slots - EPS) continue;
        t.since = now;
        t.waited = t.had = 0;
      }
      t.waited += waiting;
      t.had += slots;
      const long = now - t.since >= THREADS_HOLD_MS;
      if (
        (working + waiting < slots - EPS && !here && !t.feeds.some(waits)) ||
        (long && t.waited < THREADS_WAITING * t.had)
      )
        t.since = undefined;
      else if (long && here) t.told = t.since;
      else if (long && t.feeds.length) {
        const last = t.held.at(-1);
        if (last?.start === t.since) last.end = now;
        else t.held.push({ start: t.since, end: now });
      }
    }
  };
  advanceHeadless(
    run,
    untilMs,
    () => {
      const { time } = engine.metrics();
      for (const [node, queue] of queues) queue.read((engine.measure({ node, field: "backlog" }) ?? 0) * scale, time);
      readThreads(time);
    },
    SIM_TICK_MS,
  );
  // A story of any other run would tell something nobody has seen.
  if (endMark(run.units.realSnapshot()) !== mark) return;
  for (const queue of queues.values()) queue.end();

  const moments: StoryMoment[] = changes.map(({ atMs, event, before }) => ({
    atMs,
    ...event,
    ...(((event.kind === "slow" && before !== 1) || (event.kind === "fail" && before !== 0)) && { again: true }),
  }));
  for (const { node, feeds, held, told } of threads) {
    const grew = feeds.flatMap((id) => queues.get(id)?.growths ?? []);
    const at = told ?? held.find((h) => grew.some((g) => g.start <= h.end && h.start <= g.end))?.start;
    if (at !== undefined) moments.push({ atMs: at, kind: "threads", node });
  }
  for (const [node, { growths }] of queues)
    if (growths.length) moments.push({ atMs: growths[0].start, kind: "queue", node });
  moments.push(...calls.doubled.values());
  // What was done after the run had ended isn't part of it. The sort keeps the order of what happened in one moment.
  return moments.filter((m) => m.atMs < untilMs).sort((a, b) => a.atMs - b.atMs || ORDER[a.kind] - ORDER[b.kind]);
}
