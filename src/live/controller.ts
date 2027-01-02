import { revisionAtLeast } from "../model/revisions";
import { RunHistory } from "./runHistory";
import type { Fault } from "../model/faults";
import { faultTimelineProblem } from "../model/faultRuntime";
import { draftProblem } from "./draftProblem";
import { simulationProjection } from "../sim/simulationContent";
import { additionOf, onlyRenames, withAddition, type Addition } from "../sim/additions";
import { JOINS } from "../sim/joins";
// The live view's model: one engine (free play) or one simulation run (a saved simulation), plus
// the playback state around it. Pure TypeScript with no DOM or React, so it is unit-tested directly.
// The UI drives it from requestAnimationFrame (`advance`) and reads `snapshot()` every frame;
// React components subscribe to `getState()`, which is republished at ~8 Hz while playing.
//
// Units: this is the live UI's conversion boundary. The engine simulates sampled dots (one dot =
// `scale` real messages). `snapshot()` stays sampled for particles and decorations; the published
// `state.snapshot` is converted once to real messages for every number people read, and manual
// injections take real counts (fractions of a dot carry over to the next injection).
//
// Every change to the run goes through `apply` and its control log (./controlLog.ts): each op is stamped with the
// tick it lands on. A scrub back or a rebuild runs the ticks again and applies the logged tweaks on their ticks, so
// they survive it; a seek back cuts the log there (what came after is a branch no longer taken).
//
// Fix verification (src/live/threadFixPlan.ts) replays the run as it actually played, which the log alone does not
// say (Inputs rewrite history only when they rebuild). So every change the controller makes to the running engine
// goes through `mutate` (src/sim/replayControls.ts): it is applied and kept, in order and with its time, in the
// engine's trail. The trail and the origin the engine was built from are the verification context.

import { resourceBudgetExceeded, MAX_LIFECYCLE_REPLICAS, LifecycleBudgetError } from "../model/resourceBudget";
import { flowEdges } from "../model/relations";
import type { DiagramFile, Simulation } from "../model/types";
import { createRealCountInjector } from "../sim/injection";
import { stencilRole } from "../stencils/roles";
import { createEngine, randomDraws, WorkBudgetError } from "../sim/engine";
import { assertRuntimes, needsRuntimes, startingCacheRates } from "../sim/cache/cacheBridge";
import {
  deepFreeze,
  dispatchReplayControl,
  untilDue,
  type ReplayControl,
  type TimedReplayControl,
  type VerificationContext,
  type VerificationOrigin,
} from "../sim/replayControls";
import { createSimulationRun } from "../sim/simulation";
import type {
  EngineOptions,
  InjectOptions,
  MessageTrace,
  NodeSimProps,
  NodeStatus,
  PartitionLag,
  RealSimSnapshot,
  SimEngine,
  SimSnapshot,
  SimulationRun,
  SimulationRunState,
  SimulationRunCheckpoint,
  TraceRequest,
} from "../sim/types";
import { realSnapshot, resolveMultiplier, resolveScale } from "../sim/units";
import { t } from "../i18n";
import { autoScale } from "../sim/scale";
import {
  effectiveSimulation,
  emptyInputs,
  freePlayProps,
  freePlayScale,
  freePlaySimulation,
  type LiveInputs,
} from "./playbackInputs";
import { hasCacheRules } from "../model/caching";
import { DEFAULT_SEED } from "./storm";
import { snapshotContinuity } from "./snapshotContinuity";
import { HealthWindow } from "./healthWindow";
import { CHECKPOINT_BYTES, MESSAGE_BYTES, trimCheckpoints } from "./checkpointRing";
import { own, replayed, tickTime, timeTick, type LiveOp, type LogEntry, type OpOrigin } from "./controlLog";

export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8] as const;
/** Sim time one press of "step" advances. */
export const STEP_MS = 250;
/** Recent message journeys kept for "Trace slowest" / "Trace one that dead-lettered" (bounded memory). */
export const TRACE_HISTORY = 160;

/** A live, engine-only change ("Kill", "Slow down ×5"...), kept so it can be saved to the diagram. */
export interface NodeTweak {
  props: NodeSimProps;
  status?: NodeStatus;
}

export interface LiveState {
  /** Requested settings are stopped until a successful rebuild replaces a refused run. */
  needsRestart: boolean;
  /** Recoverable run-wide CPU accounting refusal, also applies to manual/scripted bursts. */
  resourceError?: string;
  playing: boolean;
  speed: number;
  traffic: boolean;
  /** The selected simulation as saved (or the unsaved draft), or null for free play. */
  simulation: Simulation | null;
  /** Requested configuration; it runs only when `needsRestart` is false. */
  running: Simulation | null;
  /** The panel's what-if inputs (unsaved until "Save"). */
  inputs: LiveInputs;
  /** Real units: counters, rates, backlog and in-flight are real messages, not sampled dots. */
  snapshot: RealSimSnapshot;
  /** Real messages per dot in the running engine. */
  scale: number;
  run: SimulationRunState | null;
  tweaks: ReadonlyMap<string, NodeTweak>;
  configuration: Record<string, Record<string, unknown>>;
  /** Bumps whenever the engine is rebuilt (restart, new simulation, structural edit). */
  generation: number;
  /** Structural diagram basis applied to the session, including edits that need no rebuild. */
  diagramBasis: string;
  /** The message trace: what's followed (its journey so far) or what's awaited. Null when not tracing. */
  trace: LiveTrace | null;
}

export interface LiveTrace {
  /** The followed root message id (its journey may not have started yet after scrubbing back). */
  rootId?: number;
  /** Waiting for the next message at a node (or anywhere), or the next dead letter. */
  pending?: TraceRequest;
  /** A detached copy of the journey so far. */
  current?: MessageTrace;
}

/** A restorable sandbox over the running engine (see `LiveController.lookAhead`). */
export interface LookAhead {
  tracer: SimEngine["tracer"];
  /** A budget stopped this forecast; restore it and leave Live paused. */
  readonly refused: boolean;
  /** Simulation time now, ms. */
  time(): number;
  /** Advance `simMs` of simulated time. False when time can't move (a finished run). */
  step(simMs: number): boolean;
  /** Nothing more can happen (free play with no traffic and an empty system; a finished run). */
  idle(): boolean;
  /** A node's backlog or lag, in real messages. */
  lag(nodeId: string): number | undefined;
  /** The partition a message waits in, at a topic with a hot key. */
  partitionLag(nodeId: string, message: number): PartitionLag | undefined;
  /** Back to the checkpoint, exactly. */
  restore(): void;
}

/** A backward seek reports where the engine replay began. Forward seeks and other ops omit it. */
export type ReplayStart = { tick: number; rebuilt: boolean };
type OpListener = (entry: LogEntry, origin: OpOrigin, replayFrom?: ReplayStart) => void;

type TraceIntent = { kind: "idle" } | { kind: "root"; rootId: number } | { kind: "pending"; request: TraceRequest };

/** `joined`: what was added is in the run, which goes on. `back`: it was taken out again, and the run is where it was then. */
export type DiagramUpdate = "none" | "patched" | "joined" | "back" | "reloaded" | "refused";
export type SimulationSelection = "rejected" | "selected" | "selected-refused";

/** Shared simulation content, excluding props/scripts that the controller patches separately. */
export function structuralKey(d: DiagramFile): string {
  return JSON.stringify(simulationProjection(d, true));
}

// JSON object key order is not a property edit (including nested emission maps).
const valueKey = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
/** What the run takes from a node. What it would cost to run isn't part of running it. */
const propsKey = ({ costInputs: _, ...props }: Record<string, unknown> = {}) => valueKey(props) ?? "{}";
/** All that a run of Free play is made from: the diagram's structure and settings, and the inputs. */
const freeKey = (d: DiagramFile, inputs: LiveInputs) =>
  structuralKey(d) + JSON.stringify(d.nodes.map((n) => [n.id, propsKey(n.props)])) + valueKey(inputs);
/** What the panels read from the diagram and the run doesn't take: names, what things cost, and what to compare with. */
const besideKey = (d: DiagramFile) =>
  valueKey([d.prices, d.simulations, d.nodes.map((n) => [n.label, n.sublabel, n.description, n.props?.costInputs])]);
const withCost = ({ costInputs: _, ...props }: Record<string, unknown>, costInputs: unknown) =>
  costInputs === undefined ? props : { ...props, costInputs };

export interface ControllerOptions extends Pick<EngineOptions, "roleOf" | "maxParticles"> {
  /** Seed for free play; saved simulations use their own. Default 7. */
  seed?: number;
  /** Changes that need a rebuild (entry rates, dot scale) settle for this long first. Default 250; 0 = now. */
  replayDelayMs?: number;
}

/** Same script (traffic, timeline, scale, statuses…), ignoring what can be patched into a running run. */
function sameScript(a: Simulation, b: Simulation): boolean {
  const strip = (s: Simulation) => valueKey({ ...s, multipliers: undefined, setup: { ...s.setup, props: undefined } });
  return strip(a) === strip(b);
}

/**
 * Whether the simulation's script asks for any of these. Settings don't: they are theirs whenever they join. Nor do the
 * ids and titles of the script's own parts.
 */
function names({ setup, traffic, timeline, expectations }: Simulation, { nodes, edges }: Addition): boolean {
  const script = JSON.stringify([
    setup?.edges,
    setup?.status,
    timeline,
    traffic.map(({ node }) => node),
    expectations?.map(({ metric }) => metric),
  ]);
  return [...nodes, ...edges].some(({ id }) => script.includes(JSON.stringify(id)));
}

/** Every op kind is handled: a new one fails to compile until it is. */
function unreachable(op: never): void {
  void op;
}

/** What a live op by hand changes of a component, on top of what was changed before. */
function tweak(tweaks: Map<string, NodeTweak>, op: LiveOp): Map<string, NodeTweak> {
  if (op.kind !== "status" && op.kind !== "props") return tweaks;
  const before = tweaks.get(op.node) ?? { props: {} };
  return tweaks.set(op.node, {
    ...before,
    ...(op.kind === "status" ? { status: op.status } : { props: { ...before.props, ...op.patch } }),
  });
}

/** What joined a run, and when. */
interface Join {
  op: LiveOp & { kind: "extend" };
  time: number;
  /** How many pausing notes of that moment were passed by then. */
  passed: number;
  /** For Undo: what the run was made from just before it. */
  key: string;
  bytes: number;
  /** Free play's way back to it. Gone when later ones took its room. */
  back?: () => void;
}
const isExtend = ({ op }: { op: { kind: string } }) => op.kind === "extend";
/** A change that a run played again has from its start. */
const isSetting = ({ op }: LogEntry) => ["patch", "commit", "inputs", "base"].includes(op.kind);

export class LiveController {
  #opts: ControllerOptions;

  #diagram: DiagramFile;
  /** What runs: the selected simulation with the panel's inputs applied. */
  #sim: Simulation | null = null;
  /** The selected simulation as saved (or the unsaved draft); null in free play. */
  #base: Simulation | null = null;
  #inputs: LiveInputs = emptyInputs();
  /** Free play: the engine props the inputs currently override, and the dot scale. */
  #freeApplied: Record<string, Record<string, unknown>> = {};
  #freeScale = 1;
  #replayFrame: (() => void) | undefined;
  #replayTarget: number | null = null;
  /** A seek redirecting an Inputs replay is logged once, on the tick the new run actually reaches. */
  #replaySeek?: { origin: OpOrigin; fromTick: number; restored?: ReplayStart };
  #replayTimer: ReturnType<typeof setTimeout> | undefined;
  private engine!: SimEngine;
  private runner: SimulationRun | null = null;
  #snap!: SimSnapshot;
  #continuity = {};
  #real: RealSimSnapshot | null = null;
  /** As of the published snapshot, of the topics asked about (partitionLag). */
  readonly #partitions = new Map<string, PartitionLag | undefined>();
  /** Asked about since the last publish. Each publish counts these and starts over, so a closed card costs nothing. */
  readonly #partitionsAsked = new Set<string>();
  #health = new HealthWindow();
  /** Free play's fractional injection credit per node and type (runs keep their own). */
  #injector!: ReturnType<typeof createRealCountInjector>;
  /**
   * Full-run checkpoints, each with the log position it was taken at (ops after it are replayed on restore) and the
   * trail's length then.
   */
  private checkpoints: {
    cp: SimulationRunCheckpoint;
    seq: number;
    trail: number;
    health: ReturnType<HealthWindow["checkpoint"]>;
    bytes: number;
  }[] = [];
  #checkpointAt = 0;
  /** What joined this run, oldest first. After a seek back the last ones wait for their moment again (#waiting). */
  #joins: Join[] = [];
  /** Set by updateDiagram: what was added made the run start again, as it isn't the first reader of a topic or queue. */
  joinRefused = false;
  #log: LogEntry[] = [];
  #seq = 0;
  /** The last logged op the engine's state reflects: `seq` live, behind it while a replay catches up. */
  #applied = 0;
  /** Logged tweaks a newer panel or diagram edit replaced, by seq: the props keys (and "status") replay skips. */
  #superseded = new Map<number, Set<string>>();
  /** Live tweaks that arrived while a replay was catching up: applied, in order, on the tick it reaches. */
  #queued: { op: LiveOp; origin: OpOrigin }[] = [];
  #run = 0;
  /** Who the ops being made now come from (`as`). */
  #origin: OpOrigin = "user";
  #opListeners = new Set<OpListener>();
  #runState: SimulationRunState | null = null;
  #dirty = true;
  #playing = false;
  /** Slow motion holds live still (see `hold`): play, step, continue and seek wait. */
  #held = false;
  #release?: () => void;
  #speed = 1;
  #traffic = false;
  /** The switch when this run began. What is done by hand from there is in the log (#stateAt). */
  #initialTraffic = false;
  /** Slow motion has the engine ahead of the run: what it reads isn't the run's until that is over. */
  #ahead?: number;
  /** What the current engine was built from, detached (see `verificationContext`). */
  #runOrigin!: VerificationOrigin;
  #initialInputs!: LiveInputs;

  /** Inputs at engine construction determine dot scale even after a tick-zero edit. */
  get initialInputs(): LiveInputs {
    return this.#initialInputs;
  }
  /** Every control applied to the current engine since it was built, in order; checkpoints remember its length. */
  #trail: TimedReplayControl[] = [];
  /** Increases with every change to the origin or the trail, and whenever a rebuild is pending. */
  #revision = 0;
  #context: VerificationContext | undefined;
  #generation = 0;
  readonly runHistory = new RunHistory();
  #tweaks = new Map<string, NodeTweak>();
  #listeners = new Set<() => void>();
  #state!: LiveState;
  #resourceError?: string;
  #needsRestart = false;
  #structKey: string;
  #nodeProps = new Map<string, string>();

  constructor(diagram: DiagramFile, opts: ControllerOptions = {}) {
    this.#opts = opts;

    this.#diagram = diagram;
    this.#structKey = structuralKey(diagram);
    this.#rememberProps(diagram);
    this.#newRun();
    if (this.#build() === "refused") throw new Error("Initial free-play build refused");
    this.publish();
  }

  // ---------------------------------------------------------------- the control log

  /**
   * The run clock in whole ticks. Until a sliced seek lands, keep the clock at the last committed
   * position: a guest joining now must be able to reach the Inputs op before receiving the seek.
   * The snapshot reports the engine's progress through the slices.
   */
  get tick(): number {
    return this.#ahead ?? this.#replaySeek?.fromTick ?? timeTick(this.engine.metrics().time);
  }

  /** The run the log belongs to (bumps on restart, another simulation and a structural edit). */
  get runId(): number {
    return this.#run;
  }

  /** This run's ops so far, in order. */
  controlLog(): readonly LogEntry[] {
    return this.#log;
  }

  /** Only losses actually caused by the simulation's explicitly overridden deadlines are expected. */
  expectedTimeoutLosses(): Record<string, number> {
    const edges = new Set(
      Object.entries(this.#sim?.setup?.edges ?? {})
        .filter(([, setup]) => !!setup.caller?.deadlineMs)
        .map(([id]) => id),
    );
    return Object.fromEntries(
      Object.entries(this.engine.timeoutLosses(edges)).map(([id, count]) => [id, count * this.scale]),
    );
  }

  /**
   * Changes whenever a same-seed replay of this run would change: a control, an input or diagram edit patched in, a
   * seek, a rebuild (pending or done). Time passing and the simulation's own timeline never change it.
   */
  get verificationRevision(): number {
    return this.#revision;
  }

  /**
   * The run as it played, for a same-seed replay (src/sim/headless.ts): the origin its engine was built from and
   * every control since, in order. Immutable, and the same object until the revision changes. Only meaningful while
   * the engine is at its logged state (not `busy`, not `needsRestart`).
   */
  verificationContext(): VerificationContext {
    return (this.#context ??= Object.freeze({
      revision: this.#revision,
      origin: this.#runOrigin,
      controls: Object.freeze([...this.#trail]),
    }));
  }

  #invalidateVerification(): void {
    this.#revision++;
    this.#context = undefined;
  }

  /**
   * Applies one change to the running engine and keeps it in the trail, at the engine's time. A change a budget
   * refuses is validated before it touches the run (src/sim/simulation.ts `transaction`), so it isn't kept.
   */
  #mutate(op: ReplayControl): void {
    const runner = this.runner;
    const time = this.engine.metrics().time;
    this.#invalidateVerification();
    dispatchReplayControl(op, {
      engine: this.engine,
      resume: () => runner?.resume(),
      inject: (node, count, opts) => this.#injectReal(node, count, opts),
      setMultipliers: runner ? (patch) => runner.setMultipliers(patch) : undefined,
      extend: (added) => (runner ?? this.engine).extend(added),
    });
    this.#dirty = true;
    this.#trail.push(deepFreeze({ time, op: structuredClone(op) }));
  }

  /** Each op as it's logged, with who made it (shared Live sends them; nothing else listens yet). */
  onOp(listener: OpListener): () => void {
    this.#opListeners.add(listener);
    return () => this.#opListeners.delete(listener);
  }

  /** Runs `fn` with the ops it makes attributed to `origin` (a document sync, the room's host). */
  as<T>(origin: OpOrigin, fn: () => T): T {
    const was = this.#origin;
    this.#origin = origin;
    try {
      return fn();
    } finally {
      this.#origin = was;
    }
  }

  /** A replay or a rebuild is on its way or under way: the engine isn't at the logged ops' state yet. */
  get busy(): boolean {
    return this.#replayTarget !== null || this.#replayTimer !== undefined;
  }

  /**
   * One of the room's host's ops (Watch together), applied here as the host's controller applied it, on the same
   * tick, through the same methods, and logged as remote. A seek goes to the tick the host's seek reached. Ops that
   * start a run (restart, another simulation, a structural edit) do nothing here: the follower rebuilds from the
   * run's start.
   */
  applyRemote(entry: { tick: number; op: LiveOp }): void {
    const op = entry.op;
    this.as("remote", () => {
      switch (op.kind) {
        case "play":
          return this.setPlaying(op.on);
        case "speed":
          return this.setSpeed(op.speed);
        case "step":
          return this.step(op.simMs);
        case "seek":
          return this.seek(tickTime(entry.tick));
        case "resume":
          return this.resume();
        case "inputs":
          return this.setInputs(op.inputs);
        case "base":
          return this.setBase(op.simulation);
        case "commit":
          return this.commitInputs(op.simulation, op.props ? this.#withProps(op.props) : undefined);
        case "patch":
          return this.#patchRemote(op.patches, op.statuses, op.nodes ?? {});
        case "traffic":
          return this.setTraffic(op.on);
        case "inject":
          return this.inject(op.node, op.count, op.opts);
        case "injectSources":
          this.injectAtSources(op.count);
          return;
        case "sendOne":
          return this.sendOne(op.node, op.type);
        case "fault":
          return this.setFault(op.fault);
        case "status":
          return this.setNodeStatus(op.node, op.status);
        case "props":
          return this.setNodeProps(op.node, op.patch);
        case "restart":
        case "select":
        case "reload":
          return;
        case "extend":
          // By the same way as at the host. LiveFollower looks whether it joined.
          if (JOINS) this.updateDiagram(withAddition(this.#diagram, op), true);
          return;
        default:
          return unreachable(op);
      }
    });
  }

  /** The diagram with these node props (by id) in place of its own. What a node would cost stays its own. */
  #withProps(props: Record<string, Record<string, unknown>>): DiagramFile {
    return {
      ...this.#diagram,
      nodes: this.#diagram.nodes.map((n) =>
        props[n.id] ? { ...n, props: withCost(props[n.id], n.props?.costInputs) } : n,
      ),
    };
  }

  /**
   * Shared Live's catch-up: the run forward to `tick` (never back), neither logged nor published (the caller
   * publishes once per slice). Playing on, it stops at a pausing note, as the host's run did (the host's resume op
   * passes it); on the way to a seek's target (`seeking`) it passes them, as the host's seek did.
   */
  advanceTo(tick: number, seeking = false): void {
    if (this.#needsRestart || this.#held || this.#replayTarget !== null) return;
    const target = tickTime(tick);
    if (this.runner) {
      for (let guard = 0; guard < 10_000; guard++) {
        const s = this.runner.state();
        if (s.done || s.time >= target - 5) break;
        if (s.waiting) {
          if (!seeking) break;
          if (!this.#updateRunner(() => this.#mutate({ kind: "resume" }))) return;
          continue;
        }
        const before = s.time;
        if (!this.#updateRunner(() => this.#step(Math.min(1000, target - s.time) / this.#speed))) return;
        this.#dirty = true;
        this.#captureCheckpoint();
        if (this.runner.state().time <= before) break;
      }
    } else {
      const ms = target - this.engine.metrics().time;
      if (ms > 0 && !this.#updateRunner(() => this.engine.step(ms / this.#speed))) return;
      this.#dirty = true;
    }
  }

  /** Simulated ms a seek to `targetMs` would run at once: forward from now, or back from the nearest checkpoint. */
  seekCost(targetMs: number): number {
    const now = this.engine.metrics().time;
    if (targetMs >= now - 1) return Math.max(0, targetMs - now);
    const found = [...this.checkpoints].reverse().find((p) => p.cp.time <= targetMs);
    return targetMs - (found ? found.cp.time : 0);
  }

  /**
   * What a run digest is made of, detached (src/sim/digest.ts `snapshotDigest`): two runs that played the same
   * ticks with the same ops agree on it, in any browser. Shared Live loads the digest with its own code.
   */
  digestInputs(): { snapshot: SimSnapshot; draws: number } {
    return { snapshot: this.engine.snapshot(), draws: randomDraws(this.engine) };
  }

  /**
   * Applies an engine tweak now and logs it on this tick. While a replay is catching up it waits, in order, for the
   * tick the replay is heading for (the replay keeps its slices: nothing runs it to the end at once).
   */
  #apply(op: LiveOp): void {
    this.#settle();
    if (this.#needsRestart) return;
    // Behind a replay, or behind earlier ops still waiting (a refused Continue): in order, after them.
    if (this.#replayTarget !== null || this.#queued.length) {
      this.#queued.push({ op: own(op), origin: this.#origin });
      this.publish();
      return;
    }
    if (this.#tooEarly(op) || !this.#updateRunner(() => this.#execute(op))) return;
    this.#record(op);
    this.#dirty = true;
    this.publish();
  }

  /**
   * The replay reached its tick: the tweaks that waited for it apply and are logged there, in order. A Continue the
   * resource budget refuses stops here: it and the rest keep waiting for a retry (Continue again) or a cancel.
   */
  #applyQueued(): void {
    while (!this.#needsRestart && this.#queued.length) {
      const { origin } = this.#queued[0];
      const op = structuredClone(this.#queued[0].op) as LiveOp;
      if (this.#tooEarly(op)) {
        this.#queued.shift();
        continue;
      }
      if (op.kind === "resume") {
        if (!this.#continueRun()) return;
      } else if (!this.#updateRunner(() => this.#execute(op))) return;
      this.#queued.shift();
      this.#record(op, origin);
    }
  }

  /** Continue after a pausing note, guarded: a lifecycle budget refusal becomes the recoverable error state. */
  #continueRun(): boolean {
    return this.#updateRunner(() => this.#execute({ kind: "resume" }));
  }

  /** A rebuild keeps ops at its destination. Until a seek lands, Play must still reach a paused guest there. */
  get #opTick(): number {
    return this.#replayTarget !== null && !this.#replaySeek ? timeTick(this.#replayTarget) : this.tick;
  }

  /** Logs an op on this tick. The log keeps its own frozen copy, and only the latest Inputs snapshot. */
  #record(op: LiveOp, origin = this.#origin, replayFrom?: ReplayStart, tick = this.#opTick): void {
    this.#settle();
    const entry: LogEntry = Object.freeze({ run: this.#run, seq: ++this.#seq, tick, op: own(op) });
    if (op.kind === "inputs") this.#log = this.#log.filter((e) => e.op.kind !== "inputs");
    this.#log.push(entry);
    // Live, every op is reflected at once; a replay advances `applied` as it reaches each one.
    if (this.#replayTarget === null) this.#applied = this.#seq;
    for (const listener of this.#opListeners) listener(entry, origin, replayFrom);
  }

  /**
   * What was set by hand as of the logged op `seq`, by the log alone: what a seek, a rebuild, an undo and a checkpoint start
   * from. What those fields say now may be from later.
   */
  #stateAt(seq = Infinity): { traffic: boolean; tweaks: Map<string, NodeTweak> } {
    let traffic = this.#initialTraffic;
    const tweaks = new Map<string, NodeTweak>();
    for (const entry of this.#log) {
      if (entry.seq > seq) break;
      const { kind } = entry.op;
      if (kind !== "traffic" && kind !== "status" && kind !== "props") continue;
      const op = this.#replayOp(entry);
      if (op?.kind === "traffic") traffic = op.on;
      else if (op) tweak(tweaks, op);
    }
    return { traffic, tweaks };
  }

  /** The engine is as it was after the logged op `seq`. */
  #standAt(seq: number): void {
    this.#applied = seq;
    ({ traffic: this.#traffic, tweaks: this.#tweaks } = this.#stateAt(seq));
  }

  /**
   * Ends slow motion's look ahead. Whatever changes the run or what's followed in it does this first, and so does all
   * that is logged or published: nobody may see what was only recorded.
   */
  #settle(): void {
    if (this.#ahead !== undefined) this.#release?.();
  }

  /** A new run: its log starts empty. The switch stays as the person has it. */
  #newRun(): void {
    this.#traffic = this.#initialTraffic = this.#stateAt().traffic;
    this.#invalidateVerification();
    this.#run++;
    this.#seq = 0;
    this.#applied = 0;
    this.#log = [];
    this.#superseded = new Map();
    this.#queued = [];
  }

  /**
   * A panel or diagram edit replaced these props (and statuses) from now on: older logged tweaks of the same
   * node and key no longer apply when the run is replayed, so the newer choice keeps precedence.
   */
  #supersede(changed: ReadonlyMap<string, ReadonlySet<string>>): void {
    if (!changed.size) return;
    // Tweaks still waiting on a replay: the same keys go, the rest (and the order) stay.
    this.#queued = this.#queued.flatMap((q): { op: LiveOp; origin: OpOrigin }[] => {
      const op = q.op;
      const keys = (op.kind === "props" || op.kind === "status") && changed.get(op.node);
      if (!keys) return [q];
      if (op.kind === "status") return keys.has("status") ? [] : [q];
      if (op.kind !== "props") return [q];
      const patch = Object.fromEntries(Object.entries(op.patch).filter(([k]) => !keys.has(k)));
      return Object.keys(patch).length ? [{ ...q, op: { ...op, patch: patch as NodeSimProps } }] : [];
    });
    for (const e of this.#log) {
      if (e.op.kind !== "props" && e.op.kind !== "status") continue;
      const keys = changed.get(e.op.node);
      if (!keys) continue;
      const hit =
        e.op.kind === "props"
          ? Object.keys(e.op.patch).filter((k) => keys.has(k))
          : keys.has("status")
            ? ["status"]
            : [];
      if (!hit.length) continue;
      const set = this.#superseded.get(e.seq) ?? new Set<string>();
      for (const k of hit) set.add(k);
      this.#superseded.set(e.seq, set);
    }
  }

  /** The node props keys whose values differ between two override maps (by node). */
  static #changedKeys(
    before: Record<string, Record<string, unknown>> | undefined,
    after: Record<string, Record<string, unknown>> | undefined,
  ): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const id of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
      const a = before?.[id] ?? {},
        b = after?.[id] ?? {};
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
        (k) => valueKey(a[k]) !== valueKey(b[k]),
      );
      if (keys.length) out.set(id, new Set(keys));
    }
    return out;
  }

  /** A logged op as a replay applies it: a copy, without what a newer edit superseded (null: nothing left). */
  #replayOp(entry: LogEntry): LiveOp | null {
    const gone = this.#superseded.get(entry.seq);
    const op = structuredClone(entry.op) as LiveOp;
    if (op.kind === "extend") return this.#asNow(op);
    if (!gone) return op;
    if (op.kind === "status") return gone.has("status") ? null : op;
    if (op.kind !== "props") return op;
    const patch = Object.fromEntries(Object.entries(op.patch).filter(([k]) => !gone.has(k)));
    return Object.keys(patch).length ? { ...op, patch: patch as NodeSimProps } : null;
  }

  /** What an engine op does, live or replayed on its tick. */
  #execute(op: LiveOp): void {
    switch (op.kind) {
      case "resume":
        // Kept even with no note waiting (it changes nothing there, live or replayed): its place in the order counts.
        return this.#mutate(op);
      case "traffic":
        this.#traffic = op.on;
        return this.#mutate(op);
      case "inject":
      case "sendOne":
      case "fault":
        return this.#mutate(op);
      case "extend": {
        // What a simulation or the Inputs set comes over the diagram's own, as at the start.
        const set = this.#sim?.setup?.props ?? {};
        this.#mutate({
          ...op,
          nodes: op.nodes.map((n) => (set[n.id] ? { ...n, props: { ...n.props, ...set[n.id] } } : n)),
        });
        // A number of replicas from there holds off the autoscaler, which only a change of settings does.
        const patches = op.nodes.flatMap(({ id }) => (set[id] ? [[id, set[id] as NodeSimProps] as const] : []));
        if (patches.length) this.#mutate({ kind: "configuration", patches: Object.fromEntries(patches) });
        return;
      }
      case "injectSources":
        for (const id of this.#sourceIds()) this.#mutate({ kind: "inject", node: id, count: op.count });
        return;
      case "status":
      case "props":
        this.#mutate(op);
        this.#tweaks = tweak(new Map(this.#tweaks), op);
        return;
      default:
        return;
    }
  }

  /** The logged tweaks after `seq` up to `tick`, to replay in order as the run reaches each one's tick. */
  #pendingAfter(seq: number, tick = Infinity): LogEntry[] {
    return this.#log.filter((e) => e.seq > seq && e.tick <= tick && replayed(e));
  }

  /** The logged tweaks after `seq` up to `tick`, timed for the shared replay boundaries (src/sim/replayControls.ts). */
  #timedPending(seq: number, tick = Infinity): { time: number; entry: LogEntry }[] {
    return this.#pendingAfter(seq, tick).map((entry) => ({ time: tickTime(entry.tick), entry }));
  }

  /**
   * Applies the pending ops whose tick the run has reached, in order; returns the next cursor. `applied` follows.
   * Callers pass a pausing note only after this, as a headless replay does.
   */
  #reapply(pending: readonly { time: number; entry: LogEntry }[], cursor: number): number {
    const now = this.engine.metrics().time;
    for (; cursor < pending.length && pending[cursor].time <= now; cursor++) {
      const { entry, time } = pending[cursor];
      if (isExtend(entry) && this.#noteFirst(time)) break;
      const op = this.#replayOp(entry);
      if (op) this.#execute(op);
      this.#applied = entry.seq;
    }
    return cursor;
  }

  /** As it joins again: with the settings its components have by now, as everything else has in a rebuilt run. */
  #asNow<T extends LiveOp & { kind: "extend" }>(op: T): T {
    const now = new Map(this.#diagram.nodes.map((n) => [n.id, n.props]));
    // None at all is a setting too: they were cleared.
    return { ...op, nodes: op.nodes.map((n) => ({ ...n, props: now.has(n.id) ? now.get(n.id) : n.props })) };
  }

  /** What joined this run later than it is now. What the log still has comes from there (#reapply). */
  #waiting(logged = true): Join[] {
    if (!JOINS || !this.#joins.length) return [];
    const there = this.#trail.filter(isExtend).length;
    return this.#joins.slice(Math.max(there, logged ? this.#log.filter(isExtend).length : 0));
  }

  /** The diagram's components that are in the run by now. */
  #present() {
    const { nodes } = this.#diagram;
    return JOINS && this.#joins.length ? nodes.filter(({ id }) => this.inRun(id)) : nodes;
  }

  /** Whether a component or connection of the diagram is in the run by now: it may still wait for its moment. */
  inRun(id: string): boolean {
    return !this.#waiting(false).some(({ op }) => [...op.nodes, ...op.edges].some((x) => x.id === id));
  }

  /** Nothing can be done yet to what still waits for its moment. */
  #tooEarly(op: LiveOp): boolean {
    const on = (op.kind === "fault" ? op.fault : op) as { node?: string; edge?: string };
    const id = on.node ?? on.edge;
    return id !== undefined && !this.inRun(id);
  }

  /** Whether something joined this run on its way, or will again. */
  get hasJoins(): boolean {
    return this.#joins.length > 0;
  }

  /** When a component joined this run on its way, in simulation ms. `waits`: a seek went to before it. */
  joinOf(nodeId: string): { atMs: number; waits: boolean } | undefined {
    const join = this.#joins.find(({ op }) => op.nodes.some((n) => n.id === nodeId));
    return join && { atMs: join.time, waits: this.#waiting(false).includes(join) };
  }

  /** Set by who shares this run: whether the others can be sent this addition. */
  sendable: (op: LiveOp) => boolean = () => true;

  /** Others follow this run, or this is someone else's. */
  get #shared(): boolean {
    return this.#opListeners.size > 0;
  }

  /** What waits for this moment of a saved simulation joins it: after the same notes as the first time. */
  #letIn(log = true): void {
    for (const { op, time } of this.#waiting()) {
      if (this.engine.metrics().time < time || this.#noteFirst(time)) return;
      this.#execute(this.#asNow(op));
      if (!log) continue;
      this.#record(op, this.#origin, undefined, timeTick(time));
      this.#applied = this.#seq;
    }
  }

  /** How many times the run went on behind a note at this moment so far. */
  #continued = (time: number) => this.#trail.filter((e) => e.op.kind === "resume" && e.time === time).length;

  /** Whether the next addition came after a note of its moment that still waits. */
  #noteFirst = (time: number): boolean =>
    this.#joins[this.#trail.filter(isExtend).length].passed > this.#continued(time) && this.runner!.state().waiting;

  /**
   * A replay stopped at a note of the very moment something joined, before it: that waits again, and what was done by hand
   * after it is gone.
   */
  #behindNote(): void {
    const ahead = JOINS && this.#log.filter(isExtend)[this.#trail.filter(isExtend).length];
    if (ahead) this.#log = this.#log.filter((e) => e.seq < ahead.seq);
  }

  /** Steps a saved simulation. What waits joins it on the way, at its moment. */
  #step(wallMs: number, log = true): void {
    const runner = this.runner!;
    if (JOINS && this.#joins.length) {
      this.#letIn(log);
      for (let next; (next = this.#waiting()[0]);) {
        const until = (next.time - this.engine.metrics().time) / this.#speed;
        if (!(until <= wallMs)) break;
        if (until > 0) runner.step(until);
        wallMs -= until;
        this.#letIn(log);
        // A note pauses here, or the run ended.
        if (this.#waiting()[0] === next) return;
      }
    }
    if (wallMs > 0) runner.step(wallMs);
    if (JOINS && this.#joins.length) this.#letIn(log);
  }

  /** Sim ms until the next pending op's tick (Infinity when none): a step never runs past it. */
  #untilNext(pending: readonly { time: number }[], cursor: number): number {
    return untilDue(pending, cursor, this.engine.metrics().time);
  }

  // ---------------------------------------------------------------- reading

  /** Latest engine snapshot; recomputed at most once per advance / action. */
  snapshot(): SimSnapshot {
    if (this.#dirty && this.#ahead === undefined) {
      this.#snap = this.engine.snapshot();
      snapshotContinuity.set(this.#snap, this.#continuity);
      this.#runState = this.runner?.state() ?? null;
      this.#real = null;
      this.#dirty = false;
    }
    return this.#snap;
  }

  /** The latest snapshot in real units (converted once per change). */
  realSnapshot(): RealSimSnapshot {
    const snap = this.snapshot();
    return (this.#real ??= realSnapshot(snap));
  }

  /** What an expectation on this metric would read now. */
  measure: SimEngine["measure"] = (metric) => this.engine.measure(metric);

  /** Real messages represented by one sampled dot. */
  get scale(): number {
    return resolveScale(this.snapshot().scale);
  }

  getState = (): LiveState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Rebuilds the published state and tells subscribers. Called by actions and the UI clock. */
  publish(): void {
    this.#settle();
    const snapshot = this.realSnapshot();
    this.runHistory.sample(snapshot, this.#generation);
    this.#health.observe(snapshot, this.#generation, this.#diagram.edges, this.runner?.state().done);
    const configuration = this.engine.configuration();
    // Inputs, diagram edits, timeline actions and seeking can supersede a live tweak.
    // Keep only keys still present in the engine, preserving unrelated tweaks and old snapshots.
    for (const [id, tweak] of this.#tweaks) {
      const props = Object.fromEntries(
        Object.entries(tweak.props).filter(([key, value]) => valueKey(value) === valueKey(configuration[id]?.[key])),
      );
      const status = tweak.status === snapshot.nodes[id]?.status ? tweak.status : undefined;
      if (Object.keys(props).length === Object.keys(tweak.props).length && status === tweak.status) continue;
      this.#tweaks = new Map(this.#tweaks);
      if (Object.keys(props).length || status) this.#tweaks.set(id, { props, ...(status ? { status } : {}) });
      else this.#tweaks.delete(id);
    }
    this.#state = {
      needsRestart: this.#needsRestart,
      resourceError:
        this.#resourceError ?? (this.engine.trafficLimit() === "resources" ? t("autoscaling.cpuBudget") : undefined),
      scale: resolveScale(snapshot.scale),
      playing: this.#playing,
      speed: this.#speed,
      // A traffic change waiting on a replay shows as chosen (a second press reverses it).
      traffic: (this.#queuedTraffic() ?? this.#traffic) && !this.engine.trafficLimit(),
      simulation: this.#base,
      running: this.#sim,
      inputs: this.#inputs,
      snapshot,
      run: this.#runState,
      tweaks: this.#tweaks,
      configuration,
      generation: this.#generation,
      diagramBasis: this.#structKey,
      trace: this.#readTrace(),
    };
    // Only what something on screen asked about since the last publish: counting goes over every waiting message.
    this.#partitions.clear();
    for (const id of this.#partitionsAsked)
      this.#partitions.set(id, this.#readPartitionLag(id, resolveScale(snapshot.scale)));
    this.#partitionsAsked.clear();
    for (const l of this.#listeners) l();
  }

  #queuedTraffic(): boolean | undefined {
    for (let i = this.#queued.length - 1; i >= 0; i--) {
      const op = this.#queued[i].op;
      if (op.kind === "traffic") return op.on;
    }
    return undefined;
  }

  get isPlaying(): boolean {
    return this.#playing;
  }

  /**
   * The run's settings as they are now, published or not (an op's listeners hear it before the state is
   * republished): the selected simulation, traffic, the what-ifs, speed and play.
   */
  get settings(): {
    simulation: Simulation | null;
    traffic: boolean;
    inputs: LiveInputs;
    speed: number;
    playing: boolean;
  } {
    return {
      simulation: this.#base,
      traffic: this.#traffic,
      inputs: this.#inputs,
      speed: this.#speed,
      playing: this.#playing,
    };
  }

  /** The saved simulation's run as it is now (waiting at a note, finished), published or not; null in free play. */
  get runNow(): SimulationRunState | null {
    this.snapshot();
    return this.#runState;
  }

  get currentDiagram(): DiagramFile {
    return this.#diagram;
  }

  // ---------------------------------------------------------------- message trace

  /** The followed root message id, read every frame by the particle renderer. */
  get tracedRoot(): number | undefined {
    return this.engine.tracer.followed();
  }

  /** Follow the next message to arrive at (or start from) a node; anywhere when omitted. */
  traceNext(nodeId?: string): void {
    this.#settle();
    this.engine.tracer.request({ next: "message", node: nodeId });
    this.publish();
  }

  /** Follow a message on screen (a clicked particle). False when it's no longer in the system. */
  traceMessage(messageId: number): boolean {
    this.#settle();
    const root = this.engine.tracer.follow(messageId);
    this.publish();
    return root !== undefined;
  }

  /** Follow the slowest finished journey still remembered. False when none has finished yet. */
  traceSlowest(): boolean {
    this.#settle();
    let best: { rootId: number; ms: number } | undefined;
    for (const s of this.engine.tracer.recent()) {
      if (!s.done || s.partial || s.endedAt === undefined) continue;
      const ms = s.endedAt - s.startedAt;
      if (!best || ms > best.ms) best = { rootId: s.rootId, ms };
    }
    if (best) this.engine.tracer.followRoot(best.rootId);
    this.publish();
    return !!best;
  }

  /**
   * Follow the message that dead-lettered most recently, or wait for the next one. By dead-letter time,
   * not creation order: an older message can dead-letter after a newer one (more deliveries, a longer path).
   */
  traceDeadLettered(): "now" | "waiting" {
    this.#settle();
    let hit: { rootId: number; at: number } | undefined;
    for (const s of this.engine.tracer.recent()) {
      // Ties go to the later record, as a newer message would have won before.
      if (s.deadLetteredAt !== undefined && (!hit || s.deadLetteredAt >= hit.at))
        hit = { rootId: s.rootId, at: s.deadLetteredAt };
    }
    if (hit) this.engine.tracer.followRoot(hit.rootId);
    else this.engine.tracer.request({ next: "deadletter" });
    this.publish();
    return hit ? "now" : "waiting";
  }

  /** One sampled message at a node, whatever the dot scale ("Send one now" while a trace waits there). */
  sendOne(nodeId: string, type?: string): void {
    this.#apply({ kind: "sendOne", node: nodeId, ...(type ? { type } : {}) });
  }

  endTrace(): void {
    this.#settle();
    if (!this.engine.tracer.followed() && !this.engine.tracer.pending()) return;
    this.engine.tracer.clear();
    this.publish();
  }

  /**
   * Slow motion owns the engine while it records ahead and replays (src/live/slowmo/session.ts):
   * held, live stays paused and play, step, continue and seek do nothing, whichever control asks.
   * Rebuilds (restart, a structural edit) still happen; slow motion drops itself then. `release` ends it first when
   * something joins the run.
   */
  hold(on: boolean, release?: () => void): void {
    this.#held = on;
    this.#release = release;
  }

  get isHeld(): boolean {
    return this.#held;
  }

  /**
   * Slow motion's look-ahead: checkpoint the whole run now, let the caller step simulated time and
   * read the tracer, then `restore()` exactly. Pausing notes on the way pass, as in `seek`, and the
   * timeline's trace actions wait, so the tracer keeps the caller's message. Call it held (`hold`);
   * nothing is published until `restore()`.
   */
  lookAhead(): LookAhead {
    const runner = this.runner,
      engine = this.engine;
    const owner = runner ?? engine;
    const cp = owner.checkpoint();
    const trail = this.#trail.length;
    // What is shown stays as it is now.
    this.snapshot();
    this.#ahead = this.tick;
    const time = () => (runner ? runner.state().time : engine.metrics().time);
    let budgetError: unknown;
    runner?.setTraceActions(false);
    return {
      tracer: engine.tracer,
      get refused() {
        return budgetError !== undefined;
      },
      time,
      step: (simMs) => {
        const before = time();
        if (runner) {
          if (runner.state().done) return false;
          try {
            // Several pausing notes can share a moment: pass them all before stepping.
            for (let guard = 0; runner.state().waiting && guard < 1000; guard++)
              if (this.#joins.length) this.#mutate({ kind: "resume" });
              else runner.resume();
            this.#step(simMs / this.#speed, false);
          } catch (error) {
            if (!(error instanceof LifecycleBudgetError) && !(error instanceof WorkBudgetError)) throw error;
            budgetError = error;
            // Stop the forecast; its caller restores the sandbox before publishing anything.
            return false;
          }
        } else engine.step(simMs / this.#speed);
        return time() > before;
      },
      // Free play with no traffic and nothing in the system: no message can ever arrive.
      idle: () => {
        if (runner) return runner.state().done;
        const m = engine.metrics();
        return !this.#traffic && m.inSystem === 0 && m.pendingInjections === 0;
      },
      lag: (nodeId) => {
        // Read the engine directly: the published (frozen) snapshot must not move.
        const snap = engine.snapshot();
        const n = snap.nodes[nodeId];
        return n ? Math.round(n.backlog * resolveScale(snap.scale)) : undefined;
      },
      partitionLag: (nodeId, message) => this.#readPartitionLag(nodeId, resolveScale(engine.snapshot().scale), message),
      restore: () => {
        this.#ahead = undefined;
        owner.restore(cp);
        if (this.#trail.length > trail) {
          this.#trail.length = trail;
          this.#invalidateVerification();
        }
        runner?.setTraceActions(true);
        this.#applySpeed();
        this.engine.setTraffic(this.#traffic);
        this.#dirty = true;
        if (budgetError !== undefined && this.#recoverBudget(budgetError)) {
          this.publish();
        }
      },
    };
  }

  #readTrace(): LiveTrace | null {
    const tracer = this.engine.tracer;
    const rootId = tracer.followed();
    const pending = tracer.pending();
    if (rootId === undefined && !pending) return null;
    return { rootId, pending, current: tracer.current() };
  }

  /** Scrubbing restores older engine state: keep following the same message (ids are deterministic). */
  #keepTrace(intent: TraceIntent): void {
    if (intent.kind === "root") this.engine.tracer.followRoot(intent.rootId);
    else if (intent.kind === "pending") this.engine.tracer.request(intent.request);
    else this.engine.tracer.clear();
  }

  // ---------------------------------------------------------------- playback

  /** Advance by wall-clock ms (speed applies). No-op while paused, waiting on a note, or done. */
  advance(wallMs: number): void {
    if (this.#needsRestart || !this.#playing || this.#held || this.#replayTarget !== null || !(wallMs > 0)) return;
    if (this.runner) {
      if (!this.#updateRunner(() => this.#step(wallMs))) return;
      this.#dirty = true;
      this.#captureCheckpoint();
      this.snapshot();
      if (this.#runState?.done) {
        this.#playing = false;
        this.publish();
      }
    } else {
      if (!this.#updateRunner(() => this.engine.step(wallMs))) return;
      this.#dirty = true;
    }
  }
  /** A refused timeline edit leaves the previous fleet intact and the session renderable. */
  #updateRunner(update: () => void): boolean {
    try {
      update();
      return true;
    } catch (error) {
      if (!this.#recoverBudget(error)) throw error;
      this.publish();
      return false;
    }
  }

  #recoverBudget(error: unknown): boolean {
    if (!(error instanceof LifecycleBudgetError) && !(error instanceof WorkBudgetError)) return false;
    this.#invalidateVerification();
    this.#resourceError = error instanceof WorkBudgetError ? t("liveSession.workBudget") : error.message;
    // A replay slice exits on refusal: abandon its target and queued ops until a rebuild.
    // Queued Continue runs after the target clears, so lifecycle refusals there stay retryable.
    if (error instanceof WorkBudgetError || this.#replayTarget !== null) {
      this.#needsRestart = true;
      this.#cancelReplay();
    }
    this.#playing = false;
    this.#dirty = true;
    return true;
  }

  setPlaying(on: boolean): void {
    if (this.#held || this.#needsRestart) return;
    // A finished run plays again from the start.
    if (on && this.#runState?.done) {
      this.#cancelReplay();
      this.#newRun();
      if (this.#build() === "refused") {
        this.publish();
        return;
      }
    }
    this.#playing = on;
    this.#record({ kind: "play", on });
    this.publish();
  }

  togglePlaying(): void {
    this.setPlaying(!this.#playing);
  }

  setSpeed(speed: number): void {
    this.#speed = Math.max(0.25, Math.min(8, speed));
    if (!this.#needsRestart) this.#applySpeed();
    this.#record({ kind: "speed", speed: this.#speed });
    this.publish();
  }

  trafficHint(): string | undefined {
    const limit = this.engine.trafficLimit();
    return limit === "rate"
      ? t("live.sourceRateLimit")
      : limit === "volume"
        ? t("live.sourceVolumeLimit")
        : limit === "resources"
          ? t("autoscaling.cpuBudget")
          : undefined;
  }

  setTraffic(on: boolean): void {
    this.#apply({ kind: "traffic", on: on && !this.engine.trafficLimit() });
  }

  /** Advance a fixed slice of sim time, playing or not. */
  step(simMs = STEP_MS): void {
    if (this.#needsRestart || this.#held || this.#replayTarget !== null) return;
    const wall = simMs / this.#speed;
    this.#record({ kind: "step", simMs });
    if (this.runner) {
      if (this.#runState?.waiting || this.#runState?.done) return;
      if (!this.#updateRunner(() => this.#step(wall))) return;
      this.#dirty = true;
      this.#captureCheckpoint();
    } else {
      if (!this.#updateRunner(() => this.engine.step(wall))) return;
      this.#dirty = true;
    }
    this.publish();
  }

  /** Continue after a pausing note. */
  resume(): void {
    if (this.#held || this.#needsRestart) return;
    if (this.#replayTarget !== null) return this.#apply({ kind: "resume" });
    // A refused Continue left ops waiting: this is its retry, then theirs, in order.
    if (this.#queued.length) {
      this.#applyQueued();
      this.#dirty = true;
      return this.publish();
    }
    if (!this.#continueRun()) return;
    this.#record({ kind: "resume" });
    if (!this.#updateRunner(() => this.#letIn())) return;
    this.#dirty = true;
    this.publish();
  }

  /** Start over: same diagram, same simulation and seed; live tweaks are dropped (a new run, a new log). */
  restart(): boolean {
    this.#cancelReplay();
    this.#newRun();
    const result = this.#build();
    this.#record({ kind: "restart" });
    this.publish();
    return result === "ok";
  }

  /**
   * Jump to `targetMs`, restoring the nearest retained full-run checkpoint when moving back.
   * Older positions fall back to the origin. Pausing notes on the way are skipped. The logged tweaks on the way
   * apply again on their ticks; moving back cuts the log at the target.
   */
  seek(targetMs: number): void {
    this.#seek(targetMs);
  }

  /** `undo`: an addition is taken out again, so the run goes to just before it, also when it is at that moment. */
  #seek(targetMs: number, undo = false): void {
    if (this.#needsRestart || !this.runner || this.#held) return;
    if (!Number.isFinite(targetMs)) return;
    this.runHistory.reset();
    const target = Math.max(0, targetMs);
    this.#continuity = {};
    // Once Inputs change, the old checkpoints are stale. Build once at the new rate, or keep the
    // progress of an already sliced rebuild. A further scrub replaces its unfinished destination.
    const rebuild = this.#replayTimer !== undefined;
    const fromTick = this.busy ? this.#opTick : undefined;
    const restored = this.#replaySeek?.restored;
    this.#cancelReplay(fromTick === undefined ? "cancel" : "redirect");
    let replayFrom: ReplayStart | undefined;
    const back = target < this.snapshot().time - 1;
    const found = rebuild ? undefined : [...this.checkpoints].reverse().find((p) => p.cp.time <= target);
    // In a shared run nothing waits to join again, and a changed setting isn't mixed with what joins: not everybody would
    // have the same. The run is a new one then, with all that joined there from its start, and the others get that
    // (LiveDriver, which says so).
    const fold =
      JOINS &&
      this.#shared &&
      this.#origin !== "remote" &&
      ((back && this.#joins.some(({ time, passed }) => time > target || (passed && time >= target - 5))) ||
        (this.#joins.length > 0 && (fromTick !== undefined || (back && !found)) && this.#log.some(isSetting)));
    if (fold) {
      this.#joins = [];
      this.#log = this.#log.filter((e) => !isExtend(e));
      this.checkpoints = [];
    }
    if (rebuild || undo || fold || back) {
      const rootId = this.engine.tracer.followed(),
        pending = this.engine.tracer.pending();
      const intent: TraceIntent =
        rootId !== undefined
          ? { kind: "root", rootId }
          : pending
            ? { kind: "pending", request: pending }
            : { kind: "idle" };
      replayFrom = { tick: found && !fold ? timeTick(found.cp.time) : 0, rebuilt: !found || fold };
      if (found && !fold) {
        this.runner.restore(found.cp);
        this.#health.restore(found.health, this.#generation);
        this.checkpoints = this.checkpoints.filter((p) => p.cp.time <= found.cp.time);
        this.#checkpointAt = found.cp.time;
        this.#trail = this.#trail.slice(0, found.trail);
        this.#applySpeed();
        this.#standAt(found.seq);
      } else {
        const result = this.#build(true);
        if (result === "ok" && !this.runner) this.#newRun();
        if (result === "refused" || !this.runner) {
          this.publish();
          return;
        }
      }
      this.#keepTrace(intent);
    }
    this.#dirty = true;
    if (fromTick !== undefined) {
      // A second drag can rewind the engine past a traffic switch even when the
      // destination is ahead of the last published tick. Keep the earliest restore.
      if (rebuild) replayFrom = undefined;
      else if (restored && (!replayFrom || restored.tick < replayFrom.tick)) replayFrom = restored;
      this.#replaySeek = { origin: this.#origin, fromTick, restored: replayFrom };
      return this.#replayTo(this.runner, target);
    }
    const pending = this.#timedPending(this.#applied);
    this.#observeHealth();
    let cursor = 0;
    let guard = 0;
    while (guard++ < 10_000) {
      if (
        !this.#updateRunner(() => {
          cursor = this.#reapply(pending, cursor);
          this.#letIn();
        })
      )
        return;
      const s = this.runner.state();
      if (s.done || s.time >= target - 5) break;
      if (s.waiting) {
        if (!this.#updateRunner(() => this.#mutate({ kind: "resume" }))) return;
        continue;
      }
      const before = s.time;
      const ms = Math.min(target, this.#health.due) - s.time;
      if (!this.#updateRunner(() => this.#step(Math.min(ms, this.#untilNext(pending, cursor)) / this.#speed))) return;
      this.#stepped();
      if (this.runner.state().time <= before && !this.runner.state().waiting) break;
    }
    this.#recordSeek(target, this.#origin, replayFrom);
    this.publish();
  }

  #recordSeek(target: number, origin: OpOrigin, replayFrom?: ReplayStart): void {
    // What came after the target is a branch no longer taken.
    const reached = this.tick;
    const { traffic } = this.#stateAt();
    if (this.#log.some((e) => e.tick > reached)) this.#log = this.#log.filter((e) => e.tick <= reached);
    this.#behindNote();
    this.#invalidateVerification();
    this.#record({ kind: "seek", targetMs: target }, origin, replayFrom);
    // Continuous traffic stays as the person has it, from here on: who follows gets that as a change of its own.
    if (origin === "remote" || traffic === this.#stateAt().traffic) return;
    const op = { kind: "traffic" as const, on: traffic };
    this.#execute(op);
    this.#record(op, origin);
  }

  /** Switch between free play (null) and a saved simulation. Rebuilds, keeps play / pause, clears inputs. */
  selectSimulation(sim: Simulation | null): SimulationSelection {
    if (sim) assertRuntimes(this.#diagram, [sim]);
    const problem = sim && draftProblem(this.#diagram, sim);
    if (problem) {
      this.#resourceError = problem;
      this.publish();
      return "rejected";
    }
    this.#cancelReplay();
    this.#base = sim;
    this.#inputs = emptyInputs();
    this.#sim = sim;
    this.#newRun();
    const result = this.#build();
    this.#record({ kind: "select", simulation: sim });
    this.publish();
    return result === "ok" ? "selected" : "selected-refused";
  }

  // ---------------------------------------------------------------- inputs & capacity

  /**
   * The selected simulation's saved definition changed (Save, undo, Apply fix). The panel's inputs
   * stay on top. Prop and multiplier changes patch the running run; anything else replays it.
   */
  setBase(sim: Simulation): void {
    this.#settle();
    assertRuntimes(this.#diagram, [sim]);
    this.#supersede(
      LiveController.#changedKeys(this.#sim?.setup?.props, effectiveSimulation(sim, this.#inputs).setup?.props),
    );
    this.#base = sim;
    this.#record({ kind: "base", simulation: sim });
    this.#applyInputs();
  }

  /**
   * The saved simulation an editor command just changed, into its run at once. While changes of the document wait
   * (LiveSync), this one is among them and comes in its turn.
   */
  editBase(sim: Simulation): void {
    if (!this.documentWaits() && !needsRuntimes(this.#diagram, [sim])) this.setBase(sim);
  }

  /** Set by LiveSync: whether changes of the document are on their way to this run. */
  documentWaits = (): boolean => false;

  /**
   * The Inputs & capacity panel's what-ifs. Multipliers and node props apply to the running engine
   * at once (no restart); entry rates and the dot scale replay the run to the same moment shortly
   * after the last change (or immediately with `replayDelayMs: 0`).
   */
  setInputs(inputs: LiveInputs): void {
    this.#settle();
    const simulation = this.#base ? effectiveSimulation(this.#base, inputs) : undefined;
    const props = simulation?.setup?.props ?? freePlayProps(this.#diagram, inputs);
    assertRuntimes(this.#diagram, [{ setup: { props } }]);
    const previous = this.#sim?.setup?.props ?? this.#freeApplied;
    if (
      revisionAtLeast(this.#diagram.planning?.revision, "p3-a1") &&
      resourceBudgetExceeded(
        {
          ...this.#diagram,
          nodes: this.#diagram.nodes.map((n) => ({
            ...n,
            props: {
              ...this.engine.effectiveProps(n.id),
              ...Object.fromEntries(
                Object.keys(previous[n.id] ?? {})
                  .filter((key) => !(key in (props[n.id] ?? {})))
                  .map((key) => [key, this.#diagramProp(n.id, key)]),
              ),
              ...props[n.id],
            },
          })),
          simulations: simulation ? [simulation] : undefined,
        },
        simulation?.multipliers?.capacity ?? inputs.capacity,
      )
    )
      throw new Error(t("autoscaling.budget", { limit: MAX_LIFECYCLE_REPLICAS }));
    this.#supersede(LiveController.#changedKeys(previous, props));
    this.#inputs = inputs;
    this.#record({ kind: "inputs", inputs });
    this.#applyInputs();
  }

  /** Saved: `saved` becomes the base and the inputs are folded into it (no restart when equal). */
  commitInputs(saved: Simulation | null, diagram?: DiagramFile): void {
    this.#settle();
    assertRuntimes(diagram ?? this.#diagram, saved ? [saved] : []);
    if (!saved && diagram && !this.#needsRestart) {
      // Fold saved base props and normalize the multiplier in ONE allocation pass.
      const patches = Object.fromEntries(
        diagram.nodes.map((n) => [
          n.id,
          n.props?.autoscaling && (n.props.autoscaling as { mode?: string }).mode === "on"
            ? Object.fromEntries(
                Object.entries(n.props).filter(([key]) => key !== "replicas" && key !== "resumeAutoscaling"),
              )
            : (n.props ?? {}),
        ]),
      );
      this.#mutate({ kind: "configuration", patches, capacity: 1 });
    }
    // What a follower needs to do the same: the saved simulation, and the props of the nodes the save changed
    // (each node's whole props, so a removed key goes too). Nothing when it changed none.
    const changed = diagram
      ? diagram.nodes.filter((n) => this.#nodeProps.get(n.id) !== propsKey(n.props)).map((n) => [n.id, n.props ?? {}])
      : [];
    if (diagram) {
      this.#diagram = diagram;
      this.#rememberProps(diagram);
    }
    this.#inputs = emptyInputs();
    if (saved) this.#base = saved;
    if (!saved && diagram) this.#freeApplied = {};
    this.#record({
      kind: "commit",
      simulation: saved,
      ...(changed.length ? { props: Object.fromEntries(changed) } : {}),
    });
    this.#applyInputs();
  }

  /** Runs a pending replay now (before saving, and in tests). */
  flush(): void {
    if (this.#replayTimer === undefined) return;
    this.#cancelReplay("rebuild");
    this.#replay();
  }

  /** Stop timers (the live view unmounted). */
  dispose(): void {
    this.#cancelReplay();
  }

  #applyInputs(): void {
    if (this.#base) {
      const next = effectiveSimulation(this.#base, this.#inputs);
      const prev = this.#sim;
      this.#sim = next;
      if (
        !prev ||
        this.#needsRestart ||
        !this.runner ||
        this.#replayTarget !== null ||
        this.#replayTimer !== undefined ||
        !sameScript(prev, next)
      )
        this.#scheduleReplay();
      else this.#patchRun(prev, next);
    } else if (this.#needsRestart || freePlayScale(this.#started(), this.#inputs) !== this.#freeScale) {
      this.#scheduleReplay();
    } else {
      this.#patchFree();
    }
    this.#dirty = true;
    this.publish();
  }

  /** Diagram value for a prop no override covers any more. */
  #diagramProp(id: string, key: string): unknown {
    return this.#diagram.nodes.find((n) => n.id === id)?.props?.[key];
  }

  /** The props patch from one override map to another (a key no override covers any more: the diagram's value). */
  #patchProps(
    before: Record<string, Record<string, unknown>>,
    after: Record<string, Record<string, unknown>>,
  ): Record<string, NodeSimProps> {
    const patches: Record<string, NodeSimProps> = {};
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const a = before[id] ?? {},
        b = after[id] ?? {};
      const delta: Record<string, unknown> = {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
        if (valueKey(a[key]) !== valueKey(b[key])) delta[key] = key in b ? b[key] : this.#diagramProp(id, key);
      if (Object.keys(delta).length) patches[id] = delta as NodeSimProps;
    }
    return patches;
  }

  /** The diagram as it is, without what joined the run: that leaves the dots at the size they have. */
  #started(): DiagramFile {
    if (!JOINS || !this.#joins.length) return this.#diagram;
    const { nodes, edges } = this.#diagram;
    return {
      ...this.#diagram,
      nodes: nodes.filter((n) => !this.#joined(n.id)),
      edges: edges.filter((e) => ![e.from, e.to].some(this.#joined)),
    };
  }

  #joined = (id: string): boolean => !this.#runOrigin.diagram.nodes.some((n) => n.id === id);

  #patchRun(prev: Simulation, next: Simulation): void {
    this.checkpoints = [];
    this.#mutate({
      kind: "configuration",
      patches: this.#patchProps(prev.setup?.props ?? {}, next.setup?.props ?? {}),
      multipliers: {
        traffic: resolveMultiplier(next.multipliers?.traffic),
        capacity: resolveMultiplier(next.multipliers?.capacity),
      },
    });
    // The way back to after this change must not change what was before it.
    if (!this.#full()) this.#captureCheckpoint(true);
  }

  #patchFree(): void {
    const props = freePlayProps(this.#diagram, this.#inputs);
    const cacheRates = startingCacheRates(this.#diagram, freePlaySimulation(this.#diagram, this.#inputs));
    this.#mutate({
      kind: "configuration",
      patches: this.#patchProps(this.#freeApplied, props),
      capacity: this.#inputs.capacity ?? 1,
      ...(cacheRates ? { cacheRates } : {}),
    });
    this.#freeApplied = props;
  }

  #scheduleReplay(): void {
    const delay = this.#opts.replayDelayMs ?? 250;
    // The run is about to be rebuilt with history rewritten: what was verified no longer describes it.
    this.#invalidateVerification();
    this.#cancelReplay("rebuild");
    if (delay <= 0) return this.#replay();
    this.#replayTimer = setTimeout(() => {
      this.#replayTimer = undefined;
      this.#replay();
    }, delay);
  }

  #cancelReplay(mode: "cancel" | "rebuild" | "redirect" = "cancel"): void {
    clearTimeout(this.#replayTimer);
    this.#replayTimer = undefined;
    this.#replayFrame?.();
    this.#replayFrame = undefined;
    if (mode === "rebuild") return;
    this.#replayTarget = null;
    this.#replaySeek = undefined;
    // A scrub redirects the same replay. Its queued tweaks still belong at the final destination.
    if (mode === "cancel") this.#queued = [];
  }

  #yieldReplay(work: () => void): void {
    if (typeof requestAnimationFrame === "function") {
      const id = requestAnimationFrame(work);
      this.#replayFrame = () => cancelAnimationFrame(id);
    } else {
      const id = setTimeout(work, 1);
      this.#replayFrame = () => clearTimeout(id);
    }
  }

  /**
   * Each slice handles at most 200 ticks / ~6 ms, then yields to the next browser frame. The run is rebuilt with
   * the new inputs from the start (history rewritten), and the logged tweaks apply again on their ticks.
   */
  #replay(): void {
    const target = this.#replayTarget ?? this.snapshot().time;
    if (this.#build(true) === "refused") {
      this.publish();
      return;
    }
    if (!this.runner || target <= 0) {
      // Free play starts over (nothing to replay to); so does its log. A run at its start keeps tick 0's tweaks.
      if (!this.runner) this.#newRun();
      else if (!this.#updateRunner(() => this.#reapply(this.#timedPending(0, 0), 0))) return;
      this.#behindNote();
      this.#applied = this.#seq;
      this.#replayTarget = null;
      this.#replaySeek = undefined;
      this.#applyQueued();
      this.publish();
      return;
    }
    if (this.#replaySeek) this.#replaySeek.restored = undefined;
    this.#replayTo(this.runner, target);
  }

  #replayTo(runner: SimulationRun, target: number): void {
    this.#replayTarget = target;
    // A fresh build starts at seq 0. On a scrub, keep the tweaks already applied up to this point.
    const pending = this.#timedPending(this.#applied, timeTick(target));
    let cursor = 0;
    this.#observeHealth();
    const chunk = () => {
      this.#replayFrame = undefined;
      const start = performance.now();
      for (let slices = 0; slices < 20; slices++) {
        if (
          !this.#updateRunner(() => {
            cursor = this.#reapply(pending, cursor);
            this.#letIn();
          })
        )
          return;
        const s = runner.state();
        if (s.done || s.time >= target - 5) {
          this.#replayTarget = null;
          this.#applied = this.#seq;
          const seek = this.#replaySeek;
          this.#replaySeek = undefined;
          if (seek)
            this.#recordSeek(
              target,
              seek.origin,
              this.tick < seek.fromTick ? { tick: 0, rebuilt: true } : seek.restored,
            );
          else this.#behindNote();
          this.#applyQueued();
          return this.publish();
        }
        if (
          !this.#updateRunner(() => {
            if (s.waiting) this.#mutate({ kind: "resume" });
            else {
              const ms = Math.min(target, this.#health.due) - s.time;
              this.#step(Math.min(100, ms, this.#untilNext(pending, cursor)) / this.#speed);
            }
          })
        )
          return;
        this.#stepped();
        if (performance.now() - start >= 6) break;
      }
      // A publish listener can redirect this replay, so make the next slice cancellable first.
      this.#yieldReplay(chunk);
      this.publish();
    };
    // The first slice is bounded too; even replayDelayMs: 0 never seeks synchronously.
    chunk();
  }

  // ---------------------------------------------------------------- live tweaks (engine only)

  /** Inject `count` real messages (sampled to dots at the current scale). */
  inject(nodeId: string, count: number, opts?: InjectOptions): void {
    this.#apply({ kind: "inject", node: nodeId, count, ...(opts ? { opts } : {}) });
  }

  /** Injects at every node that has no incoming edges (the diagram's entry points). */
  injectAtSources(count: number): string[] {
    this.#settle();
    if (this.#needsRestart) return [];
    this.#apply({ kind: "injectSources", count });
    return this.#sourceIds();
  }

  /** The diagram's entry points: nodes with outgoing flow and no incoming edges. */
  #sourceIds(): string[] {
    // Those of this moment: what joins later makes no source of what it reads from before it's there.
    const edges = flowEdges(this.#diagram.edges).filter((e) => this.inRun(e.id));
    const targets = new Set(edges.map((e) => e.to));
    return this.#diagram.nodes.filter((n) => !targets.has(n.id) && edges.some((e) => e.from === n.id)).map((n) => n.id);
  }

  setFault(fault: Fault): boolean {
    const seq = this.#seq;
    this.#apply({ kind: "fault", fault });
    return this.#seq !== seq;
  }

  setNodeStatus(nodeId: string, status: NodeStatus): void {
    this.#apply({ kind: "status", node: nodeId, status });
  }

  setNodeProps(nodeId: string, patch: NodeSimProps): void {
    assertRuntimes({ nodes: [{ props: patch }] });
    this.#apply({ kind: "props", node: nodeId, patch });
  }

  /** Forget a node's tweaks (after saving them to the diagram, for instance). */
  clearTweaks(nodeId: string): void {
    this.#settle();
    this.#tweaks = new Map(this.#tweaks);
    this.#tweaks.delete(nodeId);
    this.publish();
  }

  /** Current engine props, including setup, timeline actions and live tweaks. */
  effectiveProps(nodeId: string): Record<string, unknown> {
    return this.engine.effectiveProps(nodeId);
  }

  // ---------------------------------------------------------------- diagram edits

  /**
   * The diagram changed in the editor. Moving nodes does nothing; node prop edits are applied to
   * the running engine; topology / label / edge changes rebuild it (play state is kept).
   */
  replicaPage(nodeId: string, page = 0) {
    return this.engine.replicaPage(nodeId, page);
  }

  /** Observational pool count in real calls; snapshots and simulation results stay unchanged. */
  queuedCalls(edgeId: string): number {
    return this.engine.queuedCalls(edgeId) * this.scale;
  }

  /**
   * Where a hot topic's messages wait (SimEngine.partitionLag), in real messages that add up to the lag of the published
   * snapshot: read with it, as the engine goes on between two of them. Asking keeps it counted at the next publish. The
   * first time there may be no answer until then: the engine is ahead of the lag shown beside it.
   */
  partitionLag(nodeId: string): PartitionLag | undefined {
    this.#partitionsAsked.add(nodeId);
    if (!this.#partitions.has(nodeId) && !this.#dirty && this.#real === this.#state.snapshot)
      this.#partitions.set(nodeId, this.#readPartitionLag(nodeId, this.#state.scale));
    return this.#partitions.get(nodeId);
  }

  #readPartitionLag(nodeId: string, scale: number, message?: number): PartitionLag | undefined {
    const lag = this.engine.partitionLag(nodeId, message);
    if (!lag) return undefined;
    const waiting = Math.round(lag.waiting * scale);
    return { ...lag, waiting, others: Math.round((lag.waiting + lag.others) * scale) - waiting };
  }

  /** `joinOnly`: what was added joins the run, or nothing changes. */
  updateDiagram(next: DiagramFile, joinOnly = false): DiagramUpdate {
    assertRuntimes(next);
    const key = structuralKey(next);
    this.joinRefused = false;
    const changed = key !== this.#structKey;
    if (changed || next.nodes.some((n) => this.#nodeProps.get(n.id) !== propsKey(n.props))) this.#settle();
    const undone = changed && this.#goBack(next, key);
    if (undone) return undone;
    // The name of what joined is only words: its messages keep the type they had.
    if (JOINS && changed && this.#joins.length && onlyRenames(this.#diagram, next, this.#joined)) this.#structKey = key;
    const joined = key !== this.#structKey && !this.#needsRestart && this.#join(next, key);
    if (joinOnly && !joined) return "none";
    const previousNodes = new Map(this.#diagram.nodes.map((n) => [n.id, n]));
    const resourceChanged = next.nodes.some((n) => {
      const before = previousNodes.get(n.id);
      return (
        (before || !joined) &&
        (valueKey(before?.props?.resources) !== valueKey(n.props?.resources) ||
          valueKey(before?.props?.autoscaling) !== valueKey(n.props?.autoscaling))
      );
    });
    if (this.#needsRestart || key !== this.#structKey || resourceChanged) {
      this.#cancelReplay();
      this.#diagram = next;
      this.#structKey = key;
      this.#rememberProps(next);
      this.#newRun();
      const result = this.#build();
      this.#record({ kind: "reload" });
      this.publish();
      return result === "ok" ? "reloaded" : "refused";
    }
    let patched = false;
    const patches: Record<string, NodeSimProps> = {};
    const statuses: Record<string, NodeStatus> = {};
    for (const node of next.nodes) {
      const k = propsKey(node.props);
      if (this.#nodeProps.get(node.id) === k) continue;
      const before = JSON.parse(this.#nodeProps.get(node.id) ?? "{}") as Record<string, unknown>;
      const { costInputs: _, ...after } = node.props ?? {};
      // Keys a simulation's setup (or the panel) overrides keep their override.
      const covered = (this.#sim ? this.#sim.setup?.props?.[node.id] : this.#freeApplied[node.id]) ?? {};
      const delta = Object.fromEntries(
        [...new Set([...Object.keys(before), ...Object.keys(after)])]
          .filter((p) => valueKey(after[p]) !== valueKey(before[p]) && !(p in covered))
          .map((p) => [p, after[p]]),
      );
      patches[node.id] = delta as NodeSimProps;
      if (after.status !== before.status) {
        const s = after.status;
        statuses[node.id] = s === "paused" || s === "down" ? s : "up";
      }
      patched = true;
    }
    if (!patched) {
      this.engine.setNodePropsBatch(patches);
      this.#takeBeside(next);
      // What its callers ask a cache for includes the new ones now.
      if (joined && !this.#sim && hasCacheRules(next)) this.#patchFree();
      if (changed) this.publish();
      return joined ? "joined" : "none";
    }
    const nodes = Object.fromEntries(
      next.nodes.filter((n) => n.id in patches || n.id in statuses).map((n) => [n.id, n.props ?? {}]),
    );
    this.#applyDiagramPatch(patches, statuses, nodes, next);
    return joined ? "joined" : "patched";
  }

  /** What was added to the diagram joins the run as it goes on, if it can. Otherwise nothing changes. */
  #join(next: DiagramFile, key: string): boolean {
    const added = JOINS && additionOf(this.#diagram, next, this.#opts.roleOf);
    if (!JOINS || !added) return false;
    this.joinRefused = !added.reads;
    if (!added.joins || this.busy) return false;
    this.#release?.();
    if (this.#held) return false;
    const run = this.runner;
    // A run that is over starts again. One whose script names it has to have it from the start.
    if (run && (run.state().done || this.#waiting().length || names(this.#sim!, added.joins))) return false;
    // What the simulation sets for an autoscaled one may hold its autoscaler: that has to be so from the start.
    const set = this.#sim?.setup?.props;
    if (added.joins.nodes.some(({ id, props }) => set?.[id] && (props?.autoscaling || this.#shared))) return false;
    // Added again by Redo, with what the Inputs say of it: a new run starts with that.
    if (added.joins.nodes.some(({ id }) => id in this.#inputs.props || id in this.#inputs.rates)) return false;
    const op = { kind: "extend" as const, ...added.joins };
    if (!this.sendable(op)) return false;
    // Free play as it is now, and the way back to it: with too much on its way, Undo starts a new run.
    const full = this.#full();
    // A saved simulation has checkpoints already: one more, of this moment.
    if (run && !full) this.#captureCheckpoint(true);
    const { time } = this.engine.metrics();
    const point = {
      op,
      time,
      passed: this.#continued(time),
      key: this.#runKey(this.#diagram),
      bytes: 0,
      ...(!run && !full && this.#wayBack()),
    };
    try {
      this.#execute(op);
    } catch (error) {
      if (error instanceof LifecycleBudgetError) return false;
      throw error;
    }
    this.#record(op);
    this.#structKey = key;
    for (const n of op.nodes) this.#nodeProps.set(n.id, propsKey(n.props));
    this.#joins.push(point);
    // The same room as the checkpoints of a saved simulation. The oldest go first, and undoing those is a restart.
    let bytes = 0;
    for (const join of [...this.#joins].reverse()) if ((bytes += join.bytes) > CHECKPOINT_BYTES) join.back = undefined;
    return true;
  }

  /** All that the run is made from. */
  #runKey = (d: DiagramFile) => freeKey(d, this.#inputs) + valueKey(this.#base);

  #wayBack() {
    const cp = this.engine.checkpoint();
    const health = this.#health.checkpoint();
    const credits = this.#injector.checkpoint();
    const trail = this.#trail.length;
    const seq = this.#seq;
    const free = this.#freeApplied;
    return {
      bytes: cp.bytes,
      back: () => {
        this.engine.restore(cp);
        this.#applySpeed();
        this.#health.restore(health, this.#generation);
        this.#injector.restore(credits);
        this.runHistory.reset();
        this.#continuity = {};
        this.#trail.length = trail;
        this.#log = this.#log.filter((e) => e.seq <= seq);
        this.#seq = seq;
        this.#standAt(seq);
        this.#freeApplied = free;
        this.#resourceError = undefined;
      },
    };
  }

  /**
   * An addition was undone: the run goes back to the moment before it, and what was done by hand since is dropped.
   * Not when a setting or an input is another one by now, which stays: then the run starts again.
   */
  #goBack(next: DiagramFile, key: string): "back" | "none" | undefined {
    if (!JOINS || !this.#joins.length || this.#needsRestart || this.busy || this.#shared) return;
    const at = this.#joins.map((join) => join.key).lastIndexOf(this.#runKey(next));
    if (at < 0) return;
    this.#release?.();
    if (this.#held) return;
    const { time, back, passed } = this.#joins[at];
    const extended = this.#trail.flatMap((e, i) => (isExtend(e) ? [i] : []))[at];
    // Still to come after a seek back: then nothing has to go back.
    const waits = !!this.runner && extended === undefined;
    const before = this.checkpoints.filter((p) => p.trail <= extended && p.cp.time <= time);
    if (!waits && !(this.runner ? before.length || this.#replaysTo(extended) : back)) return;
    this.#joins.length = at;
    this.#diagram = next;
    this.#structKey = key;
    this.#rememberProps(next);
    if (this.runner && !waits) {
      const joined = this.#log.filter(isExtend)[at].seq;
      this.#log = this.#log.filter((e) => e.seq < joined);
      this.checkpoints = before;
      this.#seek(time, true);
      // The notes of that moment that were behind it then.
      while (this.#continued(time) < passed && this.runner.state().waiting) this.resume();
      return "back";
    }
    back?.();
    this.#invalidateVerification();
    this.#dirty = true;
    this.publish();
    return waits ? "none" : "back";
  }

  /**
   * Without a checkpoint: whether the run played from its start is the one there was before the addition at `extended` of
   * the trail. Not if a setting changed on the way there, or replaced one by hand since: a replay has that from the start.
   */
  #replaysTo(extended: number): boolean {
    const { seq } = this.#log.filter(isExtend)[this.#trail.slice(0, extended).filter(isExtend).length];
    return (
      !this.#trail.slice(0, extended).some(({ op }) => op.kind === "configuration") &&
      ![...this.#superseded.keys()].some((gone) => gone < seq)
    );
  }

  /**
   * What the run doesn't take from the document (prices, cost inputs, saved simulations, names): the panels show it, also
   * while following someone's run, whose driver sends only what's run.
   */
  updateBeside({ prices, simulations, nodes }: DiagramFile): void {
    const now = new Map(nodes.map((n) => [n.id, n]));
    this.#takeBeside({
      ...this.#diagram,
      prices,
      simulations,
      nodes: this.#diagram.nodes.map((n) => {
        const { label, sublabel, description, props } = now.get(n.id) ?? n;
        return { ...n, label, sublabel, description, props: withCost(n.props ?? {}, props?.costInputs) };
      }),
    });
  }

  /** `next` runs as the diagram does. Published if a panel would show it differently: the run may be paused. */
  #takeBeside(next: DiagramFile): void {
    const changed = besideKey(next) !== besideKey(this.#diagram);
    this.#diagram = next;
    if (changed) this.publish();
  }

  /**
   * A diagram edit the run takes, this editor's (updateDiagram derives it) or the room's host's (patchRemote, as
   * sent): statuses and props into the engine, the diagram and its remembered props, the tweaks it supersedes, the
   * log, free play's inputs and the checkpoints. One transition for both, so host and follower can't drift apart.
   */
  #applyDiagramPatch(
    patches: Record<string, NodeSimProps>,
    statuses: Record<string, NodeStatus>,
    nodes: Record<string, Record<string, unknown>>,
    next: DiagramFile,
  ): void {
    this.#mutate({ kind: "configuration", statuses, patches });
    for (const [id, props] of Object.entries(nodes)) this.#nodeProps.set(id, propsKey(props));
    this.#diagram = next;
    const changed = new Map<string, Set<string>>();
    for (const [id, delta] of Object.entries(patches))
      if (Object.keys(delta).length) changed.set(id, new Set(Object.keys(delta)));
    for (const id of Object.keys(statuses)) changed.set(id, (changed.get(id) ?? new Set()).add("status"));
    this.#supersede(changed);
    this.#record({ kind: "patch", patches, statuses, nodes });
    if (!this.#sim) this.#applyInputs();
    this.checkpoints = [];
    this.#captureCheckpoint(true);
    this.publish();
  }

  /**
   * A diagram edit the room's host's run took (its `patch` op): the same props and statuses, on this tick, whatever
   * this editor's copy of the diagram says by now (a later edit comes as its own op).
   */
  #patchRemote(
    patches: Record<string, NodeSimProps>,
    statuses: Record<string, NodeStatus>,
    nodes: Record<string, Record<string, unknown>>,
  ): void {
    if (this.#needsRestart) return;
    // The diagram as the host's run had it after the edit: free play's inputs and the next edit read it.
    const known = Object.fromEntries(Object.entries(nodes).filter(([id]) => this.#nodeProps.has(id)));
    this.#applyDiagramPatch(patches, statuses, known, this.#withProps(known));
  }

  // ---------------------------------------------------------------- internals

  /** Runs may own their speed (a `setSpeed` on the runner); otherwise the engine's speed applies. */
  #applySpeed(): void {
    const runner = this.runner as (SimulationRun & { setSpeed?: (speed: number) => void }) | null;
    if (runner?.setSpeed) runner.setSpeed(this.#speed);
    else this.engine.setSpeed(this.#speed);
  }

  #injectReal(nodeId: string, count: number, opts?: InjectOptions): void {
    if (this.runner) return this.runner.inject(nodeId, count, opts);
    this.#injector.inject(nodeId, count, this.scale, opts);
  }

  #rememberProps(d: DiagramFile): void {
    this.#nodeProps = new Map(d.nodes.map((n) => [n.id, propsKey(n.props)]));
  }

  /** Replay samples health without building rendering snapshots for models without waiting calls. */
  #observeHealth(): void {
    if (revisionAtLeast(this.#diagram.planning?.revision, "p3-w1")) {
      this.#health.observe(this.realSnapshot(), this.#generation);
    } else {
      const scale = resolveScale(this.#runOrigin.simulation.scale);
      const measure = (node: string, field: "processed" | "failed" | "dropped" | "rejected" | "backlog") =>
        (this.engine.measure({ node, field }) ?? 0) * scale;
      this.#health.observe(
        {
          time: this.engine.metrics().time,
          scale,
          nodes: Object.fromEntries(
            this.#present().map(({ id }) => [
              id,
              {
                processed: measure(id, "processed"),
                failed: measure(id, "failed"),
                dropped: measure(id, "dropped"),
                rejected: measure(id, "rejected"),
                backlog: measure(id, "backlog"),
              },
            ]),
          ),
          edges: {},
        },
        this.#generation,
      );
    }
  }

  /** After each step of a seek or a replay. Both stop where a health sample is due, so either ends in the same verdict. */
  #stepped(): void {
    this.#dirty = true;
    if (this.engine.metrics().time >= this.#health.due) this.#observeHealth();
    this.#captureCheckpoint();
  }

  /** Too much on its way for a checkpoint. */
  #full(): boolean {
    return this.engine.metrics().inSystem * MESSAGE_BYTES > CHECKPOINT_BYTES;
  }

  #captureCheckpoint(force = false): void {
    if (!this.runner) return;
    const time = this.runner.state().time;
    if (!force && time < this.#checkpointAt + 5000) return;
    this.#checkpointAt = time;
    this.#observeHealth();
    const cp = this.runner.checkpoint();
    const health = this.#health.checkpoint();
    this.checkpoints.push({
      cp,
      seq: this.#applied,
      trail: this.#trail.length,
      health,
      // Health samples contain eleven numbers a node and seven an edge.
      // Count their fixed shapes without cloning the observational history just to size it.
      bytes:
        cp.bytes + 160 + health.length * (128 + 128 * this.#diagram.nodes.length + 96 * this.#diagram.edges.length),
    });
    this.checkpoints = trimCheckpoints(this.checkpoints);
  }

  /** `again`: the same run from its start, for a replay or a seek. What joined it joins again, at its moment. */
  #build(again = false): "ok" | "refused" {
    this.#continuity = {};
    this.#resourceError = this.#sim ? faultTimelineProblem(this.#diagram, this.#sim) : undefined;
    if (this.#resourceError) {
      this.#sim = null;
      this.#base = null;
    }
    const engineOpts = {
      roleOf: this.#opts.roleOf,
      maxParticles: this.#opts.maxParticles,
      traceHistory: TRACE_HISTORY,
    };
    // By now a simulation may name what joined. That run has it from the start.
    const keep = JOINS && again && !!this.#sim && !this.#joins.some(({ op }) => names(this.#sim!, op));
    const diagram = keep ? this.#started() : this.#diagram;
    if (!keep) {
      if (this.#joins.length) this.#log = this.#log.filter((e) => !isExtend(e));
      this.#joins = [];
    }
    let start: Simulation;
    if (this.#sim) {
      // No saved dot scale: pick one from the traffic (the 1/2/5 series, about 60 dots a second at
      // most), so dense runs stay readable as separate dots instead of merging into solid lines.
      const sim = this.#sim.scale === undefined ? { ...this.#sim, scale: autoScale(this.#sim, diagram) } : this.#sim;
      start = { ...sim, seed: sim.seed ?? this.#opts.seed ?? DEFAULT_SEED };
      try {
        this.runner = createSimulationRun(diagram, sim, {
          ...engineOpts,
          seed: this.#opts.seed ?? DEFAULT_SEED,
        });
      } catch (error) {
        if (!this.#recoverBudget(error)) throw error;
        this.#needsRestart = true;
        this.#cancelReplay();
        return "refused";
      }
      this.engine = this.runner.engine;
    } else {
      this.runner = null;
      this.engine = createEngine({ ...engineOpts, seed: this.#opts.seed ?? DEFAULT_SEED });
      this.engine.load(
        this.#diagram,
        hasCacheRules(this.#diagram)
          ? startingCacheRates(this.#diagram, freePlaySimulation(this.#diagram, this.#inputs))
          : undefined,
      );
      // Free play's inputs: overrides, rates × traffic, Capacity × and an automatic dot scale.
      this.#freeScale = freePlayScale(this.#diagram, this.#inputs);
      this.engine.setScale(this.#freeScale);
      this.#freeApplied = freePlayProps(this.#diagram, this.#inputs);
      this.engine.setNodePropsBatch(this.#freeApplied as Record<string, NodeSimProps>, this.#inputs.capacity ?? 1);
      // Free play as a simulation with no script of its own: the diagram's entry rates run while traffic is on.
      start = {
        id: "free-play",
        // eslint-disable-next-line local/no-literal-ui-text -- internal: never shown
        title: "Free play",
        seed: this.#opts.seed ?? DEFAULT_SEED,
        scale: this.#freeScale,
        durationMs: 60000,
        traffic: [],
        setup: { props: this.#freeApplied },
        multipliers: { capacity: this.#inputs.capacity ?? 1 },
      };
    }
    this.#applySpeed();
    this.#ahead = undefined;
    // A fresh engine reflects no logged op: whoever replays the log moves this on. Free play starts a new one.
    this.#standAt(again && this.#sim ? 0 : Infinity);
    this.#applied = 0;
    this.engine.setTraffic(this.#traffic);
    // A new engine: a new origin, detached from anything that can change later, and an empty trail.
    this.#initialInputs = deepFreeze(structuredClone(this.#inputs));
    this.#runOrigin = deepFreeze(structuredClone({ diagram, simulation: start, initialTraffic: this.#traffic }));
    this.#trail = [];
    this.#invalidateVerification();
    this.#tweaks = new Map();
    this.#injector = createRealCountInjector(
      this.engine,
      (id) => this.#diagram.nodes.find((n) => n.id === id),
      this.#opts.roleOf ?? stencilRole,
      this.#diagram.planning,
    );
    this.checkpoints = [];
    this.#generation++;
    this.#needsRestart = false;
    this.#dirty = true;
    this.#captureCheckpoint(true);
    return "ok";
  }
}
