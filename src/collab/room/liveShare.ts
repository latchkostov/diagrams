import type { DiagramFile, Simulation } from "../../model/types";
import type { LiveController, ReplayStart } from "../../live/controller";
import type { LiveOp, LogEntry } from "../../live/controlLog";
import { createFollowClock, TICK_MS, type SimClock } from "../../live/simClock";
import type { TimedReplayControl } from "../../sim/replayControls";
import type { LiveInputs } from "../../live/capacityModel";
import type { WatchedSession } from "../../live/watchBridge";
import { whenRuntimes } from "../../live/runtimeWait";
import { snapshotDigest } from "../../sim/digest";
import { ENGINE_VERSION } from "../../sim/version";
import { withAddition, type Addition } from "../../sim/additions";
import { validateDiagram } from "../../interop/native";
import { parseOp } from "./liveWire";

// Only types and small modules nothing in the live view's chunk imports come from src/live and src/sim here: the
// room's chunk stays apart from the live view's (it reaches the running session through src/live/watchBridge.ts).

const tickTime = (tick: number) => tick * TICK_MS;

// Watch together (shared Live design, P2): the room's host drives Live and everyone who chooses Watch follows the
// same run in lockstep, about half a second behind. Nothing streams the simulation: each follower runs the same
// engine (bit-identical in every browser, P1) and the host sends what changes it, as the control log's ops on their
// ticks, with a clock beacon twice a second and a state digest every few simulated seconds.
//
// Every run starts the same way for everyone, whether it's a new run (Restart, another simulation, Play after the
// run ended) or someone joining one under way: the run's start (its settings and the diagram's node props then),
// its log so far, and the host's clock with the last slice ("bootstrap"). A follower rebuilds from that and catches
// up; it rebuilds the same way when its digest differs, or when it finds an op missing (it asks for the run again).
// Twice drifted on one run, it watches on its own.
//
// A follower applies the host's ops through its controller's own remote-op API (`applyRemote`), which logs them as
// the host's: only this person's own changes end following.
//
// Cooperative: frames are the room's (encrypted, any member could have sent them), and followers trust the host
// presence names. Signed roles come later (P4). What arrives is checked in full first (./liveWire.ts), and what a
// follower keeps of a run is bounded.

/** How far behind the host a follower plays: room for the network's jitter, so ops arrive before their tick. */
export const PLAYOUT_MS = 500;
/** No beacon from the host for this long: their connection dropped, and followers wait. */
export const HOST_SILENT_MS = 3_000;
/** Beacons a second, and how often (in simulated time) the host sends a digest. */
export const BEACON_MS = 500;
export const DIGEST_EVERY_TICKS = 500;
/** A follower waiting for the run (or for an op a digest names) asks again after this long. */
export const ASK_MS = 2_500;
/** Asks in a row without getting the run, or rebuilds of one run, before a follower watches on its own. */
export const MAX_RESYNCS = 5;
/** A run's log is sent in slices of about this many bytes of JSON (each one frame, or a few parts). */
const SLICE_BYTES = 12 * 1024;
/** A run whose log has grown past either of these isn't sent any more (the next run is); nor is it kept. */
export const MAX_RUN_BYTES = 1024 * 1024;
export const MAX_RUN_ENTRIES = 20_000;
/** How long a handoff may take, at most: the run held where it was handed over, then caught up to there. */
export const HANDOFF_MS = 30_000;
/** Digests a follower keeps waiting for their tick, at most. */
export const MAX_DIGESTS = 32;
/** One peer's requests for the whole run: at most one per this long (a follower asks every ASK_MS). */
const REQUEST_MS = 2_000;
/** A follower's catch-up advances this many ticks at a time, checking its deadline between them. */
export const CATCH_UP_TICKS = 10;
/** And yields to the page after about this many ms. */
export const CATCH_UP_SLICE_MS = 8;
/** A seek that runs at most this much simulated time at once is applied as it is; longer, it goes in slices. */
const NEAR_SEEK_MS = 5_000;

export interface RunStart {
  engine: string;
  /** The selected simulation (its saved definition, or a draft's), or null for free play. */
  simulation: Simulation | null;
  traffic: boolean;
  inputs: LiveInputs;
  speed: number;
  title: string;
  /** The diagram's node props (by node id) as the run started: the log's edits apply to these, on their ticks. */
  props: Record<string, Record<string, unknown>>;
}

export type WireEntry = Pick<LogEntry, "seq" | "tick" | "op">;
export interface HostClock {
  tick: number;
  /** The run's clock moves (playing, not at a pausing note, not finished). */
  playing: boolean;
  speed: number;
  /** The host's play button: on (playing, or waiting at a note to go on), or paused. */
  on: boolean;
}

/**
 * The Live protocol's version, sent with every run's start: a follower on another one (an older or newer page) can't
 * read the run, and says so (reload) rather than asking for it again and again.
 */
export const LIVE_PROTOCOL = 2;

export type LiveMessage =
  | { t: "start"; v: number; run: string; start: RunStart }
  /** A start on another protocol version (./liveWire.ts says so before reading the rest). */
  | { t: "incompatible"; run: string }
  | { t: "log"; run: string; entries: WireEntry[]; done: boolean; clock?: HostClock }
  | { t: "op"; run: string; entry: WireEntry }
  /** `seq`: the run's last op, so that who missed it notices, also while the run stands still. */
  | ({ t: "beacon"; run: string; seq: number } & HostClock)
  | { t: "digest"; run: string; tick: number; seq: number; hash: number }
  | { t: "stop"; run: string }
  | { t: "hello" }
  // Hosts and requests (P3, ./roles.ts): the driver hands its run to the next driver at a tick; someone asks the
  // host and co-hosts to drive, or to show their own Live; they answer; a leaving host names the next one.
  | { t: "handoff"; run: string; to: string; tick: number; seq: number }
  | { t: "ask"; what: "drive" | "show"; title?: string }
  | { t: "answer"; to: string; what: "drive" | "show"; yes: boolean }
  | { t: "host"; to: string; cohosts: string[]; driver?: string };

/** A shared run as its driver has it: what a new driver continues from, and the old one goes on following. */
export interface RunSnapshot {
  id: string;
  start: RunStart;
  entries: WireEntry[];
  /** The last op's seq: the next driver's ops come after it. */
  seq: number;
}

/** What became of a message: sent; too large to send at all; or not sent now (the room's closed, or not allowed). */
export type SendResult = "sent" | "too-large" | "refused";

/** The room's live channel, as this module sees it (./watch.ts over the session). */
export interface LiveChannel {
  send(message: LiveMessage, to?: string): SendResult;
  onMessage(listener: (sender: string, from: string, message: LiveMessage) => void): () => void;
}

/** Wall time and timers: the page's, or a test's. */
export interface LiveTimers {
  now(): number;
  every(ms: number, fn: () => void): () => void;
  soon(fn: () => void): () => void;
}

export const pageTimers: LiveTimers = {
  now: () => performance.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  },
  soon(fn) {
    const id = setTimeout(fn, 0);
    return () => clearTimeout(id);
  },
};

const digestOf = (c: LiveController) => {
  const { snapshot, draws } = c.digestInputs();
  return snapshotDigest(snapshot, draws);
};

const titleOf = (sim: Simulation | null) => sim?.title ?? "Free play";
const sizeOf = (e: WireEntry) => JSON.stringify(e).length;
/** Changes a seek back doesn't undo: the host's run is rebuilt with them in place. */
const PERSISTENT = new Set<LiveOp["kind"]>(["patch", "commit", "inputs", "base"]);

/** Entries in one slice of a run's log, at most (./liveWire.ts takes up to 500). */
const ENTRIES_PER_SLICE = 400;

/**
 * An entry as it goes on the wire. A diagram edit's removed keys are `undefined` in its patch, which JSON drops:
 * they travel as null (./liveWire.ts allows it there) and come back as undefined (`fromWire`).
 */
function wire({ seq, tick, op }: WireEntry): WireEntry {
  // What a component's notes say is in the document, at any length.
  if (op.kind === "extend") return { seq, tick, op: { ...op, nodes: op.nodes.map(({ description: _, ...n }) => n) } };
  if (op.kind !== "patch") return { seq, tick, op };
  const patches = Object.fromEntries(
    Object.entries(op.patches).map(([id, patch]) => [
      id,
      Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === undefined ? null : v])),
    ]),
  );
  return { seq, tick, op: { ...op, patches } as LiveOp };
}

function fromWire(op: LiveOp): LiveOp {
  if (op.kind !== "patch") return op;
  const patches = Object.fromEntries(
    Object.entries(op.patches).map(([id, patch]) => [
      id,
      Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === null ? undefined : v])),
    ]),
  );
  return { ...op, patches } as LiveOp;
}

/** The diagram's node props, by node id. */
const propsOf = (d: DiagramFile) => Object.fromEntries(d.nodes.map((n) => [n.id, n.props ?? {}]));

/** Whether the run's clock moves: playing, not at a pausing note, not finished. */
function playingNow(c: LiveController): boolean {
  const run = c.runNow;
  return c.isPlaying && !run?.waiting && !run?.done;
}

/** The host's clock now (as the controller is, published or not: an op's listener hears it first). */
function clockOf(c: LiveController): HostClock {
  return { tick: c.tick, playing: playingNow(c), speed: c.settings.speed, on: c.isPlaying };
}

// ---------------------------------------------------------------- the host's side

/** What the host's run tells the room's presence: absent while there's nothing to watch. */
export interface DriverShow {
  run: string;
  title: string;
  playing: boolean;
}

/**
 * Positive values count edits already folded into the rebuilt engine. A negative
 * value counts early Inputs edits replaced by a single snapshot in the local log.
 * Only a traffic switch can safely sit between those tick-zero edits. Other actions
 * may have used the intermediate settings, so Watch must restart that run.
 */
function editOffset(controls: readonly TimedReplayControl[], edits: readonly WireEntry[]): number | undefined {
  let offset = edits.length;
  for (const { op } of controls) if (op.kind === "configuration") offset--;
  if (offset >= 0) return offset;
  if (!edits.length || edits[0].tick !== 0 || edits[0].op.kind !== "inputs") return undefined;
  let remaining = 1 - offset;
  for (const { time, op } of controls) {
    if (time !== 0) return undefined;
    if (op.kind === "configuration") {
      if (--remaining === 0) return offset;
    } else if (op.kind !== "traffic") return undefined;
  }
  return undefined;
}

/**
 * How the controller's current run started, when its log still says (the host's session usually joins the room as
 * it mounts, its log a few ops long): the defaults for a session's first run, or the run's first op (another
 * simulation, Restart, an edit, Play after the end). Undefined when it can't be told (an Inputs change since, of
 * which the log keeps only the latest; a changed saved definition, a saved Inputs, a diagram edit or a component that
 * joined, which the diagram now includes): that run isn't shared, the next one is.
 */
export function runOrigin(c: LiveController): RunStart | undefined {
  const log = c.controlLog();
  const first = log[0];
  const fresh = c.runId === 1;
  if (!fresh && !first) return undefined;
  const inputs = log.filter((e) => e.op.kind === "inputs");
  if (inputs.length > 1 || (inputs[0] && inputs[0].tick > 0)) return undefined;
  if (log.some((e) => e.op.kind === "patch" || e.op.kind === "commit") || c.hasJoins) return undefined;
  if (!fresh && log.some((e) => e.op.kind === "base")) return undefined;
  const state = c.getState();
  const seek = log.some((e) => e.op.kind === "seek");
  const replay =
    seek || inputs.length || log.some((e) => e.op.kind === "traffic") ? c.verificationContext() : undefined;
  if ((seek || inputs.length) && replay) {
    const edits = log.filter((e) => PERSISTENT.has(e.op.kind));
    if (editOffset(replay.controls, edits) === undefined) return undefined;
  }
  const traffic = replay?.origin.initialTraffic ?? state.traffic;
  const simulation = fresh ? null : state.simulation;
  return {
    engine: ENGINE_VERSION,
    simulation,
    traffic,
    // The engine may have been rebuilt with a multiplier before the last tick-zero edit.
    inputs: inputs.length ? c.initialInputs : state.inputs,
    speed: fresh ? 1 : state.speed,
    title: titleOf(simulation),
    props: propsOf(c.currentDiagram),
  };
}

/**
 * The host's Live run, shared: each op as it's logged, beacons, digests, and the run from its start for every new
 * run and anyone who asks. A run too large to send stops being shown, and says so (onError); the next one is.
 */
export class LiveDriver {
  private run?: {
    id: string;
    number: number;
    start: RunStart;
    entries: WireEntry[];
    bytes: number;
    broken: boolean;
    /** The run's own op numbering (it outlives a driver: the next one goes on from here). */
    seq: number;
  };
  /** The controller's run this driver is on (one it couldn't describe isn't shared: `run` is then absent). */
  private number: number;
  private nextDigest = DIGEST_EVERY_TICKS;
  private readonly nonce = Math.random().toString(36).slice(2, 10);
  /** Runs shared so far: a run shared afresh (a seek back that rewrote it) gets an id of its own. */
  private shared = 0;
  private readonly stops: (() => void)[] = [];
  private readonly requests = new Map<string, number>();
  private readonly asking = new Set<string>();
  private answer?: () => void;
  private lastShow = "";

  constructor(
    private readonly channel: LiveChannel,
    private readonly watched: WatchedSession,
    private readonly onShow: (show: DriverShow | null) => void,
    /** `rebased`: a seek made it a new run. */
    private readonly onError: (problem: "too-large" | "rebased") => void = () => {},
    private readonly timers: LiveTimers = pageTimers,
    /** A run handed over by the last driver: this one goes on with it, from where this controller is. */
    adopt?: RunSnapshot,
  ) {
    const c = watched.controller;
    this.number = c.runId;
    c.sendable = (op) => !!parseOp(JSON.parse(JSON.stringify(wire({ seq: 1, tick: 0, op }).op)));
    if (adopt) {
      const entries = adopt.entries.map((e) => ({ ...e }));
      this.run = {
        id: adopt.id,
        number: c.runId,
        start: adopt.start,
        entries,
        bytes: entries.reduce((n, e) => n + sizeOf(e), 0),
        broken: false,
        seq: adopt.seq,
      };
      this.nextDigest = c.tick + DIGEST_EVERY_TICKS;
      this.show();
    } else {
      const origin = runOrigin(c);
      if (origin) {
        const log = c.controlLog();
        if (log.some((e) => e.op.kind === "seek")) this.shareReplay(origin, log);
        else this.begin(c.runId, origin, log);
      }
    }
    this.stops.push(
      () => (c.sendable = () => true),
      c.onOp((entry, _origin, replayFrom) => this.logged(entry, replayFrom)),
      channel.onMessage((_sender, from, message) => {
        if (message.t === "hello") this.asked(from);
      }),
      timers.every(BEACON_MS, () => this.beat()),
    );
  }

  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.answer?.();
    this.answer = undefined;
    if (this.run && !this.run.broken) this.channel.send({ t: "stop", run: this.run.id });
    this.run = undefined;
    this.show();
  }

  /** The run this host shares now (its id), if any. */
  get runId(): string | undefined {
    return this.run && !this.run.broken ? this.run.id : undefined;
  }

  /**
   * The run can be handed over now: the controller is at its logged ops' state. While it replays an Inputs change
   * (or waits to), its tick is a replay's, which the next driver couldn't come level with.
   */
  get ready(): boolean {
    const c = this.watched.controller;
    const last = this.run?.entries.at(-1);
    return !c.busy && !(last && c.tick < last.tick);
  }

  /**
   * Hands the run to the next driver (`to`, a sender) at this controller's tick and stops driving (no stop: the run
   * goes on). Returns the run, for this person to go on following it from here. Only when `ready`.
   */
  handoff(to: string): RunSnapshot | undefined {
    const run = this.run && !this.run.broken ? this.run : undefined;
    for (const stop of this.stops.splice(0)) stop();
    this.answer?.();
    this.answer = undefined;
    this.run = undefined;
    if (run) {
      const clock = clockOf(this.watched.controller);
      // Finishing turns Play off without a Pause op. After a rewind the next driver needs
      // that clock before the handoff switches followers away from this sender.
      if (!clock.on) this.channel.send({ t: "beacon", run: run.id, seq: run.seq, ...clock });
      this.channel.send({ t: "handoff", run: run.id, to, tick: clock.tick, seq: run.seq });
    }
    this.show();
    return run && { id: run.id, start: run.start, entries: run.entries, seq: run.seq };
  }

  private begin(number: number, start: RunStart, entries: readonly WireEntry[]): void {
    const copies: WireEntry[] = [];
    let bytes = 0;
    for (const e of entries) {
      const copy = wire({ ...e, seq: copies.length + 1 });
      bytes += sizeOf(copy);
      if (bytes > MAX_RUN_BYTES || copies.length === MAX_RUN_ENTRIES) break;
      copies.push(copy);
    }
    if (copies.length !== entries.length && this.run && !this.run.broken) return this.broke();
    this.number = number;
    this.run = {
      id: `${this.nonce}.${number}.${++this.shared}`,
      number,
      start,
      entries: copies,
      bytes,
      broken: false,
      seq: copies.length,
    };
    if (copies.length !== entries.length) return this.broke();
    this.nextDigest = this.watched.controller.tick + DIGEST_EVERY_TICKS;
    // Everyone gets a new run from its start (a follower on the last one starts over with it).
    this.bootstrap();
    this.show();
  }

  /** The run's start as the controller is now (its published state isn't updated yet when an op starts a run). */
  private startNow(select?: Simulation | null): RunStart {
    const c = this.watched.controller;
    const state = c.settings;
    const simulation = select !== undefined ? select : state.simulation;
    return {
      engine: ENGINE_VERSION,
      simulation,
      traffic: state.traffic,
      // Another simulation starts with no what-ifs; a restart or an edit keeps them.
      inputs: select !== undefined ? { props: {}, rates: {} } : state.inputs,
      speed: state.speed,
      title: titleOf(simulation),
      props: propsOf(c.currentDiagram),
    };
  }

  /**
   * A seek back across an edit: the controller has the edit from the start of its run now, which the log doesn't say. Shares
   * the run as it was played instead. Everything else a rewind replays is in the log, as guests have it.
   * Play and speed come from the bootstrap clock, never from abandoned playback commands.
   */
  private shareReplay(start: RunStart, entries: readonly WireEntry[]): void {
    const c = this.watched.controller;
    const { origin, controls } = c.verificationContext();
    // In saved simulations each in-place edit contributes one configuration control. Earlier edits
    // were folded into the engine by a rebuild. Keep the original wire ops for the remaining edits,
    // including successive Inputs snapshots (the controller log keeps only the latest).
    const edits = entries.filter((e) => PERSISTENT.has(e.op.kind));
    const offset = editOffset(controls, edits);
    if (offset === undefined) {
      // Do not send a seek that would knowingly put guests on a different timeline.
      return this.withdraw(c.runId);
    }
    let index = Math.max(0, offset);
    let skip = -offset;
    // Without what joined on the way: the controls have that.
    const baseline = { ...(index === edits.length ? this.startNow() : start), props: propsOf(origin.diagram) };
    baseline.traffic = origin.initialTraffic;
    for (const { op } of index === edits.length ? [] : edits.slice(0, index)) {
      if (op.kind === "inputs") baseline.inputs = op.inputs;
      if (op.kind === "base" || op.kind === "commit") baseline.simulation = op.simulation;
      if (op.kind === "commit") baseline.inputs = { props: {}, rates: {} };
    }
    baseline.title = titleOf(baseline.simulation);
    const replay: WireEntry[] = [];
    for (const { time, op } of controls) {
      if (op.kind === "configuration" && skip > 0) {
        skip--;
        continue;
      }
      replay.push({
        tick: time / TICK_MS,
        seq: replay.length + 1,
        op: op.kind === "configuration" ? edits[index++].op : op,
      });
      if (replay.length > MAX_RUN_ENTRIES) break;
    }
    this.begin(c.runId, baseline, replay);
  }

  private logged(entry: LogEntry, replayFrom?: ReplayStart): void {
    if (entry.run !== this.number) {
      // A new run (Restart, another simulation, an edit, Play after the end): it starts from the state just before
      // this op, and everyone gets it from its start.
      this.begin(entry.run, this.startNow(entry.op.kind === "select" ? entry.op.simulation : undefined), [entry]);
      return;
    }
    const run = this.run;
    if (!run || run.broken) return;
    // A seek back cut the controller's log there: so does this copy.
    if (entry.op.kind === "seek") {
      // What joined may be there from the start of the run now: a new one, for everybody.
      const rebased = !this.watched.controller.hasJoins && run.entries.some((e) => e.op.kind === "extend");
      if (rebased) this.onError("rebased");
      let persistent = rebased;
      run.entries = run.entries.filter((e) => {
        // An edit clears checkpoints. Rebuilding from zero applies its values from the
        // start, even if the rewind landed after the edit and kept it in the log.
        if (PERSISTENT.has(e.op.kind) && (e.tick > entry.tick || replayFrom?.rebuilt)) persistent = true;
        return e.tick <= entry.tick;
      });
      if (persistent) return this.shareReplay(run.start, run.entries);
    }
    const copy = wire({ ...entry, seq: ++run.seq });
    run.entries.push(copy);
    run.bytes += sizeOf(copy);
    if (run.bytes > MAX_RUN_BYTES || run.entries.length > MAX_RUN_ENTRIES) return this.broke();
    // Not sent now (the room busy or closed): followers find it missing and ask for the run.
    if (this.channel.send({ t: "op", run: run.id, entry: copy }) === "too-large") return this.broke();
    if (entry.op.kind === "play" || entry.op.kind === "resume") this.show();
  }

  /**
   * A follower asked for the run: at most once per peer every REQUEST_MS. Asks together (several joining at once)
   * get one answer, to everyone; a follower already on the run ignores what it didn't ask for.
   */
  private asked(from: string): void {
    const now = this.timers.now();
    const last = this.requests.get(from);
    if (last !== undefined && now - last < REQUEST_MS) return;
    this.requests.set(from, now);
    this.asking.add(from);
    this.answer ??= this.timers.soon(() => {
      this.answer = undefined;
      const peers = [...this.asking];
      this.asking.clear();
      this.bootstrap(peers.length === 1 ? peers[0] : undefined);
    });
  }

  /** The run from its start, to everyone or one peer: its start, its log in slices by size, the clock with the last. */
  private bootstrap(to?: string): void {
    const run = this.run;
    if (!run || run.broken) return;
    const send = (message: LiveMessage) => {
      const result = this.channel.send(message, to);
      if (result === "too-large") this.broke();
      return result === "sent";
    };
    if (!send({ t: "start", v: LIVE_PROTOCOL, run: run.id, start: run.start })) return;
    let slice: WireEntry[] = [];
    let bytes = 0;
    for (const e of run.entries) {
      const size = sizeOf(e);
      if (slice.length && (bytes + size > SLICE_BYTES || slice.length >= ENTRIES_PER_SLICE)) {
        if (!send({ t: "log", run: run.id, entries: slice, done: false })) return;
        slice = [];
        bytes = 0;
      }
      slice.push(e);
      bytes += size;
    }
    send({ t: "log", run: run.id, entries: slice, done: true, clock: clockOf(this.watched.controller) });
  }

  /** A run that can't be described isn't shared (the next one is): followers are told it stopped. */
  private withdraw(number: number): void {
    if (this.run && !this.run.broken) this.channel.send({ t: "stop", run: this.run.id });
    this.run = undefined;
    this.number = number;
    this.show();
  }

  /** This run can't be sent (too large): it's no longer shown; the next run is. */
  private broke(): void {
    if (!this.run || this.run.broken) return;
    this.run.broken = true;
    this.channel.send({ t: "stop", run: this.run.id });
    this.show();
    this.onError("too-large");
  }

  private beat(): void {
    const c = this.watched.controller;
    // A new run with no op yet (free play starts over when its Inputs change): nothing has changed it since it
    // started (every change is an op), so it's shared from its start with the settings it has now.
    if (c.runId !== this.number) {
      if (!c.controlLog().length) this.begin(c.runId, this.startNow(), []);
      else this.withdraw(c.runId);
    }
    const run = this.run;
    if (!run || run.broken) return;
    // Replaying (an Inputs change rewrites the run from its start), or about to: the engine isn't at the logged
    // ops' state, so nothing's said about its clock or state meanwhile.
    const last = run.entries.at(-1);
    if (c.busy || (last && c.tick < last.tick)) return;
    const clock = clockOf(c);
    this.channel.send({ t: "beacon", run: run.id, seq: last?.seq ?? 0, ...clock });
    if (clock.tick >= this.nextDigest) {
      const seq = last?.seq ?? 0;
      this.channel.send({ t: "digest", run: run.id, tick: clock.tick, seq, hash: digestOf(c) });
      this.nextDigest = clock.tick + DIGEST_EVERY_TICKS;
    }
    this.show();
  }

  private show(): void {
    const run = this.run;
    const show =
      run && !run.broken ? { run: run.id, title: run.start.title, playing: playingNow(this.watched.controller) } : null;
    const key = JSON.stringify(show);
    if (key === this.lastShow) return;
    this.lastShow = key;
    this.onShow(show);
  }
}

// ---------------------------------------------------------------- a follower's side

export type FollowPhase =
  | "joining" // asked for the host's run (or for it again), waiting for it
  | "catching-up" // replaying the run so far
  | "following" // in lockstep
  | "host-dropped" // no beacon from the host: holding still
  | "cant-follow"; // drifted twice on one run (or can't get it): watch on your own instead

export interface FollowStatus {
  phase: FollowPhase;
  /** While catching up: how far (ms of simulated time) of how far. */
  progress?: { at: number; of: number };
  /** Why it can't follow, when it's more than drift: the host's engine differs, or the run is too large to keep. */
  reason?: "version" | "too-large";
}

interface FollowedRun {
  id: string;
  start: RunStart;
  /** The host's log as it is (a seek back cut it, as it cut the host's), in order. */
  entries: WireEntry[];
  /** The run's log so far has arrived (its last slice, with the host's clock). */
  complete: boolean;
  /** Received of this run so far (bootstrap and ops, whatever a seek cut since): bounded. */
  bytes: number;
  count: number;
}

/** The diagram with the run's starting node props in place of its own (its structure, and what it costs, is the room's). */
function withBaseline(d: DiagramFile, props: Record<string, Record<string, unknown>>): DiagramFile {
  const own = (n: DiagramFile["nodes"][number]) => ({ ...props[n.id], costInputs: n.props?.costInputs });
  // What the run didn't start with is in its log, if it joined. The document may have it already, or not yet.
  const there = (id: string) => Object.hasOwn(props, id);
  return {
    ...d,
    nodes: d.nodes.filter((n) => there(n.id)).map((n) => ({ ...n, props: own(n) })),
    edges: d.edges.filter((e) => there(e.from) && there(e.to)),
  };
}

/** Whether a diagram can have this addition, with nothing of it put right or left out. */
function fits(d: DiagramFile, { nodes, edges }: Addition): boolean {
  const next = withAddition(d, { nodes, edges });
  const checked = validateDiagram({ ...next, simulations: undefined });
  const added = (of: DiagramFile) => JSON.stringify([of.nodes.slice(d.nodes.length), of.edges.slice(d.edges.length)]);
  return checked.ok && added(checked.diagram) === added(next) && next.nodes.length === d.nodes.length + nodes.length;
}

/** Ops that rewrite the run's history: the controller replays it; that replay runs now, not after its pause. */
const REWRITES = new Set<LiveOp["kind"]>(["inputs", "base", "commit"]);

/**
 * Follows the host's run. While following, the bridge's pace hook moves this browser's run toward the host's tick
 * minus the playout delay (src/live/simClock.ts), stopping exactly on each op's tick to apply it, and on each
 * digest's tick to compare. Any op this person makes on their own ends following (onLocal).
 */
export class LiveFollower {
  private run?: FollowedRun;
  /** The next entry to apply, and the last applied one's seq. */
  private next = 0;
  private appliedSeq = 0;
  /** The highest seq received on this run: the host's ops come one after another, so a jump means one's missing. */
  private seen = 0;
  private digests: { tick: number; seq: number; hash: number; at: number }[] = [];
  /** Playback commands newer than a clock supersede its settings independently, even on the same tick. */
  private lastPlaySeq = 0;
  private lastSpeedSeq = 0;
  private beacon?: HostClock & { at: number; seq: number };
  /** A handoff in progress: the old driver is silent and the next one not yet driving; that's expected until then. */
  private handoffUntil = -Infinity;
  /** Asked for the run, and not had it whole yet. */
  private asking = false;
  /** An op is missing (the next one received skipped it): holding still, asking for the run. */
  private missing = false;
  private lastAsk = -Infinity;
  private mismatches = 0;
  private resyncs = 0;
  private rebuilds = 0;
  private status: FollowStatus = { phase: "joining" };
  private announced = false;
  private disposed = false;
  /** Has what any run needs: takes the host's messages. */
  private started = false;
  private afterHold?: () => void;
  private cancelCatchUp?: () => void;
  private readonly clock: SimClock;
  private readonly stops: (() => void)[] = [];

  constructor(
    private readonly channel: LiveChannel,
    private readonly watched: WatchedSession,
    /** The driver's sender id (presence's): who this follows (a handoff names the next one). */
    private host: string,
    private readonly onStatus: (status: FollowStatus) => void,
    /** This person changed the run themselves (they watch on their own from here). */
    private readonly onLocal: () => void,
    private readonly timers: LiveTimers = pageTimers,
    /** The run this person drove until now: followed from here, where this controller is, with nothing to ask. */
    adopt?: RunSnapshot,
  ) {
    this.clock = createFollowClock(() => this.target());
    let waited = false;
    this.stops.push(
      channel.onMessage((sender, _from, message) => {
        if (sender !== this.host) return;
        if (this.started) this.receive(message);
        // Whoever has the run by the time this can start is who it asks.
        else if (message.t === "handoff") this.host = message.to;
      }),
      // The scaling policies and the cache runtime come first, whatever this run has: then none of the host's ops can
      // ever need something this browser hasn't got.
      // Whoever had to wait missed what the next driver did meanwhile, so it asks, even for its own run.
      whenRuntimes(() => this.start(waited ? undefined : adopt)),
    );
    waited = true;
  }

  /** Asks for the run, or goes on from the one it has. */
  private start(adopt?: RunSnapshot): void {
    this.started = true;
    this.stops.push(
      // Only this person's own changes: the host's (applyRemote) and the document's sync are neither.
      this.c.onOp((_entry, origin) => {
        if (origin === "user") this.onLocal();
      }),
      this.timers.every(BEACON_MS, () => this.check()),
    );
    if (adopt) {
      const c = this.c;
      this.run = { id: adopt.id, start: adopt.start, entries: adopt.entries, complete: true, bytes: 0, count: 0 };
      this.next = adopt.entries.length;
      this.appliedSeq = this.seen = adopt.seq;
      // Holding where it handed over until the next driver's beacons say how the run goes on.
      this.setClock({ tick: c.tick, playing: false, speed: c.settings.speed, on: c.isPlaying });
      this.publish({ phase: "following" });
    } else {
      this.publish({ phase: "joining" });
      this.ask();
    }
  }

  /** Who this follows now (a handoff moves it to the next driver). */
  get driver(): string {
    return this.host;
  }

  /** It has this run whole (what a handoff of it needs to go on from). */
  holds(run: string): boolean {
    return !!this.run?.complete && this.run.id === run;
  }

  /**
   * The run, once this browser is level with a handoff (on its tick, every op up to its seq applied): what this
   * person goes on driving from. Undefined until then.
   */
  levelWith(tick: number, seq: number): RunSnapshot | undefined {
    const run = this.run;
    const c = this.c;
    // A slice can reach the handoff tick just before it yields to restore Play and speed.
    if (
      this.status.phase !== "following" ||
      !run?.complete ||
      this.afterHold ||
      c.busy ||
      c.tick !== tick ||
      this.appliedSeq < seq ||
      this.next < run.entries.length ||
      !this.documented()
    )
      return undefined;
    return { id: run.id, start: run.start, entries: run.entries, seq: this.seen };
  }

  /** The document here has all of the run's diagram: whoever drives takes the document's, and would lose the rest. */
  private documented(): boolean {
    const all = ({ nodes, edges }: DiagramFile) => [...nodes, ...edges].map(({ id }) => id);
    const has = new Set(all(this.watched.getDiagram()));
    return all(this.c.currentDiagram).every((id) => has.has(id));
  }

  /**
   * This person changed the run themselves while following: it's put back as the run is (rebuilt), without counting
   * as drift.
   */
  restore(): void {
    if (this.run?.complete) this.rebuild(true);
  }

  dispose(): void {
    this.disposed = true;
    this.stopCatchUp();
    for (const stop of this.stops.splice(0)) stop();
  }

  get phase(): FollowPhase {
    return this.status.phase;
  }

  private get c(): LiveController {
    return this.watched.controller;
  }

  /** The frame's pace: what the run may advance now (0: hold still). */
  pace(proposedMs: number): number {
    if (this.afterHold && !this.c.isHeld) {
      const resume = this.afterHold;
      this.afterHold = undefined;
      resume();
      return 0;
    }
    if (this.status.phase === "host-dropped" && this.fresh()) this.publish({ phase: "following" });
    if (this.status.phase !== "following" || this.missing) return 0;
    if (!this.fresh()) {
      this.publish({ phase: "host-dropped" });
      return 0;
    }
    // Slow motion owns the speed and declines seeks. Keep due commands queued until it releases the run.
    if (this.c.isHeld || !this.applyDue()) return 0;
    return this.clock.pace(proposedMs, { tick: this.c.tick, speed: this.c.getState().speed });
  }

  /** Twice a second: a wait that's gone on too long (for the run, or for an op a digest names) asks again. */
  private check(): void {
    if (this.status.phase === "cant-follow") return;
    const now = this.timers.now();
    if (this.asking || this.missing) {
      if (now - this.lastAsk >= ASK_MS) this.resync();
      return;
    }
    const d = this.digests[0];
    if (d && d.seq > this.seen && now - d.at >= ASK_MS) this.resync();
  }

  // -------------------------------------------------------------- messages

  private receive(m: LiveMessage): void {
    if (this.status.phase === "cant-follow") return;
    switch (m.t) {
      case "incompatible":
        return this.fail("version");
      case "start":
        if (m.start.engine !== ENGINE_VERSION) return this.fail("version");
        // This run again, not asked for: someone else's answer.
        if (m.run === this.run?.id && !this.asking) return;
        // Another run, or this one again as asked: rebuilt from it.
        this.reset(
          { id: m.run, start: m.start, entries: [], complete: false, bytes: 0, count: 0 },
          m.run !== this.run?.id,
        );
        return;
      case "log": {
        const run = this.run;
        if (m.run !== run?.id || run.complete) return;
        for (const e of m.entries) {
          // The host's log as it is now: in order, with gaps where a seek back cut it (and older Inputs went).
          if (e.seq <= this.seen) continue;
          if (!this.keep(e)) return;
          run.entries.push(e);
          this.seen = e.seq;
        }
        if (m.done && m.clock) {
          run.complete = true;
          this.asking = false;
          // The host's clock as the log ends: the catch-up heads for it.
          this.setClock(m.clock);
          this.rebuild();
        }
        return;
      }
      case "op":
        if (m.run !== this.run?.id) return this.unfamiliar();
        // While the run arrives, its ops so far are in its log, and those after come after its last slice.
        if (this.run.complete) this.add(m.entry);
        return;
      case "beacon":
        if (m.run !== this.run?.id) return this.unfamiliar();
        if (!this.run.complete) return;
        this.handoffUntil = -Infinity;
        // They come in order: an op that isn't here by now got lost, and no other may follow.
        if (m.seq > this.seen) {
          this.missing = true;
          return this.resync();
        }
        this.setClock(m);
        // Finishing a run turns Play off without logging a Pause. A rewind before the
        // next beacon can leave a guest showing Play even after it reaches the right tick.
        if (
          !m.on &&
          this.status.phase === "following" &&
          !this.c.busy &&
          this.c.tick === m.tick &&
          this.next === this.run.entries.length &&
          this.c.isPlaying
        )
          this.restorePlayback();
        return;
      case "digest": {
        if (m.run !== this.run?.id) return this.unfamiliar();
        // Bounded, and each once: a digest already waiting (the same tick and op) isn't kept again.
        if (this.digests.some((d) => d.tick === m.tick && d.seq === m.seq)) return;
        if (this.digests.length >= MAX_DIGESTS) this.digests.shift();
        this.digests.push({ tick: m.tick, seq: m.seq, hash: m.hash, at: this.timers.now() });
        this.digests.sort((a, b) => a.tick - b.tick || a.seq - b.seq);
        return;
      }
      case "stop":
        if (m.run === this.run?.id) {
          this.beacon = undefined;
          if (this.status.phase === "following") this.publish({ phase: "host-dropped" });
        }
        return;
      case "handoff": {
        if (m.run !== this.run?.id) {
          // Still without this run (joining, or its start got lost): the next driver has it, and hasn't been asked yet.
          this.host = m.to;
          this.resyncs = 0;
          return;
        }
        // The run goes on with the next driver: from them from now on, holding at the handoff's tick meanwhile.
        const b = this.beacon;
        this.host = m.to;
        // The handoff carries no new play setting. Keep the sequence of the clock we took it from.
        this.setClock({ tick: m.tick, playing: false, speed: b?.speed ?? 1, on: b?.on ?? true }, b?.seq ?? 0);
        // The silence until the next driver's first beacon is expected; meanwhile this run comes to the handoff's
        // tick, at once if it's far behind (a slow page).
        this.handoffUntil = this.timers.now() + HANDOFF_MS;
        if (this.status.phase === "host-dropped") this.publish({ phase: "following" });
        if (this.status.phase === "following" && m.tick - this.c.tick > CATCH_UP_TICKS) this.catchUp();
        return;
      }
      default:
        return;
    }
  }

  /** The host is on a run this browser hasn't been told about (it restarted while the connection was down). */
  private unfamiliar(): void {
    if (!this.asking) this.resync();
  }

  /** Counts an entry against the run's bounds: false (and following ends) past them. */
  private keep(e: WireEntry): boolean {
    const run = this.run;
    if (!run) return false;
    run.bytes += sizeOf(e);
    run.count++;
    if (run.bytes <= MAX_RUN_BYTES && run.count <= MAX_RUN_ENTRIES) return true;
    this.fail("too-large");
    return false;
  }

  /** Starts over on `run`: every per-run state reset, holding still until it's rebuilt. */
  private reset(run: FollowedRun, fresh: boolean): void {
    this.stopCatchUp();
    this.run = run;
    this.next = 0;
    this.appliedSeq = 0;
    this.seen = 0;
    this.digests = [];
    this.beacon = undefined;
    // Asking until its last slice arrives (a new run's comes right after its start).
    this.asking = true;
    this.missing = false;
    this.lastAsk = this.timers.now();
    if (fresh) {
      this.mismatches = 0;
      this.rebuilds = 0;
    }
    this.publish({ phase: "joining" });
  }

  /**
   * One of the host's ops as it's logged. One missing before it (a frame lost while a connection dropped): ask for
   * the run. A seek is handled as it arrives: the branch it abandoned (ops logged past its target) goes, as it went
   * from the host's log, with that branch's digests, so nothing waits behind them.
   */
  private add(e: WireEntry): void {
    const run = this.run;
    if (!run || e.seq <= this.seen) return;
    if (e.seq !== this.seen + 1) {
      this.missing = true;
      return this.resync();
    }
    if (!this.keep(e)) return;
    this.seen = e.seq;
    if (e.op.kind === "seek") {
      const kept: WireEntry[] = [];
      let next = 0;
      const b = this.beacon;
      const target = b && { tick: e.tick, playing: false, on: b.on, speed: b.speed };
      run.entries.forEach((x, i) => {
        // The driver keeps the playback settings even when a seek cuts the commands from the log.
        if (target && b && x.seq > b.seq) {
          if (x.op.kind === "play") target.on = x.op.on;
          if (x.op.kind === "speed") target.speed = x.op.speed;
        }
        if (x.tick > e.tick) return;
        kept.push(x);
        if (i < this.next) next++;
      });
      // The old tick is no longer a target. Hold at the reached tick until the next clock
      // tells us whether time is moving there (Play can still be on at a pausing note).
      if (target) this.setClock(target);
      run.entries = kept;
      this.next = next;
      this.digests = this.digests.filter((d) => d.tick <= e.tick || d.seq >= e.seq);
    }
    run.entries.push(e);
  }

  /** Asks the host for the run (again), at most every ASK_MS; MAX_RESYNCS asks in a row unanswered, it gives up. */
  private resync(): void {
    if (this.timers.now() - this.lastAsk < ASK_MS) return;
    if (++this.resyncs > MAX_RESYNCS) return this.fail();
    this.stopCatchUp();
    this.ask();
    this.publish({ phase: "joining" });
  }

  private ask(): void {
    this.asking = true;
    this.lastAsk = this.timers.now();
    this.channel.send({ t: "hello" });
  }

  private fail(reason?: FollowStatus["reason"]): void {
    this.stopCatchUp();
    this.asking = false;
    this.publish(reason ? { phase: "cant-follow", reason } : { phase: "cant-follow" });
  }

  // -------------------------------------------------------------- lockstep

  /** Delivery is ordered, so the clock includes exactly the operations received up to this point. */
  private setClock({ tick, playing, speed, on }: HostClock, seq = this.seen): void {
    this.beacon = { tick, playing, speed, on, at: this.timers.now(), seq };
  }

  private fresh(): boolean {
    const now = this.timers.now();
    return !!this.beacon && (now - this.beacon.at < HOST_SILENT_MS || now < this.handoffUntil);
  }

  /** The host's tick now, extrapolated from its last beacon, less the playout delay (none once it's paused). */
  private hostTick(): number {
    const b = this.beacon;
    if (!b) return 0;
    if (!b.playing) return b.tick;
    const since = ((this.timers.now() - b.at) * b.speed) / TICK_MS;
    const delay = (PLAYOUT_MS * b.speed) / TICK_MS;
    return Math.max(0, Math.floor(b.tick + since - delay));
  }

  /** Where this frame may take the run: the host's tick less the delay, but never past the next op or digest. */
  private target(): number | undefined {
    let goal = this.hostTick();
    const e = this.run?.entries[this.next];
    if (e && e.op.kind !== "seek") goal = Math.min(goal, e.tick);
    if (this.digests.length) goal = Math.min(goal, this.digests[0].tick);
    return goal;
  }

  /** A seek whose synchronous work is small (judged by the tick the host's seek reached, which is where it goes). */
  private near(e: WireEntry): boolean {
    return this.c.seekCost(tickTime(e.tick)) <= NEAR_SEEK_MS;
  }

  /**
   * Applies the ops due on this tick, in order, comparing a digest at its point among them. False when the run
   * can't go on as it is (it's replaying an Inputs change, rebuilding or catching up).
   */
  private applyDue(): boolean {
    const run = this.run;
    if (!run) return false;
    for (;;) {
      if (this.c.busy) return false;
      if (!this.checkDigest()) return false;
      const e = run.entries[this.next];
      if (!e) return true;
      if (e.op.kind === "seek") {
        if (!this.near(e)) {
          // Far ahead: there in slices (catching up), and applied there. Far back: replayed from the start.
          if (e.tick > this.c.tick) this.catchUp();
          else this.rebuild();
          return false;
        }
      } else {
        if (e.tick > this.c.tick) return true;
        // This browser passed the op's tick before it arrived: the run as it is can't take it.
        if (e.tick < this.c.tick) {
          this.rebuild();
          return false;
        }
      }
      if (!this.applyEntry(e)) return false;
      if (e.op.kind === "seek") {
        // A later stopped clock may already have arrived. A paused guest cannot reach
        // that tick through normal playback if the seek cut the intervening Play.
        const b = this.beacon;
        if (b && !b.playing && this.c.tick < b.tick) {
          this.catchUp();
          return false;
        }
        this.restorePlayback();
      }
    }
  }

  /** One of the host's ops, through the controller's remote-op API (logged as the host's). False: not the same run any more. */
  private applyEntry(e: WireEntry): boolean {
    const { op } = e;
    const joined = () =>
      op.kind !== "extend" ||
      op.nodes.every(({ id }) => {
        const join = this.c.joinOf(id);
        return join && !join.waits && join.atMs === tickTime(e.tick);
      });
    this.next++;
    this.appliedSeq = e.seq;
    try {
      // A replay that stopped at a note of that moment let it join again by itself, as at the host.
      if (op.kind === "extend" && (joined() || !fits(this.c.currentDiagram, op))) return joined() || this.drifted();
      this.c.applyRemote({ tick: e.tick, op: fromWire(op) });
      if (op.kind === "extend") this.c.updateBeside(this.watched.getDiagram());
      if (op.kind === "play") this.lastPlaySeq = e.seq;
      if (op.kind === "speed") this.lastSpeedSeq = e.seq;
      if (REWRITES.has(op.kind)) this.c.flush();
    } catch {
      // Refused here as it can't have been there (a budget, a removed node): the digest will say if it matters.
    }
    // A component that the host's run has and this one hasn't matters at once.
    return joined() || this.drifted();
  }

  /** The digest at this tick, once the ops it covers are applied; a mismatch rebuilds, a second one gives up. */
  private checkDigest(): boolean {
    while (this.digests.length) {
      const d = this.digests[0];
      if (d.tick < this.c.tick) {
        this.digests.shift();
        continue;
      }
      if (d.tick > this.c.tick || this.appliedSeq < d.seq || this.c.busy) return true;
      this.digests.shift();
      if (digestOf(this.c) === d.hash) continue;
      return this.drifted();
    }
    return true;
  }

  /** This isn't the host's run any more: once it's built again, the second time this person watches on their own. */
  private drifted(): false {
    if (++this.mismatches >= 2) this.fail();
    else this.rebuild();
    return false;
  }

  // -------------------------------------------------------------- the run from its start

  /** This browser's run from the host's run's start, then caught up through its log, in slices. */
  private rebuild(restoring = false): void {
    const run = this.run;
    if (!run?.complete) return this.resync();
    this.stopCatchUp();
    // A replacement run can arrive during local slow motion. Keep only the latest
    // complete history and leave the held engine and replay pace alone until release.
    if (this.c.isHeld) {
      this.afterHold = () => this.rebuild(restoring);
      return;
    }
    if (!restoring && ++this.rebuilds > MAX_RESYNCS) return this.fail();
    const c = this.c;
    const s = run.start;
    const doc = this.watched.getDiagram();
    const has = new Set(doc.nodes.map((n) => n.id));
    // The run started with something that the document here doesn't have yet: soon it will, and it asks again.
    if (Object.keys(s.props).some((id) => !has.has(id))) {
      this.asking = true;
      this.lastAsk = this.timers.now();
      return this.publish({ phase: "joining" });
    }
    try {
      c.as("remote", () => {
        // The room's diagram, with its node props as they were when the run started: the log's edits follow.
        c.updateDiagram(withBaseline(doc, s.props));
        c.setTraffic(s.traffic);
        c.selectSimulation(s.simulation);
        if (hasInputs(s.inputs)) c.setInputs(s.inputs);
        c.setSpeed(s.speed);
        // Restart builds with the inputs, as the host's run was built.
        c.restart();
        c.flush();
      });
    } catch {
      return this.fail();
    }
    this.next = 0;
    this.appliedSeq = 0;
    this.lastPlaySeq = this.lastSpeedSeq = 0;
    this.digests = this.digests.filter((d) => d.tick >= c.tick);
    this.catchUp();
  }

  /**
   * Plays the log up to where the host is (less the delay), or to a far seek's target, a few ticks at a time with
   * the deadline checked between them, yielding to the page every CATCH_UP_SLICE_MS (the run published once a
   * slice); then follows, playing or paused as the host is.
   */
  private catchUp(): void {
    this.cancelCatchUp = undefined;
    const run = this.run;
    if (!run || this.disposed) return;
    const c = this.c;
    if (c.isHeld) {
      this.afterHold = () => this.catchUp();
      return;
    }
    const started = this.timers.now();
    this.progress();
    const later = () => {
      c.publish();
      this.progress();
      this.cancelCatchUp = this.timers.soon(() => this.catchUp());
    };
    // Its own replay (an Inputs change on the way) runs first: catch-up goes on when the controller next publishes
    // (the replay's slices do), and nothing is published meanwhile.
    const afterReplay = () => {
      let cancel: (() => void) | undefined;
      const off = c.subscribe(() => {
        off();
        cancel = this.timers.soon(() => this.catchUp());
      });
      this.cancelCatchUp = () => {
        off();
        cancel?.();
      };
    };
    const due = () => this.timers.now() - started >= CATCH_UP_SLICE_MS;
    for (;;) {
      if (c.busy) return afterReplay();
      if (!this.checkDigest()) return;
      const e = run.entries[this.next];
      if (e?.op.kind === "seek") {
        if (this.near(e)) {
          if (!this.applyEntry(e)) return;
          if (due()) return later();
          continue;
        }
        if (e.tick < c.tick) return this.rebuild();
      } else if (e && e.tick <= c.tick) {
        if (e.tick < c.tick) return this.rebuild();
        if (!this.applyEntry(e)) return;
        if (due()) return later();
        continue;
      }
      // To the host's tick, or (a seek far ahead next) to the seek's own, never past an op or a digest.
      const seeking = e?.op.kind === "seek";
      const host = seeking ? e.tick : this.hostTick();
      const goal = Math.min(host, e ? e.tick : Infinity, this.digests[0]?.tick ?? Infinity);
      if (c.tick >= goal) break;
      const before = c.tick;
      // On the way to a seek's target, pausing notes pass (as the host's seek passed them); playing on, they hold.
      c.advanceTo(Math.min(goal, c.tick + CATCH_UP_TICKS), seeking);
      // Held still (a pausing note the host's resume op passes, the run's end): it follows from here.
      if (c.tick <= before) break;
      if (due()) return later();
    }
    c.publish();
    this.resyncs = 0;
    this.restorePlayback();
    this.publish({ phase: this.fresh() ? "following" : "host-dropped" });
  }

  /** Restore the host’s playback settings once level with a stopped clock or following a moving one. */
  private restorePlayback(): void {
    const b = this.beacon;
    const c = this.c;
    if (!b || c.isHeld || (!b.playing && c.tick < b.tick)) return;
    const want = b.playing || b.on;
    const state = c.getState();
    try {
      if (this.lastSpeedSeq <= b.seq && state.speed !== b.speed) c.as("remote", () => c.setSpeed(b.speed));
      if (this.lastPlaySeq <= b.seq && state.playing !== want && !(want && state.run?.done))
        c.as("remote", () => c.setPlaying(want));
    } catch {
      // A refused rebuild says so in the live view.
    }
  }

  private progress(): void {
    this.publish({
      phase: "catching-up",
      progress: { at: tickTime(this.c.tick), of: tickTime(this.hostTick()) },
    });
  }

  private stopCatchUp(): void {
    this.afterHold = undefined;
    this.cancelCatchUp?.();
    this.cancelCatchUp = undefined;
  }

  private publish(status: FollowStatus): void {
    const was = this.status;
    this.status = status;
    if (
      this.announced &&
      status.phase === was.phase &&
      status.progress?.at === was.progress?.at &&
      status.progress?.of === was.progress?.of &&
      status.reason === was.reason
    )
      return;
    this.announced = true;
    this.onStatus(status);
  }
}

function hasInputs(i: LiveInputs): boolean {
  return (
    Object.keys(i.rates).length > 0 ||
    Object.keys(i.props).length > 0 ||
    i.traffic !== undefined ||
    i.capacity !== undefined ||
    i.scale !== undefined
  );
}

/** A follower's view of the host's camera: the host's view centre and zoom, as this pane's viewport. */
export function followViewport(
  view: { x: number; y: number; zoom: number },
  pane: { width: number; height: number },
): { x: number; y: number; zoom: number } {
  return { x: pane.width / 2 - view.x * view.zoom, y: pane.height / 2 - view.y * view.zoom, zoom: view.zoom };
}

/** The view a host shares: its pane's centre in flow coordinates, and its zoom. */
export function viewOf(transform: readonly [number, number, number], pane: { width: number; height: number }) {
  const [x, y, zoom] = transform;
  return { x: (pane.width / 2 - x) / zoom, y: (pane.height / 2 - y) / zoom, zoom };
}
