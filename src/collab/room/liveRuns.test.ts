import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile, Simulation } from "../../model/types";
import { LiveController } from "../../live/controller";
import { emptyInputs } from "../../live/playbackInputs";
import type { WatchedSession } from "../../live/watchBridge";
import { snapshotDigest } from "../../sim/digest";
import { mulberry32 } from "../../sim/rng";
import { loadScaling } from "../../sim/scalingBridge";
import { line, node, savedWorld } from "../../test/additionWorlds";
import { encodeMessage, LiveDecoder, parseMessage } from "./liveWire";
import {
  HANDOFF_MS,
  LiveDriver,
  LiveFollower,
  runOrigin,
  type LiveChannel,
  type LiveMessage,
  type LiveTimers,
} from "./liveShare";

// A shared run over a room that loses, repeats and delays messages: whoever says that they follow is where the host is, and
// in the same state.

beforeAll(() => loadScaling());
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const digest = (c: LiveController) => {
  const { snapshot, draws } = c.digestInputs();
  return snapshotDigest(snapshot, draws);
};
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

/** When a message comes, in ms from now: once, more often, or never. */
type Net = (to: string, message: LiveMessage) => number[];

class Room {
  private members = new Map<string, { hear: (from: string, m: LiveMessage) => void; decoder: LiveDecoder }>();
  constructor(public net: Net) {}
  channel(me: string): LiveChannel {
    let id = 0;
    const hears = new Set<Parameters<LiveChannel["onMessage"]>[0]>();
    this.members.set(me, {
      hear: (from, m) => [...hears].forEach((hear) => hear(from, from, m)),
      decoder: new LiveDecoder(() => Date.now()),
    });
    return {
      send: (message, to) => {
        const parts = encodeMessage(message, ++id);
        if (!parts) return "too-large";
        for (const other of this.members.keys()) {
          if (other === me || (to && to !== other)) continue;
          for (const ms of this.net(other, message))
            setTimeout(() => {
              const { hear, decoder } = this.members.get(other)!;
              for (const part of parts) {
                const whole = decoder.push(me, part);
                if (whole) hear(me, whole);
              }
            }, ms);
        }
        return "sent";
      },
      onMessage: (hear) => {
        hears.add(hear);
        return () => hears.delete(hear);
      },
    };
  }
}

interface Peer {
  name: string;
  c: LiveController;
  follower?: LiveFollower;
  driver?: LiveDriver;
}

class Share {
  readonly room: Room;
  readonly peers: Peer[] = [];
  host!: Peer;
  constructor(
    public doc: DiagramFile,
    net: Net,
  ) {
    this.room = new Room(net);
  }
  peer(name: string): Peer {
    const peer = { name, c: new LiveController(this.doc, { replayDelayMs: 0 }) };
    this.peers.push(peer);
    return peer;
  }
  private session = ({ c }: Peer) => ({ controller: c, getDiagram: () => this.doc }) as unknown as WatchedSession;
  drive(peer: Peer, adopt?: ConstructorParameters<typeof LiveDriver>[5]) {
    this.host = peer;
    if (!adopt && !runOrigin(peer.c)) {
      // As ./watch.ts: a run that can't be told from its start starts over at the same moment.
      const at = peer.c.tick * 10;
      peer.c.restart();
      if (peer.c.runNow) peer.c.seek(at);
    }
    const channel = this.room.channel(peer.name);
    peer.driver = new LiveDriver(channel, this.session(peer), () => {}, undefined, timers, adopt);
  }
  follow(peer: Peer, adopt?: ConstructorParameters<typeof LiveFollower>[6]) {
    const channel = this.room.channel(peer.name);
    const nothing = () => {};
    peer.follower = new LiveFollower(channel, this.session(peer), this.host.name, nothing, nothing, timers, adopt);
  }
  edit(id: string, props: object) {
    const nodes = this.doc.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n));
    this.doc = { ...this.doc, nodes };
    this.host.c.as("sync", () => this.host.c.updateDiagram(this.doc));
  }
  /** Somebody else drives on, as ./watch.ts does it: at once for the last driver, and once the next one is level. */
  hand(next: Peer) {
    const was = this.host;
    if (!was.driver!.ready || next.follower!.phase !== "following" || !next.follower!.holds(was.driver!.runId ?? ""))
      return;
    const snapshot = was.driver!.handoff(next.name)!;
    const { tick } = was.c;
    was.driver = undefined;
    this.host = next;
    this.follow(was, snapshot);
    const level = () =>
      next.follower!.driver === next.name ? next.follower!.levelWith(tick, snapshot.seq) : undefined;
    for (let t = 0; t < HANDOFF_MS && !level(); t += 10) this.frame();
    const adopt = level();
    next.follower!.dispose();
    next.follower = undefined;
    this.drive(next, adopt);
  }
  frame() {
    vi.advanceTimersByTime(10);
    if (this.host.driver) this.host.c.advance(10);
    for (const { c, follower } of this.peers) if (follower) c.advance(follower.pace(10));
  }
  frames(ms: number) {
    for (let t = 0; t < ms; t += 10) this.frame();
  }
  /** The run stands still, or is over: everybody comes to where it is, and is in the same state. */
  compare(said: string) {
    const guests = this.peers.filter((p) => p.follower);
    const { c } = this.host;
    const there = (p: Peer) => p.follower!.phase === "following" && p.c.tick === c.tick && !p.c.isPlaying;
    for (let i = 0; i < 6000 && !guests.every(there); i++) this.frame();
    this.frames(1500);
    for (const peer of guests)
      expect([peer.name, peer.follower!.phase, peer.c.tick, digest(peer.c)], said).toEqual([
        peer.name,
        "following",
        c.tick,
        digest(c),
      ]);
  }
  end() {
    for (const { driver, follower } of this.peers) (driver ?? follower)?.dispose();
  }
}

const shop = {
  format: "diagrams/v1",
  title: "Shop",
  nodes: [node("src", "client.user", { ratePerSec: 20 }), node("api", "service.dotnet"), node("db", "postgres")],
  edges: [line("src", "api"), line("api", "db", "sync")],
} as DiagramFile;
const rush = {
  id: "s",
  title: "Rush",
  durationMs: 60_000,
  traffic: [{ id: "a", node: "src", shape: { kind: "constant", ratePerSec: 30, durationMs: 60_000 } }],
} as unknown as Simulation;
const soon: Net = () => [50];
/** Two people, three seconds into a run. */
const shared = (sim = rush) => {
  const share = new Share(shop, soon);
  const [a, b] = [share.peer("aa00aa00"), share.peer("bb00bb00")];
  a.c.selectSimulation(sim);
  share.drive(a);
  share.follow(b);
  a.c.setPlaying(true);
  share.frames(3000);
  return { share, a, b };
};
/** As a copy of the app from before that says it. */
const older = (m: LiveMessage) => {
  if (m.t === "beacon") delete m.seq;
  if (m.t === "log") delete m.count;
};

describe("a shared run in a room that loses, repeats and delays messages", () => {
  it.each(["this version", "an older one"])(
    "plays on after a beacon from its pause that comes late (%s)",
    (version) => {
      const { share, a, b } = shared({ ...rush, durationMs: 12_500 });
      a.c.setPlaying(false);
      share.frames(900);
      // The pause's last beacon comes after Play, while the guest still stands where it paused.
      let late = 0;
      share.room.net = (_, m) => {
        if (version !== "this version") older(m);
        return [m.t === "beacon" && !m.on ? (late++, 250) : 50];
      };
      share.frames(120);
      expect(late).toBe(1);
      a.c.setPlaying(true);
      share.frames(3000);
      expect(b.c.isPlaying).toBe(true);
      share.frames(12_000);
      expect(a.c.runNow!.done).toBe(true);
      share.compare(version);
      share.end();
    },
  );

  it("notices an op that got lost, whatever it is, while the run stands still and after its end", () => {
    const acts: [string, (share: Share, c: LiveController) => void][] = [
      ["patch", (share) => share.edit("db", { latencyMs: 90 })],
      ["status", (_, c) => c.setNodeStatus("db", "down")],
      ["fault", (_, c) => c.setFault({ kind: "slow", node: "db", factor: 5 })],
      ["inject", (_, c) => c.inject("api", 20)],
      ["injectSources", (_, c) => c.injectAtSources(10)],
      ["inputs", (_, c) => c.setInputs({ ...emptyInputs(), capacity: 2 })],
      ["traffic", (_, c) => c.setTraffic(false)],
      ["seek", (_, c) => c.seek(1000)],
    ];
    for (const [kind, act] of acts)
      for (const where of ["paused", "before the end"]) {
        const said = `${kind}, ${where}`;
        const { share, a } = shared();
        if (where !== "paused") a.c.seek(59_900);
        a.c.setPlaying(false);
        share.compare(said);
        let lost = 0;
        share.room.net = (_, m) => (m.t === "op" && m.entry.op.kind === kind && !lost++ ? [] : [50]);
        act(share, a.c);
        if (where !== "paused") a.c.setPlaying(true);
        // Nothing else is done. The run ends by itself.
        share.frames(8000);
        if (kind === "seek") a.c.setPlaying(false);
        expect(lost, said).toBe(1);
        share.compare(said);
        share.end();
      }
  });

  it("asks again when a slice of the run's log got lost, wherever it was", () => {
    for (const slice of [0, 1, 2, 3, 4, 5]) {
      const { share, a } = shared();
      a.c.setNodeStatus("db", "down");
      for (let i = 0; i < 900; i++) a.c.inject("api", 1);
      share.frames(1000);
      let n = 0;
      share.room.net = (_, m) => (m.t === "log" && n++ === slice ? [] : [50]);
      const late = share.peer("cc00cc00");
      share.follow(late);
      share.frames(6000);
      // Six slices, and all of them again.
      expect(n, `${slice}`).toBe(12);
      a.c.setPlaying(false);
      share.compare(`${slice}`);
      expect(late.c.snapshot().nodes.db.status).toBe("down");
      share.end();
    }
  });

  it.each(["lost", "twice, the second time after the run came back"])("goes on with a handoff that comes %s", (how) => {
    const { share, a, b } = shared();
    const late = share.peer("cc00cc00");
    share.follow(late);
    share.frames(3000);
    share.room.net = (to, m) => (m.t !== "handoff" ? [50] : how !== "lost" ? [50, 2000] : to === late.name ? [] : [50]);
    share.hand(b);
    share.frames(500);
    if (how !== "lost") share.hand(a);
    share.room.net = soon;
    share.frames(8000);
    share.host.c.setPlaying(false);
    share.compare(how);
    share.end();
  });

  it("understands copies of the app from before, and is understood by them", () => {
    const clock = { tick: 5, playing: true, speed: 1, on: true };
    const said = { t: "log", run: "r", entries: [], done: true, clock };
    for (const m of [{ t: "beacon", run: "r", ...clock }, said]) expect(parseMessage(m)).toEqual(m);
    for (const bad of [-1, 1.5, "1", null]) {
      expect(parseMessage({ t: "beacon", run: "r", seq: bad, ...clock })).toBeUndefined();
      expect(parseMessage({ ...said, count: bad })).toBeUndefined();
    }
    const { share, a } = shared();
    share.room.net = (_, m) => (older(m), [50]);
    share.follow(share.peer("cc00cc00"));
    a.c.setNodeStatus("db", "down");
    share.frames(4000);
    a.c.setPlaying(false);
    share.compare("");
    share.end();
  });

  const worlds = Array.from({ length: 12 }, (_, i) => savedWorld(i + 1));
  it.each(worlds.flatMap((w) => ["near", "far", "lossy"].map((net) => ({ w, net, seed: w.seed }))))(
    "ends the same for everybody, whatever they do (seed $seed, $net)",
    ({ w, net, seed }) => {
      const random = mulberry32(seed * 101 + net.length);
      const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)];
      let calm = false;
      const last = new Map<string, number>();
      const share = new Share(w.diagram, (to) => {
        if (calm) return [20];
        if (net === "lossy" && random() < 0.03) return [];
        // In their order, soon enough to be there in time, or not. What comes a second time comes at any moment.
        const at = Math.max(last.get(to) ?? 0, Date.now() + random() * (net === "far" ? 1500 : 400));
        last.set(to, at);
        const ms = at - Date.now();
        return net === "lossy" && random() < 0.1 ? [ms, ms + random() * 2000] : [ms];
      });
      const free = random() < 0.3;
      const [a, b] = [share.peer("aa00aa00"), share.peer("bb00bb00")];
      if (free) a.c.setTraffic(true);
      else a.c.selectSimulation(w.simulation);
      share.drive(a);
      share.follow(b);
      a.c.setPlaying(true);
      const said: string[] = [w.said, free ? "free play" : ""];
      const play = (ms: number) => {
        for (let t = 0; t < ms; t += 10) {
          if (share.host.c.runNow?.waiting && random() < 0.1) share.host.c.resume();
          share.frame();
        }
      };
      play(w.at);
      for (let i = 0; i < 14; i++) {
        const host = share.host.c;
        const what = pick(["play", "pause", "edit", "act", "act", "seek", "inputs", "late", "leave", "hand", "hand"]);
        const of = pick(["busy", "db"]);
        said.push(`${host.tick * 10} ${what}`);
        if (what === "pause") host.setPlaying(!host.isPlaying);
        else if (what === "edit") share.edit(of, { latencyMs: pick([20, 90, 300]) });
        else if (what === "act")
          pick([
            () => host.setNodeStatus(of, pick(["up", "paused"])),
            () => host.setFault({ kind: "slow", node: of, factor: pick([1, 5]) }),
            () => host.inject("bus", 20, { spreadMs: 200 }),
            () => host.injectAtSources(10),
            () => host.setTraffic(random() < 0.5),
          ])();
        else if (what === "seek" && !free) {
          host.seek(Math.round(random() * host.tick * 1.2) * 10);
          if (random() < 0.8) host.setPlaying(true);
        } else if (what === "inputs")
          host.setInputs({ ...emptyInputs(), ...pick([{ capacity: 2 }, { traffic: 2 }, { props: { [of]: { latencyMs: 60 } } }, {}]) }); // prettier-ignore
        else if (what === "late" && share.peers.length < 3) share.follow(share.peer("cc00cc00"));
        else if (what === "leave") {
          const gone = pick(share.peers.filter((p) => p.follower));
          gone.follower!.dispose();
          gone.follower = undefined;
          play(500);
          share.follow(gone);
        } else if (what === "hand") {
          const guests = share.peers.filter((p) => p.follower);
          // Who joins while a handover waits can give up before it ends (docs/backlog/2027-01-01-shared-run-handoff.md).
          if (guests.every((p) => p.follower!.phase === "following")) share.hand(pick(guests));
        }
        play(pick([30, 400, 1500]));
      }
      calm = true;
      share.frames(4000);
      share.host.c.setPlaying(false);
      share.compare(said.join("\n"));
      share.end();
    },
  );
});
