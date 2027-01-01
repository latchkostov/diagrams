import fc from "fast-check";
import { assert, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile, Simulation } from "../../model/types";
import type { NodeSimProps } from "../../sim/types";
import kafka from "../../examples/kafka-order-pipeline.json";
import { LiveController } from "../../live/controller";
import { effectiveSimulation, emptyInputs } from "../../live/capacityModel";
import { capacitySaveCandidate } from "../../live/inputEdits";
import { LiveSync } from "../../live/session/liveSync";
import { autoscalingFixture } from "../../lab/autoscalingFixture";
import { hpaLesson } from "../../model/autoscalingLessons";
import { installScalingRuntime, requireScalingRuntime } from "../../sim/scalingBridge";
import { snapshotDigest } from "../../sim/digest";
import type { WatchedSession } from "../../live/watchBridge";
import type { LogEntry } from "../../live/controlLog";
import { textToBytes } from "../../interop/codec";
import { COLLAB_LIMITS } from "../limits";
import { encodeMessage, LiveDecoder, parseMessage } from "./liveWire";
import {
  ASK_MS,
  BEACON_MS,
  CATCH_UP_SLICE_MS,
  HOST_SILENT_MS,
  LIVE_PROTOCOL,
  MAX_DIGESTS,
  LiveDriver,
  LiveFollower,
  followViewport,
  runOrigin,
  viewOf,
  type FollowStatus,
  type LiveChannel,
  type LiveMessage,
  type LiveTimers,
  type RunSnapshot,
} from "./liveShare";

/** The scaling policies' download: its attempts, and what offers to retry a failed one. */
const page = vi.hoisted(() => ({
  attempts: [] as { resolve(): void; reject(error: Error): void }[],
  failures: new Set<() => void>(),
}));
vi.mock("../../live/runtimeLoad", () => ({
  loadRuntimes: () => new Promise<void>((resolve, reject) => page.attempts.push({ resolve, reject })),
}));
vi.mock("../../lib/lazyLoad", async (original) => ({
  ...(await original<typeof import("../../lib/lazyLoad")>()),
  loadFailed: (retry: () => void) => void page.failures.add(retry),
  loadRecovered: (retry: () => void) => void page.failures.delete(retry),
}));

// Watch together (shared Live P2) between two real live controllers, over an in-memory room channel, frame by
// frame on fake timers: the follower lands on the host's state at every tick the host digested, live tweaks and
// rate changes included, and a late joiner catches up to the same.

const diagram = kafka as unknown as DiagramFile;
const steady: Simulation = {
  id: "steady",
  title: "Steady checkouts",
  seed: 5,
  durationMs: 120_000,
  traffic: [
    {
      id: "checkouts",
      node: "shopper",
      messageType: "OrderRequest",
      shape: { kind: "constant", ratePerSec: 300, durationMs: 120_000 },
    },
  ],
};

/**
 * A room's live channel between named senders: every message reaches everyone else (or one) through the real wire
 * format (./liveWire.ts: parts, checks), each frame within the session's frame limit.
 */
class Room {
  private members = new Map<
    string,
    { listener: (sender: string, from: string, m: LiveMessage) => void; decoder: LiveDecoder }
  >();
  delivered: { from: string; m: LiveMessage; bytes: number }[] = [];
  /** While false, the host's frames are lost (their connection dropped). */
  hostOnline = true;
  /** Whoever gets nothing just now. */
  deaf?: string;
  /** The room's diagram as every editor has it (the document syncs ahead of the run's ops). */
  doc: DiagramFile = diagram;
  channel(sender: string): LiveChannel {
    let id = 0;
    return {
      send: (message, to) => {
        const parts = encodeMessage(message, ++id);
        if (!parts) return "too-large";
        // The session refuses a frame past its limit (its envelope takes 49 bytes).
        if (parts.some((p) => p.length + 49 > COLLAB_LIMITS.maxLiveFrameBytes)) return "too-large";
        if (sender === "host" && !this.hostOnline) return "sent";
        this.delivered.push({ from: sender, m: message, bytes: JSON.stringify(message).length });
        for (const part of parts) this.raw(sender, part, to);
        return "sent";
      },
      onMessage: (listener) => {
        this.members.set(sender, { listener, decoder: new LiveDecoder(() => Date.now()) });
        return () => this.members.delete(sender);
      },
    };
  }
  /** A frame as it arrives, whatever it holds. */
  raw(sender: string, payload: Uint8Array, to?: string) {
    for (const [other, member] of this.members)
      if (other !== sender && other !== this.deaf && (!to || to === other)) {
        const message = member.decoder.push(sender, payload);
        if (message) member.listener(sender, sender, message);
      }
  }
}

const timers: LiveTimers = {
  now: () => Date.now(),
  every(ms, fn) {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  },
  soon(fn) {
    const id = setTimeout(fn, 0);
    return () => clearTimeout(id);
  },
};

const session = (controller: LiveController, getDiagram: () => DiagramFile = () => diagram): WatchedSession => ({
  controller,
  getDiagram,
  store: {
    getState: () => ({ transform: [0, 0, 1], width: 1000, height: 600 }),
    subscribe: () => () => {},
  },
  camera: { dispatch: () => {}, state: { owner: "fit" }, subscribe: () => () => {} },
  documentId: "doc",
  isPrivate: () => false,
});

const digestOf = (c: LiveController) => {
  const { snapshot, draws } = c.digestInputs();
  return snapshotDigest(snapshot, draws);
};

interface Watcher {
  controller: LiveController;
  follower: LiveFollower;
  status: FollowStatus[];
  local: number;
}

function watcher(
  room: Room,
  name: string,
  clock: LiveTimers = timers,
  from: DiagramFile = diagram,
  driver = "host",
): Watcher {
  const controller = new LiveController(from);
  const w: Watcher = { controller, status: [], local: 0, follower: undefined as unknown as LiveFollower };
  w.follower = new LiveFollower(
    room.channel(name),
    session(controller, () => room.doc),
    driver,
    (s) => w.status.push(s),
    () => w.local++,
    clock,
  );
  return w;
}

/** One 16 ms frame for everyone: the host as the frame clock says, each follower at its follower's pace. */
function frame(host: LiveController, watchers: Watcher[]) {
  vi.advanceTimersByTime(16);
  host.advance(16);
  for (const w of watchers) w.controller.advance(w.follower.pace(16));
}

function framesUntil(host: LiveController, watchers: Watcher[], done: () => boolean, max = 20_000) {
  for (let i = 0; i < max && !done(); i++) frame(host, watchers);
  expect(done()).toBe(true);
}

const tickOf = (c: LiveController) => c.tick;

/** A JSON object nested `n` deep. */
const deep = (n: number): unknown => (n ? { a: deep(n - 1) } : 1);

/** The host pauses; the follower comes to the same tick, in the same state; the host plays on. */
function sameAfterPause(host: LiveController, w: Watcher) {
  host.setPlaying(false);
  framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(w.controller) === tickOf(host));
  expect(digestOf(w.controller)).toBe(digestOf(host));
  host.setPlaying(true);
}

const short: Simulation = {
  ...steady,
  id: "short",
  title: "A short burst",
  durationMs: 3_000,
  traffic: [{ ...steady.traffic[0], shape: { kind: "constant", ratePerSec: 200, durationMs: 3_000 } }],
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("Watch together", () => {
  it("a follower lands on the host's state on the same tick, through live tweaks and a rate change", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const shows: unknown[] = [];
    const driver = new LiveDriver(room.channel("host"), session(host), (s) => shows.push(s), undefined, timers);
    expect(driver.runId).toBeDefined();
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following");
    // The host plays on and tweaks: replicas at 12 s, an entry rate at 18 s (a rebuild), an outage at 24 s.
    framesUntil(host, [w], () => tickOf(host) >= 1200);
    host.setNodeProps("inventory", { replicas: 3 });
    framesUntil(host, [w], () => tickOf(host) >= 1800);
    host.setInputs({ ...emptyInputs(), rates: { shopper: 450 } });
    framesUntil(host, [w], () => tickOf(host) >= 2400);
    host.setNodeStatus("payments", "down");
    framesUntil(host, [w], () => tickOf(host) >= 3000);
    // Every digest the host sent was checked on the follower's run at its tick, and matched.
    const digests = room.delivered.filter((d) => d.m.t === "digest");
    expect(digests.length).toBeGreaterThanOrEqual(5);
    // None while the host replayed (the rate change): each digest's last op is on or before its tick.
    const opTicks = new Map(host.controlLog().map((e) => [e.seq, e.tick]));
    for (const d of room.delivered) if (d.m.t === "op") opTicks.set(d.m.entry.seq, d.m.entry.tick);
    for (const { m } of digests) if (m.t === "digest") expect(opTicks.get(m.seq) ?? 0).toBeLessThanOrEqual(m.tick);
    expect(w.status.some((s) => s.phase === "cant-follow")).toBe(false);
    expect(w.status.filter((s) => s.phase === "catching-up")).toHaveLength(1);
    // The host pauses: the follower comes to the same tick, in the same state.
    host.setPlaying(false);
    framesUntil(host, [w], () => tickOf(w.controller) === tickOf(host));
    expect(digestOf(w.controller)).toBe(digestOf(host));
    expect(w.controller.effectiveProps("inventory").replicas).toBe(3);
    expect(w.controller.snapshot().nodes.payments.status).toBe("down");
    expect(w.local).toBe(0);
    expect(shows.at(-1)).toMatchObject({ title: "Steady checkouts", playing: false });
    driver.dispose();
  });

  it("follows about half a second behind, and never past the host", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 1000);
    for (let i = 0; i < 300; i++) {
      frame(host, [w]);
      expect(tickOf(w.controller)).toBeLessThanOrEqual(tickOf(host));
    }
    expect(tickOf(host) - tickOf(w.controller)).toBeGreaterThan(20);
    expect(tickOf(host) - tickOf(w.controller)).toBeLessThan(120);
    driver.dispose();
  });

  it("a late joiner catches up from the run's start and lands on the same state", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    for (let i = 0; i < 800; i++) frame(host, []);
    host.setNodeProps("inventory", { replicas: 3 });
    host.inject("gateway", 200);
    for (let i = 0; i < 800; i++) frame(host, []);
    const late = watcher(room, "late");
    framesUntil(host, [late], () => late.follower.phase === "following");
    expect(late.status.some((s) => s.phase === "catching-up")).toBe(true);
    host.setPlaying(false);
    framesUntil(host, [late], () => tickOf(late.controller) === tickOf(host));
    expect(digestOf(late.controller)).toBe(digestOf(host));
    driver.dispose();
  });

  it("when the host's connection drops, followers hold still; they go on when it's back", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 500);
    room.hostOnline = false;
    const until = Date.now() + HOST_SILENT_MS + 500;
    framesUntil(host, [w], () => Date.now() >= until);
    expect(w.follower.phase).toBe("host-dropped");
    const held = tickOf(w.controller);
    for (let i = 0; i < 100; i++) frame(host, [w]);
    expect(tickOf(w.controller)).toBe(held);
    // No new leader: the host is still the host.
    room.hostOnline = true;
    framesUntil(host, [w], () => w.follower.phase !== "host-dropped");
    driver.dispose();
  });

  it("an action of the follower's own ends following (they watch on their own from there)", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following");
    expect(w.local).toBe(0);
    w.controller.setNodeProps("inventory", { replicas: 9 });
    expect(w.local).toBe(1);
    driver.dispose();
  });

  it("keeps following across host restart, simulation selection and replay-after-finish", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 600);
    const runs = [driver.runId];
    const onNewRun = () => {
      const run = driver.runId;
      expect(runs).not.toContain(run);
      runs.push(run);
      framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 300);
      sameAfterPause(host, w);
    };
    // Restart: a new run from the same start.
    framesUntil(host, [w], () => tickOf(host) >= 900);
    host.restart();
    onNewRun();
    // Another simulation: a new run, its own start.
    host.selectSimulation(short);
    host.setPlaying(true);
    onNewRun();
    // The run finishes; Play plays it again from the start (a new run, logged as play).
    framesUntil(host, [w], () => !!host.getState().run?.done);
    framesUntil(host, [w], () => !!w.controller.getState().run?.done);
    expect(digestOf(w.controller)).toBe(digestOf(host));
    host.setPlaying(true);
    onNewRun();
    expect(w.status.some((s) => s.phase === "cant-follow")).toBe(false);
    expect(w.local).toBe(0);
    driver.dispose();
  });

  it("recovers commands missed during host disconnect", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 600);
    // Lost: two ops the host makes while its frames don't arrive.
    room.hostOnline = false;
    host.setNodeProps("inventory", { replicas: 3 });
    for (let i = 0; i < 20; i++) frame(host, [w]);
    host.setNodeStatus("payments", "down");
    for (let i = 0; i < 20; i++) frame(host, [w]);
    room.hostOnline = true;
    // No op after them: the next digest names ops the follower hasn't got, and it asks for the run.
    const asked = room.delivered.filter((d) => d.m.t === "hello").length;
    framesUntil(host, [w], () => room.delivered.filter((d) => d.m.t === "hello").length > asked);
    framesUntil(host, [w], () => w.follower.phase === "following");
    sameAfterPause(host, w);
    expect(w.controller.effectiveProps("inventory").replicas).toBe(3);
    expect(w.controller.snapshot().nodes.payments.status).toBe("down");
    expect(w.status.some((s) => s.phase === "cant-follow")).toBe(false);
    driver.dispose();
  });

  it("a missing op found by the next one: the follower asks for the run and lands on the host's state", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 600);
    room.hostOnline = false;
    host.setNodeProps("inventory", { replicas: 4 });
    room.hostOnline = true;
    host.setNodeProps("gateway", { replicas: 2 });
    framesUntil(host, [w], () => w.status.at(-1)?.phase === "joining");
    framesUntil(host, [w], () => w.follower.phase === "following");
    sameAfterPause(host, w);
    expect(w.controller.effectiveProps("inventory").replicas).toBe(4);
    driver.dispose();
  });

  it("a seek back behind ops the follower hasn't applied yet drops that branch, near or far", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 1500);
    // An op the follower (half a second behind) hasn't reached, then a seek back past it: a far one.
    host.setNodeProps("inventory", { replicas: 5 });
    host.seek(5_000);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 800);
    sameAfterPause(host, w);
    expect(w.controller.effectiveProps("inventory").replicas).not.toBe(5);
    // And a near one (a checkpoint away).
    framesUntil(host, [w], () => tickOf(host) >= 1200);
    host.setNodeProps("inventory", { replicas: 6 });
    host.seek(tickOf(host) * 10 - 2_000);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 1200);
    sameAfterPause(host, w);
    expect(w.controller.effectiveProps("inventory").replicas).not.toBe(6);
    expect(w.status.some((s) => s.phase === "cant-follow")).toBe(false);
    driver.dispose();
  });

  it("a run larger than a frame (an 80-note simulation, a long log) reaches a late joiner in parts", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    const narrated: Simulation = {
      ...steady,
      id: "narrated",
      title: "Narrated",
      timeline: Array.from({ length: 80 }, (_, i) => ({
        atMs: 1_000 + i * 1_000,
        action: { do: "note" as const, text: `Note ${i}: ${"what happens here, and why it matters. ".repeat(6)}` },
      })),
    };
    host.selectSimulation(narrated);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    for (let i = 0; i < 300; i++) {
      frame(host, []);
      host.setNodeProps("inventory", { replicas: 1 + (i % 4) });
    }
    const late = watcher(room, "late");
    // Catch-up advances a few ticks at a time, checking its deadline between them.
    const seek = late.controller.seek.bind(late.controller);
    let widest = 0;
    late.controller.seek = (ms: number) => {
      widest = Math.max(widest, ms / 10 - late.controller.tick);
      seek(ms);
    };
    framesUntil(host, [late], () => late.follower.phase === "following");
    expect(room.delivered.some((d) => d.m.t === "start" && d.bytes > COLLAB_LIMITS.maxLiveFrameBytes)).toBe(true);
    expect(room.delivered.filter((d) => d.m.t === "log").length).toBeGreaterThan(2);
    expect(widest).toBeLessThanOrEqual(10);
    sameAfterPause(host, late);
    driver.dispose();
  });

  it("free play's Inputs change starts it over: shared as a new run", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setTraffic(true);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 400);
    const before = driver.runId;
    host.setInputs({ ...emptyInputs(), rates: { shopper: 120 } });
    framesUntil(host, [w], () => driver.runId !== before);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 300);
    sameAfterPause(host, w);
    expect(w.status.some((s) => s.phase === "cant-follow")).toBe(false);
    driver.dispose();
  });

  it("while the host replays (an Inputs change), it sends no beacon or digest from behind its logged ops", () => {
    const room = new Room();
    const listeners: ((e: LogEntry) => void)[] = [];
    let tick = 0;
    const log: LogEntry[] = [];
    const fake = {
      get tick() {
        return tick;
      },
      runId: 1,
      controlLog: () => log,
      onOp: (l: (e: LogEntry) => void) => (listeners.push(l), () => {}),
      getState: () => ({ playing: true, speed: 1, run: null, simulation: null, traffic: false, inputs: emptyInputs() }),
      currentDiagram: diagram,
      settings: { simulation: null, traffic: false, inputs: emptyInputs(), speed: 1, playing: true },
      isPlaying: true,
      runNow: null,
      busy: false,
      digestInputs: () => new LiveController(diagram).digestInputs(),
    } as unknown as LiveController;
    const driver = new LiveDriver(room.channel("host"), session(fake), () => {}, undefined, timers);
    const said = () => room.delivered.filter((d) => d.m.t === "beacon" || d.m.t === "digest").map((d) => d.m);
    tick = 900;
    vi.advanceTimersByTime(600);
    expect(said()).toContainEqual(expect.objectContaining({ t: "beacon", tick: 900 }));
    // An Inputs change at 1,000: the engine replays from the start toward it.
    const entry: LogEntry = { run: 1, seq: 1, tick: 1000, op: { kind: "inputs", inputs: emptyInputs() } };
    log.push(entry);
    for (const l of listeners) l(entry);
    tick = 400;
    const before = said().length;
    vi.advanceTimersByTime(2_000);
    expect(said().length).toBe(before);
    // Back where the ops are: beacons again (and a digest, when one's due).
    tick = 1500;
    vi.advanceTimersByTime(600);
    expect(said().slice(before)).toEqual([
      expect.objectContaining({ t: "beacon", tick: 1500 }),
      expect.objectContaining({ t: "digest", tick: 1500, seq: 1 }),
    ]);
    driver.dispose();
  });

  it("drops malformed messages without touching the follower's state", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 600);
    const run = driver.runId;
    const seq = host.controlLog().at(-1)?.seq ?? 0;
    const statuses = w.status.length;
    const bad: unknown[] = [
      { t: "op", run, entry: { seq: seq + 1, tick: host.tick, op: { kind: "step", simMs: 1e20 } } },
      { t: "op", run, entry: { seq: seq + 1, tick: host.tick, op: null } },
      { t: "op", run, entry: { seq: seq + 1, tick: host.tick, op: { kind: "inject", node: "gateway", count: 1e12 } } },
      { t: "op", run, entry: { seq: 1.5, tick: host.tick, op: { kind: "play", on: true } } },
      { t: "beacon", run, tick: 1e20, playing: true, speed: 1 },
      { t: "beacon", run, tick: 10, playing: true, speed: Infinity },
      { t: "log", run, entries: "all of them", done: true },
      { t: "log", run, entries: [], done: true },
      { t: "start", v: LIVE_PROTOCOL, run, start: null },
      { t: "digest", run, tick: 1, seq: 1, hash: -1 },
      { t: "op", run: "../../x", entry: { seq: seq + 1, tick: 0, op: { kind: "play", on: true } } },
      { t: "op", run, entry: { seq: seq + 1, tick: host.tick, op: { kind: "props", node: "x", patch: deep(40) } } },
      { t: "nope" },
      null,
      [],
    ];
    for (const message of bad) {
      expect(parseMessage(message)).toBeUndefined();
      room.raw("host", textToBytes(JSON.stringify(message)));
    }
    room.raw("host", textToBytes("{not json"));
    room.raw("host", new Uint8Array([0, 1, 2]));
    expect(w.status.length).toBe(statuses);
    expect(w.follower.phase).toBe("following");
    for (let i = 0; i < 60; i++) frame(host, [w]);
    expect(w.status.slice(statuses).some((s) => s.phase !== "following")).toBe(false);
    sameAfterPause(host, w);
    driver.dispose();
  });

  it("a follower that can't get the run stops waiting: it watches on its own", () => {
    const room = new Room();
    const w = watcher(room, "guest");
    vi.advanceTimersByTime(ASK_MS * 8);
    expect(w.status.at(-1)?.phase).toBe("cant-follow");
    expect(w.local).toBe(0);
  });

  it("asks together get one answer, and a follower on the run ignores what it didn't ask for", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 600);
    const statuses = w.status.length;
    const starts = room.delivered.filter((d) => d.m.t === "start").length;
    const a = watcher(room, "a");
    const b = watcher(room, "b");
    frame(host, [w, a, b]);
    expect(room.delivered.filter((d) => d.m.t === "start").length).toBe(starts + 1);
    framesUntil(host, [w, a, b], () => a.follower.phase === "following" && b.follower.phase === "following");
    expect(w.status.length).toBe(statuses);
    driver.dispose();
  });

  it("a host on another engine version can't be followed: the follower is told why", () => {
    const room = new Room();
    const w = watcher(room, "guest");
    room.channel("host").send({
      t: "start",
      v: LIVE_PROTOCOL,
      run: "x.1",
      start: {
        engine: "other",
        simulation: null,
        traffic: false,
        inputs: emptyInputs(),
        speed: 1,
        title: "",
        props: {},
      },
    });
    expect(w.status.at(-1)).toMatchObject({ phase: "cant-follow", reason: "version" });
  });
});

/** The diagram with one node's props changed. */
const withNodeProps = (d: DiagramFile, id: string, props: Record<string, unknown>): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});

/** A host playing `sim` (null: free play with traffic) and a guest following it. */
function hostAndGuest(sim: Simulation | null = steady, from = 500) {
  const room = new Room();
  const host = new LiveController(diagram);
  if (sim) host.selectSimulation(sim);
  else host.setTraffic(true);
  const driver = new LiveDriver(
    room.channel("host"),
    session(host, () => room.doc),
    () => {},
    undefined,
    timers,
  );
  host.setPlaying(true);
  const w = watcher(room, "guest");
  framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= from);
  return { room, host, driver, w };
}

const seenOf = (f: LiveFollower) => (f as unknown as { seen: number }).seen;
const rawFromHost = (room: Room, message: unknown) => room.raw("host", textToBytes(JSON.stringify(message)));

describe("Watch together: the host's ops through the controller", () => {
  it("an Inputs save (commit), then a newer Inputs edit: the follower keeps the saved baseline", () => {
    const { host, driver, w } = hostAndGuest();
    host.setInputs({ ...emptyInputs(), traffic: 2 });
    framesUntil(host, [w], () => tickOf(host) >= 700);
    const saved = effectiveSimulation(steady, host.getState().inputs);
    host.commitInputs(saved);
    framesUntil(host, [w], () => tickOf(host) >= 900);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 1300);
    sameAfterPause(host, w);
    expect(w.controller.getState().simulation).toEqual(saved);
    expect(w.controller.getState().inputs).toEqual(host.getState().inputs);
    expect(w.status.some((s) => s.phase === "cant-follow")).toBe(false);
    expect(w.local).toBe(0);
    driver.dispose();
  });

  it("free play: 3 replicas in Inputs saved to the diagram, then edited to 5: the follower runs 5", () => {
    const { room, host, driver, w } = hostAndGuest(null);
    host.setInputs({ ...emptyInputs(), props: { inventory: { replicas: 3 } } });
    framesUntil(host, [w], () => tickOf(host) >= 700);
    const candidate = capacitySaveCandidate(room.doc, null, host.getState().inputs);
    room.doc = candidate.diagram;
    host.commitInputs(null, candidate.diagram);
    framesUntil(host, [w], () => tickOf(host) >= 900);
    room.doc = withNodeProps(room.doc, "inventory", { replicas: 5 });
    host.updateDiagram(room.doc);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 1200);
    sameAfterPause(host, w);
    expect(host.effectiveProps("inventory").replicas).toBe(5);
    expect(w.controller.effectiveProps("inventory").replicas).toBe(5);
    expect(w.controller.getState().inputs).toEqual(emptyInputs());
    driver.dispose();
  });

  it("two diagram edits within the playout delay both happen, each on its tick", () => {
    const { room, host, driver, w } = hostAndGuest();
    const rebuilds = w.status.filter((s) => s.phase === "catching-up").length;
    room.doc = withNodeProps(room.doc, "payments", { failureRate: 1 });
    host.updateDiagram(room.doc);
    // A quarter of a second later (the follower is half a second behind), the edit is undone.
    for (let i = 0; i < 15; i++) frame(host, [w]);
    room.doc = withNodeProps(room.doc, "payments", { failureRate: 0 });
    host.updateDiagram(room.doc);
    framesUntil(host, [w], () => tickOf(host) >= 1500);
    sameAfterPause(host, w);
    // The failure interval happened on the follower too: no drift, so no rebuild.
    expect(w.status.filter((s) => s.phase === "catching-up")).toHaveLength(rebuilds);
    expect(w.status.some((s) => s.phase === "cant-follow")).toBe(false);
    driver.dispose();
  });

  it("what a component costs is the document's: a guest who catches up doesn't get it as it was at the start", () => {
    const { room, host, driver } = hostAndGuest();
    const costs = (memoryMB: number) => withNodeProps(room.doc, "payments", { costInputs: { memoryMB } });
    room.doc = costs(256);
    host.updateDiagram(room.doc);
    host.restart();
    room.doc = costs(512);
    host.updateDiagram(room.doc);
    const late = watcher(room, "late");
    framesUntil(host, [late], () => late.follower.phase === "following");
    const seen = late.controller.currentDiagram.nodes.find((n) => n.id === "payments")!.props;
    expect(seen?.costInputs).toEqual({ memoryMB: 512 });
    driver.dispose();
  });

  it("the host editing, then removing, the saved simulation while followed: the follower stays on", () => {
    const { host, driver, w } = hostAndGuest();
    const hostSync = new LiveSync(host);
    const guestSync = new LiveSync(w.controller);
    guestSync.setFollowing(true);
    hostSync.simulations([steady], () => undefined);
    guestSync.simulations([steady], () => undefined);
    // Edited (a faster entry rate): the document reaches both, the run's change comes as the host's op.
    const edited: Simulation = {
      ...steady,
      traffic: [{ ...steady.traffic[0], shape: { kind: "constant", ratePerSec: 450, durationMs: 120_000 } }],
    };
    guestSync.simulations([edited], () => undefined);
    hostSync.simulations([edited], () => undefined);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 900);
    sameAfterPause(host, w);
    expect(w.controller.getState().simulation).toEqual(edited);
    // Removed: the host goes to free play (a new run), and the follower with it.
    const before = driver.runId;
    guestSync.simulations([], () => undefined);
    hostSync.simulations([], () => undefined);
    expect(driver.runId).not.toBe(before);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 300);
    sameAfterPause(host, w);
    expect(w.controller.getState().simulation).toBeNull();
    expect(w.local).toBe(0);
    // Following ends: what waited is reconciled, and nothing's left to change.
    const ops = w.controller.controlLog().length;
    guestSync.setFollowing(false);
    expect(w.controller.controlLog()).toHaveLength(ops);
    driver.dispose();
  });

  it("an unsaved host draft: the guest's saved list doesn't have it, and following goes on", () => {
    const draft: Simulation = { ...steady, id: "draft", title: "A draft" };
    const { host, driver, w } = hostAndGuest(draft);
    const guestSync = new LiveSync(w.controller);
    guestSync.setFollowing(true);
    guestSync.simulations([steady], () => undefined);
    guestSync.simulations([steady, { ...steady, id: "other" }], () => undefined);
    framesUntil(host, [w], () => tickOf(host) >= 900);
    sameAfterPause(host, w);
    expect(w.local).toBe(0);
    expect(w.controller.getState().simulation?.id).toBe("draft");
    // Watching on their own from here: the draft they were shown stays theirs.
    guestSync.setFollowing(false);
    expect(w.controller.getState().simulation?.id).toBe("draft");
    driver.dispose();
  });

  it("a restart while the host's connection is down: its next beacon names a run the follower asks for", () => {
    const { room, host, driver, w } = hostAndGuest();
    const before = driver.runId;
    room.hostOnline = false;
    host.restart();
    for (let i = 0; i < 30; i++) frame(host, [w]);
    room.hostOnline = true;
    const asked = room.delivered.filter((d) => d.m.t === "hello").length;
    framesUntil(host, [w], () => room.delivered.filter((d) => d.m.t === "hello").length > asked);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 300);
    expect(driver.runId).not.toBe(before);
    sameAfterPause(host, w);
    driver.dispose();
  });

  it.each([
    { command: "Play", expected: true },
    { command: "Pause", expected: false },
    { command: "Speed", expected: false },
  ])("respects the latest play setting when $command arrives between selection slices", ({ command, expected }) => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.setPlaying(true);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    let cost = 0;
    const w = watcher(room, "guest", { ...timers, now: () => Date.now() + cost });
    framesUntil(host, [w], () => w.follower.phase === "following");
    const apply = w.controller.applyRemote.bind(w.controller);
    w.controller.applyRemote = (entry) => {
      apply(entry);
      if (entry.op.kind === "select") cost += CATCH_UP_SLICE_MS;
    };

    // A new selection replaces the old run before the guest can apply its pending pause.
    if (command !== "Pause") host.setPlaying(false);
    host.selectSimulation(null);
    expect(w.follower.phase).toBe("catching-up");
    host.setTraffic(true);
    if (command === "Speed") host.setSpeed(2);
    else host.setPlaying(expected);
    vi.advanceTimersByTime(1);
    expect(w.follower.phase).toBe("following");
    expect(w.controller.getState().playing).toBe(expected);
    expect(w.controller.settings.speed).toBe(host.settings.speed);

    if (!expected) host.setPlaying(true);
    framesUntil(host, [w], () => tickOf(host) >= 107);
    sameAfterPause(host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("restores the host's paused state after catching up (a simulation selected while paused)", () => {
    const { host, driver, w } = hostAndGuest();
    host.setPlaying(false);
    host.selectSimulation(short);
    framesUntil(host, [w], () => w.follower.phase === "following" && seenOf(w.follower) >= 1);
    for (let i = 0; i < 30; i++) frame(host, [w]);
    expect(host.getState().playing).toBe(false);
    expect(w.controller.getState().playing).toBe(false);
    host.setPlaying(true);
    framesUntil(host, [w], () => tickOf(host) >= 150);
    sameAfterPause(host, w);
    driver.dispose();
  });
});

describe("Watch together: the scaling policies come late", () => {
  const policies = requireScalingRuntime();
  const on = { autoscaling: hpaLesson() };
  const off = { autoscaling: { mode: "off" } };
  const plain = withNodeProps(autoscalingFixture(), "worker", off);
  const sim = (id: string, extra: Partial<Simulation> = {}): Simulation => ({
    id,
    title: id,
    seed: 7,
    durationMs: 60_000,
    traffic: [],
    ...extra,
  });
  const setup = (id: string) => sim(id, { setup: { props: { worker: on } } });
  const later = (id: string) =>
    sim(id, { timeline: [{ atMs: 900, action: { do: "props", node: "worker", props: on } }] });

  /** Whether the late follower's browser has the policies (host and followers share one copy here: it's put away for
   *  everything the late one does until then). */
  let arrived = true;
  function late<T>(run: () => T): T {
    if (arrived) return run();
    installScalingRuntime(undefined);
    try {
      return run();
    } finally {
      installScalingRuntime(policies);
    }
  }
  const settled = async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };
  async function arrive() {
    if (arrived) return;
    if (!page.attempts.length) for (const retry of [...page.failures]) late(retry);
    arrived = true;
    for (const a of page.attempts.splice(0)) a.resolve();
    await settled();
  }
  async function fail() {
    for (const a of page.attempts.splice(0)) a.reject(new Error("offline"));
    await settled();
  }
  beforeEach(() => {
    arrived = false;
    page.attempts.length = 0;
    page.failures.clear();
  });
  afterEach(() => installScalingRuntime(policies));

  /** A host on a diagram that doesn't scale yet, playing with traffic. */
  function scalingHost(name = "host") {
    const room = new Room();
    room.doc = plain;
    const host = new LiveController(plain, { replayDelayMs: 0 });
    host.setTraffic(true);
    const driver = new LiveDriver(
      room.channel(name),
      session(host, () => room.doc),
      () => {},
      undefined,
      timers,
    );
    host.setPlaying(true);
    return { room, host, driver };
  }
  /** A guest whose every step runs in a browser without the policies, until they arrive. */
  function lateGuest(
    room: Room,
    name = "late",
    adopt?: RunSnapshot,
    driver = "host",
    controller = late(() => new LiveController(plain)),
  ): Watcher {
    const w: Watcher = { controller, status: [], local: 0, follower: undefined as unknown as LiveFollower };
    const channel = room.channel(name);
    w.follower = late(
      () =>
        new LiveFollower(
          {
            send: channel.send,
            onMessage: (listener) => channel.onMessage((...args) => late(() => listener(...args))),
          },
          session(controller, () => room.doc),
          driver,
          (s) => w.status.push(s),
          () => w.local++,
          {
            now: timers.now,
            every: (ms, fn) => timers.every(ms, () => late(fn)),
            soon: (fn) => timers.soon(() => late(fn)),
          },
          adopt,
        ),
    );
    return w;
  }
  function step(host: LiveController, watchers: Watcher[], guest?: Watcher) {
    frame(host, watchers);
    if (guest) late(() => guest.controller.advance(guest.follower.pace(16)));
  }

  type HostOp =
    | { do: "props"; props: number }
    | { do: "base"; sim: number }
    | { do: "commit"; sim: number }
    | { do: "run"; sim: number }
    | { do: "restart" }
    | { do: "seek"; at: number }
    | { do: "rates"; rate: number }
    | { do: "document"; diagram: number }
    | { do: "play" }
    | { do: "wait"; frames: number }
    | { do: "join" }
    | { do: "fail" }
    | { do: "arrive" };
  const PROPS: NodeSimProps[] = [on, { autoscaling: { mode: "off" } }, { replicas: 2 }, { ...on, concurrency: 2 }];
  const SIMS = [null, sim("a"), setup("a"), later("a"), sim("b", { seed: 9 }), setup("b"), later("b")];
  const DOCS = [plain, withNodeProps(plain, "worker", on), withNodeProps(plain, "worker", { latencyMs: 300 })];

  function act(room: Room, host: LiveController, o: HostOp) {
    switch (o.do) {
      case "props":
        return host.setNodeProps("worker", PROPS[o.props]);
      case "base": {
        const next = SIMS[o.sim];
        // The canvas's edit of the simulation this run plays.
        if (next && host.getState().simulation) host.setBase({ ...next, id: host.getState().simulation!.id });
        return;
      }
      case "commit": {
        const next = SIMS[o.sim];
        const playing = host.getState().simulation;
        if (playing) host.commitInputs(next && { ...next, id: playing.id });
        return;
      }
      case "run":
        host.selectSimulation(SIMS[o.sim]);
        return host.setPlaying(true);
      case "restart":
        return void host.restart();
      case "seek":
        return host.seek(Math.round((host.tick * o.at) / 4) * 10);
      case "rates":
        return host.setInputs({ ...emptyInputs(), rates: { source: o.rate } });
      case "document":
        room.doc = DOCS[o.diagram];
        return void host.as("sync", () => host.updateDiagram(room.doc));
      case "play":
        return host.setPlaying(!host.isPlaying);
      default:
        return;
    }
  }

  it("whatever the host does meanwhile, a follower ends where one that had them from the start does", async () => {
    const op: fc.Arbitrary<HostOp> = fc.oneof(
      fc.record({ do: fc.constant("props" as const), props: fc.nat(PROPS.length - 1) }),
      fc.record({ do: fc.constant("base" as const), sim: fc.nat(SIMS.length - 1) }),
      fc.record({ do: fc.constant("commit" as const), sim: fc.nat(SIMS.length - 1) }),
      { weight: 2, arbitrary: fc.record({ do: fc.constant("run" as const), sim: fc.nat(SIMS.length - 1) }) },
      fc.record({ do: fc.constant("restart" as const) }),
      fc.record({ do: fc.constant("seek" as const), at: fc.nat(4) }),
      fc.record({ do: fc.constant("rates" as const), rate: fc.integer({ min: 20, max: 120 }) }),
      fc.record({ do: fc.constant("document" as const), diagram: fc.nat(DOCS.length - 1) }),
      fc.record({ do: fc.constant("play" as const) }),
      {
        weight: 4,
        arbitrary: fc.record({ do: fc.constant("wait" as const), frames: fc.integer({ min: 1, max: 90 }) }),
      },
      { weight: 2, arbitrary: fc.record({ do: fc.constantFrom("join", "fail", "arrive") }) },
    );
    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 2, maxLength: 14 }), async (ops) => {
        arrived = false;
        page.attempts.length = 0;
        page.failures.clear();
        const { room, host, driver } = scalingHost();
        const early: Watcher[] = [];
        let guest: Watcher | undefined;
        const join = () => {
          if (guest) return;
          early.push(watcher(room, "early", timers, plain));
          guest = lateGuest(room);
        };
        try {
          for (const o of ops) {
            act(room, host, o);
            if (o.do === "join") join();
            if (o.do === "fail") await fail();
            if (o.do === "arrive") await arrive();
            if (o.do === "wait") for (let i = 0; i < o.frames; i++) step(host, early, guest);
            if (guest && !arrived) expect(guest.follower.phase).toBe("joining");
          }
          join();
          await arrive();
          const all = [...early, guest!];
          const level = () => !host.busy && all.every((w) => w.follower.phase === "following" && !w.controller.busy);
          // Playing on, then paused with nothing left to replay.
          host.setPlaying(true);
          for (let i = 0; i < 60; i++) frame(host, all);
          framesUntil(host, all, level, 3_000);
          host.setPlaying(false);
          for (let i = 0; i < 100; i++) frame(host, all);
          framesUntil(host, all, level, 3_000);
          const state = (c: LiveController) => ({ tick: tickOf(c), digest: digestOf(c) });
          const [first, second] = all.map((w) => state(w.controller));
          expect(second).toEqual(first);
          expect(all.map((w) => w.local)).toEqual([0, 0]);
          expect(page.failures.size).toBe(0);
        } finally {
          driver.dispose();
          for (const w of [...early, ...(guest ? [guest] : [])]) w.follower.dispose();
        }
      }),
      { numRuns: 60, seed: 20261224 },
    );
  });

  it("the host turning scaling on during a run, by its setup or a later step, reaches a follower that waited", async () => {
    for (const next of [setup("a"), later("a")]) {
      arrived = false;
      const { host, room, driver } = scalingHost();
      host.selectSimulation(sim("a"));
      host.setPlaying(true);
      const guest = lateGuest(room);
      for (let i = 0; i < 60; i++) step(host, [], guest);
      expect(guest.follower.phase).toBe("joining");
      expect(tickOf(guest.controller)).toBe(0);
      host.setBase(next);
      host.commitInputs(next);
      for (let i = 0; i < 60; i++) step(host, [], guest);
      expect(guest.follower.phase).toBe("joining");
      await arrive();
      framesUntil(host, [guest], () => guest.follower.phase === "following" && tickOf(host) > 300);
      sameAfterPause(host, guest);
      expect(guest.status.some((s) => s.phase === "cant-follow")).toBe(false);
      driver.dispose();
      guest.follower.dispose();
    }
  });

  it("a failed download offers Retry once, and says nothing more once the follower leaves", async () => {
    const { host, room, driver } = scalingHost();
    const guest = lateGuest(room);
    await fail();
    expect(page.failures.size).toBe(1);
    // Retry, while its attempt is under way: no notice, and no second attempt.
    for (const retry of [...page.failures]) late(retry);
    expect(page.failures.size).toBe(0);
    expect(page.attempts).toHaveLength(1);
    await fail();
    expect(page.failures.size).toBe(1);
    guest.follower.dispose();
    expect(page.failures.size).toBe(0);
    const asked = room.delivered.filter((d) => d.m.t === "hello").length;
    await arrive();
    for (let i = 0; i < 60; i++) step(host, [], guest);
    expect(tickOf(guest.controller)).toBe(0);
    expect(room.delivered.filter((d) => d.m.t === "hello")).toHaveLength(asked);
    driver.dispose();
  });

  it("a former driver that has to wait asks for the run again: what the next driver did meanwhile isn't lost", async () => {
    const [H, G] = ["00aa00aa", "11bb11bb"];
    const { host, room, driver } = scalingHost(H);
    const next = watcher(room, G, timers, plain, H);
    const at = () => next.follower.levelWith(host.tick, 0);
    framesUntil(host, [next], () => next.follower.phase === "following" && tickOf(host) > 100);
    host.setPlaying(false);
    framesUntil(host, [next], () => !!at());
    // The host hands the run over and follows: its page hasn't got the policies.
    const level = at();
    const snapshot = driver.handoff(G);
    const former = lateGuest(room, H, snapshot, G, host);
    next.follower.dispose();
    const second = new LiveDriver(room.channel(G), session(next.controller), () => {}, undefined, timers, level);
    next.controller.setNodeProps("worker", { concurrency: 99 });
    // The next driver stays paused: nothing but beacons, which name no missing op.
    for (let i = 0; i < 60; i++) step(next.controller, [], former);
    expect(former.follower.phase).toBe("joining");
    await arrive();
    framesUntil(next.controller, [former], () => former.follower.phase === "following", 1_000);
    for (let i = 0; i < 60; i++) frame(next.controller, [former]);
    expect(former.controller.effectiveProps("worker").concurrency).toBe(99);
    expect(tickOf(former.controller)).toBe(tickOf(next.controller));
    expect(digestOf(former.controller)).toBe(digestOf(next.controller));
    second.dispose();
    former.follower.dispose();
  });

  it("a former driver that has the policies goes on from its own run at once", () => {
    arrived = true;
    const { host, room, driver } = scalingHost();
    for (let i = 0; i < 100; i++) step(host, []);
    const snapshot = driver.handoff("0123abcd");
    const former = lateGuest(room, "former", snapshot, "0123abcd", host);
    expect(former.follower.phase).toBe("following");
    expect(former.follower.holds(snapshot!.id)).toBe(true);
    expect(room.delivered.some((d) => d.from === "former")).toBe(false);
    former.follower.dispose();
  });

  it("a handoff while it waits: it asks whoever has the run by then", async () => {
    const { host, room, driver } = scalingHost();
    const guest = lateGuest(room);
    for (let i = 0; i < 60; i++) step(host, [], guest);
    driver.handoff("0123abcd");
    expect(guest.follower.driver).toBe("0123abcd");
    await arrive();
    expect(guest.follower.phase).toBe("joining");
    expect(room.delivered.at(-1)).toMatchObject({ from: "late", m: { t: "hello" } });
    guest.follower.dispose();
    host.setPlaying(false);
  });
});

describe("Watch together: traffic across rewinds", () => {
  function checkTraffic(room: Room, host: LiveController, w: Watcher) {
    host.setPlaying(false);
    const late = watcher(room, "late" + room.delivered.length);
    const guests = [w, late];
    for (let i = 0; i < 80; i++) frame(host, guests);
    for (const guest of guests) {
      expect(guest.follower.phase).toBe("following");
      expect(guest.controller.tick).toBe(host.tick);
      expect(guest.controller.settings.traffic).toBe(host.settings.traffic);
      expect(guest.controller.settings.inputs).toEqual(host.settings.inputs);
      expect(guest.controller.settings.speed).toBe(host.settings.speed);
      expect(guest.controller.isPlaying).toBe(false);
      expect(digestOf(guest.controller)).toBe(digestOf(host));
    }
    late.follower.dispose();
  }

  it("replays a switch at its place among other controls of its tick, and today's from where the rewind lands", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 500);
    expect(host.tick).toBe(500);
    host.inject("shopper", 50);
    host.setTraffic(false);
    host.sendOne("shopper");
    framesUntil(host, [w], () => host.tick >= 800);
    host.setTraffic(true);
    host.setSpeed(2);
    host.seek(6_000);
    expect(host.settings.traffic).toBe(true);
    checkTraffic(room, host, w);
    const controls = (c: LiveController) => c.verificationContext().controls;
    expect(controls(host).map((e) => [e.time, e.op.kind])).toEqual([
      [5_000, "inject"],
      [5_000, "traffic"],
      [5_000, "sendOne"],
      [6_000, "traffic"],
    ]);
    expect(controls(w.controller)).toEqual(controls(host));
    w.follower.dispose();
    driver.dispose();
  });

  it("drops a previous checkpoint switch when rewinding from the opposite setting", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 800);
    host.setTraffic(true);
    host.seek(6_000);
    checkTraffic(room, host, w);
    host.setPlaying(true);
    framesUntil(host, [w], () => host.tick >= 800);
    host.setTraffic(false);
    host.seek(7_000);
    checkTraffic(room, host, w);
    host.seek(4_000);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("keeps two Inputs patches and a diagram edit before a restored switch on the edit tick", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 200);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    framesUntil(host, [w], () => host.tick >= 300);
    host.setInputs({ ...emptyInputs(), capacity: 3 });
    framesUntil(host, [w], () => host.tick >= 450);
    room.doc = withNodeProps(room.doc, "inventory", { replicas: 5 });
    host.updateDiagram(room.doc);
    framesUntil(host, [w], () => host.tick >= 800);
    host.setTraffic(true);
    host.seek(6_000);
    checkTraffic(room, host, w);
    expect(w.controller.verificationContext().controls).toEqual(host.verificationContext().controls);
    w.follower.dispose();
    driver.dispose();
  });

  it("rebuilds from the switch the run began with, including cut Inputs", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 200);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    framesUntil(host, [w], () => host.tick >= 350);
    host.setTraffic(false);
    framesUntil(host, [w], () => host.tick >= 700);
    host.setInputs({ ...emptyInputs(), capacity: 3 });
    host.setTraffic(true);
    host.seek(4_000);
    expect(host.verificationContext().origin.initialTraffic).toBe(false);
    expect(host.settings.traffic).toBe(true);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it.each(["rates", "handoff"])("keeps traffic off until it was switched on, for %s after sharing", (action) => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.advanceTo(500);
    host.advanceTo(800);
    host.seek(6_000);
    expect(host.verificationContext().controls).toEqual([]);
    expect(host.controlLog().some(({ op }) => op.kind === "traffic")).toBe(false);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    checkTraffic(room, host, w);
    host.setPlaying(true);
    framesUntil(host, [w], () => host.tick >= 800);
    host.setTraffic(true);
    framesUntil(host, [w], () => host.tick >= 900);
    if (action === "handoff") {
      expect(driver.handoff("guest")?.entries.filter(({ op }) => op.kind === "traffic")).toHaveLength(1);
    } else {
      host.setInputs({ ...emptyInputs(), rates: { shopper: 450 } });
      host.flush();
      framesUntil(host, [w], () => !host.busy);
      checkTraffic(room, host, w);
    }
    w.follower.dispose();
    driver.dispose();
  });

  it.each([3_000, 5_000, 7_000])("keeps guests in sync on a seek during a pending rate change to %i ms", (target) => {
    const { room, host, driver, w } = hostAndGuest(steady, 500);
    host.setPlaying(false);
    framesUntil(host, [w], () => w.controller.tick === host.tick && !w.controller.isPlaying);
    host.setInputs({ ...emptyInputs(), rates: { shopper: 450 } });
    host.seek(target);
    const joining = watcher(room, "joining");
    const guests = [w, joining];
    for (let i = 0; i < 100; i++) frame(host, guests);
    expect(host.busy).toBe(false);
    expect(host.tick).toBe(target / 10);
    for (const guest of guests) {
      expect(guest.follower.phase).toBe("following");
      expect(guest.controller.tick).toBe(host.tick);
      expect(digestOf(guest.controller)).toBe(digestOf(host));
    }
    joining.follower.dispose();
    checkTraffic(room, host, w);
    host.setPlaying(true);
    framesUntil(host, [w], () => host.tick >= 1_100);
    sameAfterPause(host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("shares a redirected scrub that restores a checkpoint but lands past the original tick", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 300);
    host.setTraffic(true);
    framesUntil(host, [w], () => host.tick >= 800);
    host.setTraffic(false);
    framesUntil(host, [w], () => host.tick >= 900);
    host.setPlaying(false);
    host.setInputs({ ...emptyInputs(), rates: { shopper: 450 } });
    host.seek(90_000);
    framesUntil(host, [w], () => host.snapshot().time > 10_000);
    expect(host.tick).toBe(900);
    host.seek(9_500);
    framesUntil(host, [w], () => !host.busy);
    expect(host.tick).toBe(950);
    expect(host.verificationContext().controls).toEqual([
      { time: 3_000, op: { kind: "traffic", on: true } },
      { time: 8_000, op: { kind: "traffic", on: false } },
    ]);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("drops the synthetic switch after a later rates rebuild replaces it", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 800);
    host.setTraffic(true);
    host.seek(6_000);
    checkTraffic(room, host, w);
    host.setTraffic(false);
    host.setInputs({ ...emptyInputs(), rates: { shopper: 420 } });
    host.flush();
    framesUntil(host, [w], () => !host.busy);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("keeps an unchanged run when the guest must restore an earlier checkpoint before the switch", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 420);
    host.setTraffic(true);
    framesUntil(host, [w], () => w.controller.tick >= 496);
    w.controller.advanceTo(503);
    framesUntil(host, [w], () => host.tick >= 800);
    expect(host.seekCost(5_000)).toBe(0);
    expect(w.controller.seekCost(5_000)).toBe(5_000);
    const verify = vi.spyOn(host, "verificationContext");
    const before = driver.runId;
    host.seek(5_000);
    expect(verify).not.toHaveBeenCalled();
    expect(driver.runId).toBe(before);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("shares a switch that moved before an injection on the same tick", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 500);
    host.inject("shopper", 75);
    host.setTraffic(true);
    framesUntil(host, [w], () => host.tick >= 800);
    host.seek(6_000);
    checkTraffic(room, host, w);
    expect(w.controller.verificationContext().controls).toEqual(host.verificationContext().controls);
    w.follower.dispose();
    driver.dispose();
  });

  it.each([false, true])(
    "shares an edit folded into a rebuild when rewinding just past it (traffic: %s)",
    (traffic) => {
      const { room, host, driver, w } = hostAndGuest(steady, 600);
      host.setInputs({ ...emptyInputs(), capacity: 2 });
      if (traffic) host.setTraffic(true);
      framesUntil(host, [w], () => host.tick >= 950);
      // As when its checkpoints were too big to keep.
      host["checkpoints"] = [];
      host.seek(7_000);
      expect(host.tick).toBe(700);
      expect(host.verificationContext().controls.some(({ op }) => op.kind === "configuration")).toBe(false);
      checkTraffic(room, host, w);
      w.follower.dispose();
      driver.dispose();
    },
  );

  it("keeps the shared run on the way back to just after an edit, before the next checkpoint", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 600);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    framesUntil(host, [w], () => host.tick >= 850);
    const before = driver.runId;
    host.seek(6_500);
    expect(driver.runId).toBe(before);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("keeps the shared run when a later checkpoint already includes a retained edit", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 200);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    framesUntil(host, [w], () => host.tick >= 850);
    const before = driver.runId;
    host.seek(7_000);
    expect(driver.runId).toBe(before);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("keeps the shared run across two rewinds to a tick-zero checkpoint with a diagram edit", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(
      room.channel("host"),
      session(host, () => room.doc),
      () => {},
      undefined,
      timers,
    );
    const w = watcher(room, "guest");
    room.doc = withNodeProps(room.doc, "inventory", { replicas: 5 });
    host.updateDiagram(room.doc);
    const before = driver.runId;
    host.advanceTo(400);
    for (const time of [3_000, 1_000]) {
      host.seek(time);
      expect(driver.runId).toBe(before);
      checkTraffic(room, host, w);
    }
    w.follower.dispose();
    driver.dispose();
  });

  it("starts sharing after saving an edit and rewinding before the save", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.advanceTo(800);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    const saved = effectiveSimulation(steady, host.getState().inputs);
    host.commitInputs(saved);
    host.seek(6_000);
    expect(runOrigin(host)?.simulation).toEqual(saved);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    checkTraffic(room, host, w);
    expect(w.controller.getState().simulation).toEqual(saved);
    w.follower.dispose();
    driver.dispose();
  });

  it.each(["rewind", "restart"])("uses the host's dot scale for Traffic ×3 after a %s", (scenario) => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    if (scenario === "restart") host.restart();
    host.setInputs({ ...emptyInputs(), traffic: 3 });
    if (scenario === "rewind") {
      host.setPlaying(true);
      framesUntil(host, [], () => host.tick >= 400);
      host.seek(0);
      host.setInputs({ ...emptyInputs(), traffic: 3, capacity: 2 });
    }
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    host.setPlaying(true);
    framesUntil(host, [w], () => host.tick >= 400);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("keeps two tick-zero Capacity edits and a later edit across a checkpoint traffic switch", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    host.setInputs({ ...emptyInputs(), capacity: 3 });
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    framesUntil(host, [w], () => w.follower.phase === "following");
    host.setPlaying(true);
    // End the first long frame at 6 s so the next checkpoint falls exactly at 11 s.
    host.advance(6_000);
    expect(host.tick).toBe(600);
    host.setInputs({ ...emptyInputs(), capacity: 4 });
    host.advance(5_000);
    host.advance(1_000);
    expect(host.tick).toBe(1_200);
    expect(host.seekCost(11_000)).toBe(0);
    sameAfterPause(host, w);
    host.setTraffic(true);
    host.seek(11_000);
    expect(host.tick).toBe(1_100);
    expect(host.settings.traffic).toBe(true);
    checkTraffic(room, host, w);
    host.setPlaying(true);
    framesUntil(host, [w], () => host.tick >= 1_300);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("requires a restart for an injection between tick-zero Inputs even without a seek", () => {
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    host.inject("shopper", 50);
    host.setInputs({ ...emptyInputs(), capacity: 3 });
    expect(runOrigin(host)).toBeUndefined();
  });

  it("starts sharing with the folded multiplier used for dot scale after rebuilding", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.setInputs({ ...emptyInputs(), traffic: 3 });
    host.advanceTo(400);
    host.seek(2_000);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    checkTraffic(room, host, w);
    host.setPlaying(true);
    framesUntil(host, [w], () => host.tick >= 900);
    sameAfterPause(host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("keeps a traffic switch between tick-zero edits before sharing a rewind", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    host.setTraffic(true);
    host.setInputs({ ...emptyInputs(), capacity: 3 });
    host.advanceTo(500);
    host.advanceTo(800);
    host.setTraffic(false);
    host.seek(6_000);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("requires a restart for an injection between tick-zero edits before sharing", () => {
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    host.inject("shopper", 50);
    host.setInputs({ ...emptyInputs(), capacity: 3 });
    host.advanceTo(500);
    host.advanceTo(800);
    host.seek(6_000);
    expect(runOrigin(host)).toBeUndefined();
  });

  it.each([2, 3])("shares after %i edits to Capacity on tick zero and a rewind across a toggle", (count) => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    for (let i = 0; i < count; i++) host.setInputs({ ...emptyInputs(), capacity: i + 2 });
    host.advanceTo(500);
    host.advanceTo(800);
    host.setTraffic(true);
    host.seek(6_000);
    expect(host.verificationContext().controls.filter(({ op }) => op.kind === "configuration")).toHaveLength(count);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("starts sharing with the retained Capacity after a rewind removed the Inputs entry", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    host.advanceTo(800);
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    host.seek(6_000);
    expect(host.settings.inputs.capacity).toBe(2);
    expect(host.controlLog().some(({ op }) => op.kind === "inputs")).toBe(false);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it("can start sharing after a rewind cut the only logged toggle", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const verify = vi.spyOn(host, "verificationContext");
    host.advanceTo(500);
    host.advanceTo(800);
    host.setTraffic(true);
    host.seek(6_000);
    expect(verify).not.toHaveBeenCalled();
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const w = watcher(room, "guest");
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it.each(["count", "bytes"])("stops before sending a replacement log past the room's %s bound", (bound) => {
    const { room, host, driver, w } = hostAndGuest(steady, 300);
    // A rewind across an edit sends the run again.
    host.setInputs({ ...emptyInputs(), capacity: 2 });
    const real = host.verificationContext.bind(host);
    const before = driver.runId;
    const sent = room.delivered.length;
    // Model an expanded trail (one injectSources op can yield many timed injections).
    vi.spyOn(host, "verificationContext").mockImplementation(() => {
      const context = real();
      const extra = { time: 0, op: { kind: "inject", count: 1, node: "shopper", opts: { type: "x".repeat(160) } } };
      const controls = Array(bound === "count" ? 20_001 : 5_000).fill(
        bound === "count" ? { time: 0, op: { kind: "resume" } } : extra,
      );
      return { ...context, controls: [...context.controls, ...controls] };
    });
    host.seek(1_000);
    expect(driver.runId).toBeUndefined();
    expect(room.delivered.slice(sent).map((d) => d.m)).toEqual([{ t: "stop", run: before }]);
    w.follower.dispose();
    driver.dispose();
  });

  it("skips verification and new runs for normal seeks and no-op traffic", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 300);
    const before = driver.runId;
    const verify = vi.spyOn(host, "verificationContext");
    host.seek(2_000);
    host.setTraffic(false);
    host.seek(1_000);
    host.setTraffic(true);
    host.seek(6_000);
    expect(verify).not.toHaveBeenCalled();
    expect(driver.runId).toBe(before);
    checkTraffic(room, host, w);
    w.follower.dispose();
    driver.dispose();
  });

  it.each([
    { scenario: "origin checkpoint", target: 4_000, restored: 0 },
    { scenario: "no checkpoint", target: 6_000, restored: null },
    { scenario: "at the checkpoint", target: 5_000, restored: 5_000 },
    { scenario: "past the checkpoint", target: 6_000, restored: 5_000 },
    { scenario: "guest already applied it, one tick between checkpoints", target: 6_000, restored: 5_010 },
  ])("replays Continuous traffic cut by a rewind for current and late guests ($scenario)", ({ target, restored }) => {
    const { room, host, driver, w } = hostAndGuest(steady, 300);
    // Frame boundaries determine the checkpoint tick. Offset only the host's next one.
    if (restored === 5_010) host.advance(4);
    framesUntil(host, [w], () => host.tick >= 550);
    // An in-place Inputs patch before the target, so the seek cuts only traffic.
    if (restored === null) host.setInputs(emptyInputs());
    framesUntil(host, [w], () => host.tick >= 800);
    // As when they were too big to keep.
    if (restored === null) host["checkpoints"] = [];
    expect(host.trafficHint()).toBeUndefined();
    host.setTraffic(true);
    if (restored === 5_010) {
      framesUntil(host, [w], () => w.controller.getState().traffic);
      expect(target - w.controller.seekCost(target)).toBe(5_000);
    } else {
      expect(w.controller.getState().traffic).toBe(false);
    }
    expect(target - host.seekCost(target)).toBe(restored ?? 0);
    const generation = host.getState().generation;
    host.seek(target);
    expect(host.getState().generation !== generation).toBe(restored === null);
    expect(host.getState().traffic).toBe(true);
    host.setPlaying(false);
    const late = watcher(room, "late");
    const guests = [w, late];
    const check = () => {
      // Let the stopped clock and any same-tick ops arrive before reading either controller.
      for (let i = 0; i < 80; i++) frame(host, guests);
      for (const guest of guests) {
        expect(guest.follower.phase).toBe("following");
        expect(guest.controller.tick).toBe(host.tick);
        expect.soft(guest.controller.getState().traffic).toBe(true);
        expect.soft(digestOf(guest.controller)).toBe(digestOf(host));
      }
    };
    check();
    // Exactly at the checkpoint the switch alone differs. Give it time to emit before comparing again.
    host.setPlaying(true);
    framesUntil(host, guests, () => host.tick >= target / 10 + 125);
    host.setPlaying(false);
    check();
    for (const guest of guests) guest.follower.dispose();
    driver.dispose();
  });

  it("replays the restored traffic switch even if the original toggle survived the rewind", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 550);
    host.setTraffic(true);
    framesUntil(host, [w], () => host.tick >= 800);
    // The host applies today's switch at 5 s, then replays the retained toggle at 5.5 s.
    host.seek(6_000);
    host.setPlaying(false);
    const late = watcher(room, "late");
    const guests = [w, late];
    for (let i = 0; i < 80; i++) frame(host, guests);
    for (const guest of guests) {
      expect(guest.follower.phase).toBe("following");
      expect(guest.controller.tick).toBe(host.tick);
      expect(guest.controller.getState().traffic).toBe(true);
      expect.soft(digestOf(guest.controller)).toBe(digestOf(host));
    }
    w.follower.dispose();
    late.follower.dispose();
    driver.dispose();
  });

  it("passes a pausing note before the restored traffic switch", () => {
    const { room, host, driver, w } = hostAndGuest(
      {
        ...steady,
        timeline: [{ atMs: 1_000, action: { do: "note", text: "Watch the order service.", pause: true } }],
      },
      0,
    );
    host.seek(8_000);
    host.setTraffic(true);
    host.seek(6_000);
    expect(host.tick).toBe(600);
    checkTraffic(room, host, w);
    expect(w.controller.verificationContext().controls).toEqual(host.verificationContext().controls);
    w.follower.dispose();
    driver.dispose();
  });

  it("defers replacement history until a guest leaves slow motion, even across two rewinds", () => {
    const { host, driver, w } = hostAndGuest(steady, 800);
    host.setSpeed(2);
    framesUntil(host, [w], () => w.controller.settings.speed === 2);
    w.controller.hold(true);
    w.controller.as("sync", () => w.controller.setSpeed(1));
    const held = w.controller.tick;
    host.setPlaying(false);
    host.setTraffic(true);
    host.seek(6_000);
    host.setTraffic(false);
    host.seek(4_000);
    for (let i = 0; i < 40; i++) frame(host, [w]);
    expect.soft(w.controller.tick).toBe(held);
    expect.soft(w.controller.settings.speed).toBe(1);
    w.controller.hold(false);
    for (let i = 0; i < 80; i++) frame(host, [w]);
    expect(w.follower.phase).toBe("following");
    expect(w.controller.tick).toBe(host.tick);
    expect(w.controller.settings.speed).toBe(2);
    expect(w.controller.settings.traffic).toBe(host.settings.traffic);
    expect(digestOf(w.controller)).toBe(digestOf(host));
    w.follower.dispose();
    driver.dispose();
  });

  it("keeps the restored switch through an immediate handoff and a rates rebuild", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 800);
    const to = "11bb11bb";
    const next = watcher(room, to);
    framesUntil(host, [w, next], () => next.follower.phase === "following");
    host.setTraffic(true);
    host.seek(6_000);
    const at = host.tick;
    const snapshot = driver.handoff(to);
    assert.isDefined(snapshot);
    const old = new LiveFollower(
      room.channel("host"),
      session(host),
      to,
      () => {},
      () => {},
      timers,
      snapshot,
    );
    const followers = [w, { ...next, controller: host, follower: old }];
    for (let i = 0; i < 2000 && !next.follower.levelWith(at, snapshot.seq); i++) {
      vi.advanceTimersByTime(16);
      for (const guest of [...followers, next]) guest.controller.advance(guest.follower.pace(16));
    }
    const level = next.follower.levelWith(at, snapshot.seq);
    assert.isDefined(level);
    next.follower.dispose();
    const c = next.controller;
    const replacement = new LiveDriver(room.channel(to), session(c), () => {}, undefined, timers, level);
    framesUntil(c, followers, () => c.tick >= 800);
    c.setTraffic(false);
    c.setInputs({ ...emptyInputs(), rates: { shopper: 450 } });
    c.flush();
    framesUntil(c, followers, () => !c.busy && c.tick >= 900);
    c.setPlaying(false);
    for (let i = 0; i < 80; i++) frame(c, followers);
    for (const guest of followers) {
      expect(guest.follower.phase).toBe("following");
      expect(guest.controller.tick).toBe(c.tick);
      expect(digestOf(guest.controller)).toBe(digestOf(c));
      guest.follower.dispose();
    }
    replacement.dispose();
  });
});

describe("Watch together: catching up", () => {
  const long: Simulation = {
    ...steady,
    id: "long",
    durationMs: 600_000,
    traffic: [{ ...steady.traffic[0], shape: { kind: "constant", ratePerSec: 2, durationMs: 600_000 } }],
  };

  it.each([
    { action: "paused", initiallyPlaying: false, playing: false },
    { action: "Play", initiallyPlaying: false, playing: true },
    { action: "Pause", initiallyPlaying: true, playing: false },
  ])("a backward seek during late catch-up ($action) replaces the old clock", ({ initiallyPlaying, playing }) => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(long);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    host.advanceTo(2080);
    host.publish();
    if (!initiallyPlaying) host.setPlaying(false);

    let cost = 0;
    const late = watcher(room, "late", { ...timers, now: () => Date.now() + cost });
    const advance = late.controller.advanceTo.bind(late.controller);
    late.controller.advanceTo = (tick, seeking) => {
      advance(tick, seeking);
      if (tick >= 180) cost = CATCH_UP_SLICE_MS; // Yield once, before reaching the seek target.
    };
    vi.advanceTimersToNextTimer();
    expect(late.follower.phase).toBe("catching-up");
    expect(tickOf(late.controller)).toBeGreaterThan(0);
    expect(tickOf(late.controller)).toBeLessThan(600);
    expect(tickOf(host)).toBe(2080);

    // The guest has the old clock. The seek cuts any new Play or Pause at 2080 before the guest reaches it.
    if (playing !== initiallyPlaying) host.setPlaying(playing);
    host.seek(6_000);
    expect(tickOf(host)).toBe(600);
    expect(host.isPlaying).toBe(playing);
    vi.advanceTimersByTime(1); // Finish catch-up before the next frame or beacon.
    expect(late.follower.phase).toBe("following");
    const state = (c: LiveController) => ({ tick: tickOf(c), playing: c.getState().playing, digest: digestOf(c) });
    expect.soft(state(late.controller)).toEqual(state(host));

    for (let i = 0; i < 80; i++) frame(host, [late]);
    expect.soft(late.controller.isPlaying).toBe(playing);
    if (playing) {
      expect(tickOf(late.controller)).toBeGreaterThan(600);
      expect.soft(tickOf(late.controller)).toBeLessThanOrEqual(tickOf(host));
      host.setPlaying(false);
      for (let i = 0; i < 80; i++) frame(host, [late]);
    }
    expect(late.follower.phase).toBe("following");
    expect(state(late.controller)).toEqual(state(host));
    late.follower.dispose();
    driver.dispose();
  });

  it("a backward seek within the playout delay keeps the pending Pause", () => {
    const { host, driver, w } = hostAndGuest(long, 520);
    const target = tickOf(host) - 20;
    host.setPlaying(false);
    frame(host, [w]);
    expect(tickOf(w.controller)).toBeLessThan(target);
    expect(w.controller.isPlaying).toBe(true);
    host.seek(target * 10);
    expect(tickOf(host)).toBe(target);
    frame(host, [w]);
    expect(tickOf(w.controller)).toBe(target);
    expect.soft(w.controller.getState().playing).toBe(false);
    for (let i = 0; i < 80; i++) frame(host, [w]);
    expect(w.follower.phase).toBe("following");
    expect(tickOf(w.controller)).toBe(target);
    expect(w.controller.isPlaying).toBe(false);
    expect(digestOf(w.controller)).toBe(digestOf(host));
    w.follower.dispose();
    driver.dispose();
  });

  it("a delayed guest can reach a later Pause after a backward seek cut Play", () => {
    const { host, driver, w } = hostAndGuest(long, 520);
    host.setPlaying(false);
    framesUntil(host, [w], () => !w.controller.isPlaying && tickOf(w.controller) === tickOf(host));
    host.setPlaying(true);
    host.seek(4_000);
    host.advanceTo(450);
    host.setPlaying(false);
    vi.advanceTimersByTime(BEACON_MS); // The new clock reaches the guest before its next frame.
    for (let i = 0; i < 80; i++) frame(host, [w]);
    expect(tickOf(w.controller)).toBe(tickOf(host));
    expect(w.controller.isPlaying).toBe(false);
    expect(digestOf(w.controller)).toBe(digestOf(host));
    w.follower.dispose();
    driver.dispose();
  });

  it("keeps a speed change cut by a rewind for both current and late guests", () => {
    const { room, host, driver, w } = hostAndGuest(long, 520);
    host.setSpeed(2);
    host.seek(4_000);
    frame(host, [w]);
    expect.soft(w.controller.settings.speed).toBe(2);
    const late = watcher(room, "late");
    framesUntil(host, [w, late], () => late.follower.phase === "following", 80);
    expect.soft(late.controller.settings.speed).toBe(2);
    for (let i = 0; i < 150; i++) frame(host, [w, late]);
    host.setPlaying(false);
    for (let i = 0; i < 80; i++) frame(host, [w, late]);
    for (const guest of [w, late]) {
      expect(tickOf(guest.controller)).toBe(tickOf(host));
      expect(digestOf(guest.controller)).toBe(digestOf(host));
      guest.follower.dispose();
    }
    driver.dispose();
  });

  it("keeps a guest's slow-motion speed and applies a pending rewind on release", () => {
    const { host, driver, w } = hostAndGuest(long, 520);
    host.setSpeed(2);
    framesUntil(host, [w], () => w.controller.settings.speed === 2);
    const heldAt = tickOf(w.controller);
    w.controller.hold(true);
    w.controller.as("sync", () => w.controller.setSpeed(1));
    host.setPlaying(false);
    host.seek(4_000);
    frame(host, [w]);
    expect(tickOf(w.controller)).toBe(heldAt);
    expect(w.controller.settings.speed).toBe(1);
    w.controller.hold(false);
    w.controller.as("sync", () => w.controller.setSpeed(2));
    frame(host, [w]);
    expect(tickOf(w.controller)).toBe(400);
    expect(w.controller.isPlaying).toBe(false);
    expect(digestOf(w.controller)).toBe(digestOf(host));
    w.follower.dispose();
    driver.dispose();
  });

  it("corrects Play when the host finishes and rewinds before the next clock", () => {
    const { host, driver, w } = hostAndGuest(short, 250);
    host.advance(1_000);
    expect(host.runNow?.done).toBe(true);
    expect(host.isPlaying).toBe(false);
    host.seek(1_000);
    for (let i = 0; i < 80; i++) frame(host, [w]);
    expect(w.follower.phase).toBe("following");
    expect(w.controller.isPlaying).toBe(false);
    expect(tickOf(w.controller)).toBe(tickOf(host));
    expect(digestOf(w.controller)).toBe(digestOf(host));
    w.follower.dispose();
    driver.dispose();
  });

  it("a backward seek from a pausing note keeps Play on through a rebuild", () => {
    const noted: Simulation = {
      ...long,
      timeline: [{ atMs: 1_000, action: { do: "note", text: "Watch the order service.", pause: true } }],
    };
    const { room, host, driver, w } = hostAndGuest(noted, 0);
    const waiting = () => !!host.runNow?.waiting && !!w.controller.runNow?.waiting;
    framesUntil(host, [w], waiting, 150);
    host.seek(500);
    frame(host, [w]);
    expect(tickOf(w.controller)).toBeLessThan(100);
    framesUntil(host, [w], waiting, 150);
    for (let i = 0; i < 40; i++) frame(host, [w]); // The clock is stopped at the note with Play still on.
    const before = w.status.length;
    rawFromHost(room, {
      t: "digest",
      run: driver.runId,
      tick: tickOf(host),
      seq: seenOf(w.follower),
      hash: (digestOf(host) + 1) % 2 ** 32,
    });
    frame(host, [w]);
    expect(w.status.slice(before).some((s) => s.phase === "catching-up")).toBe(true);
    expect(w.follower.phase).toBe("following");
    expect(tickOf(w.controller)).toBe(tickOf(host));
    expect(w.controller.getState().playing).toBe(true);
    expect(waiting()).toBe(true);
    expect(digestOf(w.controller)).toBe(digestOf(host));
    w.follower.dispose();
    driver.dispose();
  });

  it("ten minutes of catch-up log no synthetic ops and publish no state per step", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(long);
    host.seek(590_000);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    const late = watcher(room, "late");
    let publishes = 0;
    late.controller.subscribe(() => publishes++);
    framesUntil(host, [late], () => late.follower.phase === "following");
    expect(tickOf(late.controller)).toBe(tickOf(host));
    expect(digestOf(late.controller)).toBe(digestOf(host));
    // The host's own ops (the rebuild's few, and the seek), not one per stretch of ten ticks.
    expect(late.controller.controlLog().length).toBeLessThanOrEqual(6);
    expect(publishes).toBeLessThan(40);
    driver.dispose();
  });

  it("catch-up yields at its deadline, and a follower disposed between slices replays no more", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(long);
    host.seek(300_000);
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    // A clock that moves with the work done: each stretch of catch-up costs 3 ms.
    let now = 0;
    const clock: LiveTimers = { ...timers, now: () => now };
    const late = watcher(room, "late", clock);
    const advance = late.controller.advanceTo.bind(late.controller);
    let calls = 0;
    late.controller.advanceTo = (tick: number) => {
      calls++;
      now += 3;
      advance(tick);
    };
    // The host's answer (start, log, clock), then the first slice.
    vi.advanceTimersToNextTimer();
    expect(calls).toBe(Math.ceil(CATCH_UP_SLICE_MS / 3));
    expect(tickOf(late.controller)).toBeLessThan(tickOf(host));
    expect(late.status.at(-1)?.phase).toBe("catching-up");
    // The next slice is queued; disposed, it never runs.
    late.follower.dispose();
    vi.advanceTimersByTime(1_000);
    expect(calls).toBe(Math.ceil(CATCH_UP_SLICE_MS / 3));
    driver.dispose();
  });
});

describe("Watch together: what a follower takes, and what it keeps", () => {
  it("a seek whose target says more than its tick does no more work than its tick says", () => {
    const { room, host, driver, w } = hostAndGuest();
    host.setPlaying(false);
    framesUntil(host, [w], () => tickOf(w.controller) === tickOf(host));
    const at = tickOf(w.controller);
    rawFromHost(room, {
      t: "op",
      run: driver.runId,
      entry: { seq: seenOf(w.follower) + 1, tick: at, op: { kind: "seek", targetMs: 600_000 } },
    });
    for (let i = 0; i < 5; i++) frame(host, [w]);
    expect(tickOf(w.controller)).toBeLessThanOrEqual(at + 1);
    // And one whose tick is past its target isn't taken at all.
    expect(
      parseMessage({
        t: "op",
        run: driver.runId,
        entry: { seq: 9, tick: 60_000, op: { kind: "seek", targetMs: 1_000 } },
      }),
    ).toBeUndefined();
    driver.dispose();
  });

  it("a run past the receive bounds ends following, saying why; waiting digests are bounded and kept once", () => {
    const { room, host, driver, w } = hostAndGuest();
    host.setPlaying(false);
    framesUntil(host, [w], () => tickOf(w.controller) === tickOf(host));
    const run = driver.runId;
    const ahead = tickOf(w.controller) + 10_000;
    for (let i = 0; i < 100; i++) {
      const digest = { t: "digest", run, tick: ahead + i, seq: 1, hash: 1 };
      rawFromHost(room, digest);
      rawFromHost(room, digest);
    }
    expect((w.follower as unknown as { digests: unknown[] }).digests).toHaveLength(MAX_DIGESTS);
    const first = seenOf(w.follower) + 1;
    for (let i = 0; i < 130; i++)
      rawFromHost(room, {
        t: "op",
        run,
        entry: {
          seq: first + i,
          tick: ahead,
          op: { kind: "props", node: "payments", patch: { note: "x".repeat(9_000) } },
        },
      });
    expect(w.status.at(-1)).toMatchObject({ phase: "cant-follow", reason: "too-large" });
    driver.dispose();
  });

  it("rebuilds after one digest mismatch, and stops after a second on the same run", () => {
    const { room, host, driver, w } = hostAndGuest();
    const wrong = () =>
      rawFromHost(room, {
        t: "digest",
        run: driver.runId,
        tick: tickOf(w.controller) + 20,
        seq: seenOf(w.follower),
        hash: (digestOf(w.controller) + 1) % 2 ** 32,
      });
    const before = w.status.length;
    wrong();
    framesUntil(host, [w], () => w.status.slice(before).some((s) => s.phase === "catching-up"));
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 900);
    sameAfterPause(host, w);
    wrong();
    framesUntil(host, [w], () => w.follower.phase === "cant-follow");
    driver.dispose();
  });

  it("a new run starts the mismatch count over", () => {
    const { room, host, driver, w } = hostAndGuest();
    const wrong = () =>
      rawFromHost(room, {
        t: "digest",
        run: driver.runId,
        tick: tickOf(w.controller) + 20,
        seq: seenOf(w.follower),
        hash: (digestOf(w.controller) + 1) % 2 ** 32,
      });
    let before = w.status.length;
    wrong();
    framesUntil(host, [w], () => w.status.slice(before).some((s) => s.phase === "catching-up"));
    framesUntil(host, [w], () => w.follower.phase === "following");
    host.restart();
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 300);
    before = w.status.length;
    wrong();
    framesUntil(host, [w], () => w.status.slice(before).some((s) => s.phase === "catching-up"));
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 600);
    expect(w.status.some((s) => s.phase === "cant-follow")).toBe(false);
    sameAfterPause(host, w);
    driver.dispose();
  });
});

describe("Watch together: the final round", () => {
  /** Steady checkouts, with a pausing note at one second. */
  const noted: Simulation = {
    ...steady,
    id: "noted",
    timeline: [{ atMs: 1_000, action: { do: "note", text: "Watch the order service.", pause: true } }],
  };

  it("a commit logs only the nodes the save changed, each whole; none when it changed none", () => {
    const many: DiagramFile = {
      ...diagram,
      nodes: [
        ...diagram.nodes,
        ...Array.from({ length: 2_000 }, (_, i) => ({
          ...diagram.nodes[1],
          id: `extra-${i}`,
          props: { messageType: `OrderRequest${"x".repeat(200)}` },
        })),
      ],
    };
    const c = new LiveController(many);
    c.setInputs({ ...emptyInputs(), props: { inventory: { replicas: 3 } } });
    const candidate = capacitySaveCandidate(many, null, c.getState().inputs);
    c.commitInputs(null, candidate.diagram);
    const commit = c.controlLog().at(-1);
    expect(commit?.op.kind).toBe("commit");
    if (commit?.op.kind !== "commit") return;
    expect(Object.keys(commit.op.props ?? {})).toEqual(["inventory"]);
    expect(commit.op.props?.inventory).toEqual(candidate.diagram.nodes.find((n) => n.id === "inventory")?.props);
    expect(JSON.stringify(commit).length).toBeLessThan(2_000);
    // A saved simulation's commit changes no node: no props at all.
    c.selectSimulation(steady);
    c.setInputs({ ...emptyInputs(), traffic: 2 });
    const saved = capacitySaveCandidate(candidate.diagram, steady, c.getState().inputs);
    c.commitInputs(saved.saved, saved.diagram);
    const second = c.controlLog().at(-1);
    expect(second?.op.kind === "commit" && second.op.props).toBeUndefined();
  });

  it("a host's seek past a pausing note: the follower passes it too, live and as a late joiner", () => {
    const { room, host, driver, w } = hostAndGuest(noted, 0);
    framesUntil(host, [w], () => !!host.runNow?.waiting && !!w.controller.runNow?.waiting);
    host.seek(25_000);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(w.controller) >= 2_500);
    sameAfterPause(host, w);
    const late = watcher(room, "late");
    framesUntil(host, [late], () => late.follower.phase === "following" && tickOf(late.controller) >= 2_500);
    sameAfterPause(host, late);
    driver.dispose();
  });

  it("a seek back past a diagram edit: shared afresh, so a late joiner lands on the host's state", () => {
    const { room, host, driver, w } = hostAndGuest(steady, 1_000);
    room.doc = withNodeProps(room.doc, "inventory", { replicas: 5 });
    host.updateDiagram(room.doc);
    framesUntil(host, [w], () => tickOf(host) >= 1_200);
    const before = driver.runId;
    host.seek(5_000);
    expect(driver.runId).not.toBe(before);
    framesUntil(host, [w], () => w.follower.phase === "following" && tickOf(host) >= 700);
    sameAfterPause(host, w);
    const late = watcher(room, "late");
    framesUntil(host, [late], () => late.follower.phase === "following" && tickOf(host) >= 900);
    sameAfterPause(host, late);
    expect(late.controller.effectiveProps("inventory").replicas).toBe(5);
    expect(late.status.some((s) => s.phase === "cant-follow")).toBe(false);
    driver.dispose();
  });

  it("catch-up yields while applying same-tick operations, and disposal cancels the rest", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    for (let i = 0; i < 60; i++) host.setNodeStatus("payments", i % 2 ? "up" : "down");
    const driver = new LiveDriver(room.channel("host"), session(host), () => {}, undefined, timers);
    let now = 0;
    const clock: LiveTimers = { ...timers, now: () => now };
    const late = watcher(room, "late", clock);
    const apply = late.controller.applyRemote.bind(late.controller);
    let calls = 0;
    late.controller.applyRemote = (entry) => {
      calls++;
      now += 3;
      apply(entry);
    };
    vi.advanceTimersToNextTimer();
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(Math.ceil(CATCH_UP_SLICE_MS / 3));
    expect(late.status.at(-1)?.phase).toBe("catching-up");
    const at = calls;
    late.follower.dispose();
    vi.advanceTimersByTime(1_000);
    expect(calls).toBe(at);
    driver.dispose();
  });

  it("a host on another protocol version is told apart before its start is read: reload, not ask again", () => {
    const room = new Room();
    const w = watcher(room, "guest");
    // An older page's start: no protocol version, no start props.
    const old = { t: "start", run: "old.1", start: { engine: "x", simulation: null, traffic: false, speed: 1 } };
    expect(parseMessage(old)).toEqual({ t: "incompatible", run: "old.1" });
    rawFromHost(room, old);
    expect(w.status.at(-1)).toMatchObject({ phase: "cant-follow", reason: "version" });
  });
});

describe("Hosts and requests: the driver role moves at a tick", () => {
  it("the host hands the run to a follower; the new driver changes a rate; the old host follows it by digest", () => {
    const room = new Room();
    const [H, G, O] = ["00aa00aa", "11bb11bb", "22cc22cc"];
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const hostDriver = new LiveDriver(room.channel(H), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const make = (name: string) => {
      const controller = new LiveController(diagram);
      const w: Watcher = { controller, status: [], local: 0, follower: undefined as unknown as LiveFollower };
      w.follower = new LiveFollower(
        room.channel(name),
        session(controller),
        H,
        (st) => w.status.push(st),
        () => w.local++,
        timers,
      );
      return w;
    };
    const guest = make(G);
    const other = make(O);
    const step = (driver: LiveController, followers: { c: LiveController; f: LiveFollower }[]) => {
      vi.advanceTimersByTime(16);
      driver.advance(16);
      for (const { c, f } of followers) c.advance(f.pace(16));
    };
    const pairs = () => [
      { c: guest.controller, f: guest.follower },
      { c: other.controller, f: other.follower },
    ];
    for (let i = 0; i < 2_000 && !(guest.follower.phase === "following" && host.tick >= 600); i++) step(host, pairs());
    expect(guest.follower.phase).toBe("following");
    // The host lets the guest drive: the run is handed over at the host's tick.
    const at = host.tick;
    const snapshot = hostDriver.handoff(G);
    expect(snapshot).toBeDefined();
    if (!snapshot) return;
    const hostStatus: FollowStatus[] = [];
    const hostFollower = new LiveFollower(
      room.channel(H),
      session(host),
      G,
      (st) => hostStatus.push(st),
      () => {},
      timers,
      snapshot,
    );
    expect(hostFollower.phase).toBe("following");
    expect(other.follower.driver).toBe(G);
    // The guest comes level with the handoff, then drives the same run on.
    let level: ReturnType<LiveFollower["levelWith"]>;
    for (let i = 0; i < 2_000 && !(level = guest.follower.levelWith(at, snapshot.seq)); i++) {
      vi.advanceTimersByTime(16);
      host.advance(hostFollower.pace(16));
      for (const { c, f } of pairs()) c.advance(f.pace(16));
    }
    expect(level).toBeDefined();
    expect(guest.controller.tick).toBe(at);
    guest.follower.dispose();
    const guestDriver = new LiveDriver(room.channel(G), session(guest.controller), () => {}, undefined, timers, level);
    expect(guestDriver.runId).toBe(snapshot.id);
    const followers = () => [
      { c: host, f: hostFollower },
      { c: other.controller, f: other.follower },
    ];
    for (let i = 0; i < 400; i++) step(guest.controller, followers());
    // The new driver changes an entry rate: the old host (and everyone) follows it, on its tick.
    guest.controller.setInputs({ ...emptyInputs(), rates: { shopper: 450 } });
    for (let i = 0; i < 2_000 && guest.controller.tick < at + 900; i++) step(guest.controller, followers());
    guest.controller.setPlaying(false);
    for (let i = 0; i < 2_000 && !(host.tick === guest.controller.tick && other.controller.tick === host.tick); i++)
      step(guest.controller, followers());
    expect(host.tick).toBe(guest.controller.tick);
    expect(digestOf(host)).toBe(digestOf(guest.controller));
    expect(digestOf(other.controller)).toBe(digestOf(guest.controller));
    expect(hostStatus.some((st) => st.phase === "cant-follow" || st.phase === "catching-up")).toBe(false);
    expect(other.status.some((st) => st.phase === "cant-follow")).toBe(false);
    guestDriver.dispose();
  });
});

describe("Hosts and requests: the silence of a handoff", () => {
  it.each([
    ["before the run's first slice", "none"],
    ["while it waits for another run than the one it has", "other"],
  ])("someone still joining follows the next driver: %s", (_when, has) => {
    const room = new Room();
    const [H, G, O] = ["00aa00aa", "11bb11bb", "22cc22cc"];
    const host = new LiveController(diagram);
    const driver = new LiveDriver(room.channel(H), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const next = watcher(room, G, timers, diagram, H);
    framesUntil(host, [next], () => next.follower.phase === "following" && host.tick > 100);
    let joining: Watcher | undefined;
    if (has === "other") {
      joining = watcher(room, O, timers, diagram, H);
      framesUntil(host, [next, joining], () => joining!.follower.phase === "following");
    }
    // Nothing reaches this person for a moment: they've asked, and have no run, or the one before.
    room.deaf = O;
    if (has === "other") host.restart();
    else joining = watcher(room, O, timers, diagram, H);
    const guest = joining!;
    host.setPlaying(true);
    for (let i = 0; i < 60; i++) frame(host, [next, guest]);
    framesUntil(host, [next], () => next.follower.phase === "following" && host.tick < 5_000);
    room.deaf = undefined;
    host.setPlaying(false);
    let level: ReturnType<LiveFollower["levelWith"]>;
    const snapshot = driver.handoff(G)!;
    expect(guest.follower.driver).toBe(G);
    framesUntil(host, [next], () => !!(level = next.follower.levelWith(host.tick, snapshot.seq)));
    next.follower.dispose();
    const second = new LiveDriver(room.channel(G), session(next.controller), () => {}, undefined, timers, level);
    next.controller.setPlaying(true);
    const there = () => guest.follower.phase === "following" && guest.follower.holds(second.runId!);
    framesUntil(next.controller, [guest], there, 1_000);
    second.dispose();
    guest.follower.dispose();
  });

  it("until the next driver's first beacon, followers wait as following, not as a dropped connection", () => {
    const room = new Room();
    const [H, G, O] = ["00aa00aa", "11bb11bb", "22cc22cc"];
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel(H), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    const c = new LiveController(diagram);
    const status: FollowStatus[] = [];
    const other = new LiveFollower(
      room.channel(O),
      session(c),
      H,
      (st) => status.push(st),
      () => {},
      timers,
    );
    for (let i = 0; i < 2_000 && !(other.phase === "following" && host.tick >= 300); i++) {
      vi.advanceTimersByTime(16);
      host.advance(16);
      c.advance(other.pace(16));
    }
    driver.handoff(G);
    // Five seconds with no driver (the next one still coming level): following, held.
    for (let i = 0; i < 300; i++) {
      vi.advanceTimersByTime(16);
      c.advance(other.pace(16));
    }
    expect(other.phase).toBe("following");
    expect(status.some((st) => st.phase === "host-dropped")).toBe(false);
    expect(other.driver).toBe(G);
    other.dispose();
  });
});

describe("Hosts and requests: a handoff mid-replay", () => {
  it("waits for the driver's Inputs replay: its tick is the ops' again before the run is handed over", () => {
    const room = new Room();
    const host = new LiveController(diagram);
    host.selectSimulation(steady);
    const driver = new LiveDriver(room.channel("00aa00aa"), session(host), () => {}, undefined, timers);
    host.setPlaying(true);
    for (let i = 0; i < 300; i++) frame(host, []);
    expect(driver.ready).toBe(true);
    // An entry rate: the run is rebuilt and replayed to this moment, in slices.
    host.setInputs({ ...emptyInputs(), rates: { shopper: 450 } });
    expect(driver.ready).toBe(false);
    for (let i = 0; i < 400 && !driver.ready; i++) frame(host, []);
    expect(driver.ready).toBe(true);
    const last = host.controlLog().at(-1);
    expect(host.tick).toBeGreaterThanOrEqual(last?.tick ?? 0);
    driver.dispose();
  });
});

describe("the host's view, for followers who choose to follow it", () => {
  it("is the host's centre and zoom, placed in the follower's own pane", () => {
    const host = viewOf([100, 50, 2], { width: 1000, height: 600 });
    expect(host).toEqual({ x: 200, y: 125, zoom: 2 });
    const follower = followViewport(host, { width: 500, height: 400 });
    // The same flow point sits at the follower's centre, at the same zoom.
    expect((250 - follower.x) / follower.zoom).toBe(200);
    expect((200 - follower.y) / follower.zoom).toBe(125);
    expect(follower.zoom).toBe(2);
  });
});
