import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile, Simulation } from "../../model/types";
import { LiveController } from "../../live/controller";
import type { LiveOp } from "../../live/controlLog";
import { emptyInputs } from "../../live/playbackInputs";
import type { WatchedSession } from "../../live/watchBridge";
import { snapshotDigest } from "../../sim/digest";
import { mulberry32 } from "../../sim/rng";
import { loadScaling } from "../../sim/scalingBridge";
import { line, node, savedWorld, whole, type SavedWorld } from "../../test/additionWorlds";
import { encodeMessage, LiveDecoder, parseMessage, parseOp } from "./liveWire";
import { LiveDriver, LiveFollower, runOrigin, type LiveChannel, type LiveMessage, type LiveTimers } from "./liveShare";

// A consumer that is added to a shared run joins it for everybody. Random designs, with guests whose messages and whose
// document come late, twice, in another order or not at all: where a guest follows, it shows a state that the host's run
// had at that moment, and in the end it has the host's own.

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

interface Net {
  /** How long a message takes, or undefined: it's lost. */
  delay: (to: string) => number | undefined;
  /** It comes twice. */
  twice?: () => boolean;
}

class Room {
  private members = new Map<string, { hear: (from: string, m: LiveMessage) => void; decoder: LiveDecoder }>();
  sent: LiveMessage[] = [];
  constructor(private readonly net: Net) {}
  channel(me: string): LiveChannel {
    let id = 0;
    const hears = new Set<Parameters<LiveChannel["onMessage"]>[0]>();
    const member = {
      hear: (from: string, m: LiveMessage) => [...hears].forEach((hear) => hear(from, from, m)),
      decoder: new LiveDecoder(() => Date.now()),
    };
    this.members.set(me, member);
    return {
      send: (message, to) => {
        const parts = encodeMessage(message, ++id);
        if (!parts) return "too-large";
        this.sent.push(message);
        for (const other of this.members.keys()) {
          if (other === me || (to && to !== other)) continue;
          for (let n = this.net.twice?.() ? 2 : 1; n; n--) {
            const ms = this.net.delay(other);
            if (ms === undefined) continue;
            setTimeout(() => {
              const { hear, decoder } = this.members.get(other)!;
              for (const part of parts) {
                const whole = decoder.push(me, part);
                if (whole) hear(me, whole);
              }
            }, ms);
          }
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

const session = (controller: LiveController, getDiagram: () => DiagramFile) =>
  ({ controller, getDiagram }) as unknown as WatchedSession;

interface Peer {
  name: string;
  c: LiveController;
  /** The document as it has reached this person, and how many edits it has. */
  doc: DiagramFile;
  edits: number;
  follower?: LiveFollower;
  driver?: LiveDriver;
}

class Share {
  readonly room: Room;
  readonly peers: Peer[] = [];
  host!: Peer;
  /** Every state that a host's run had at a tick. */
  readonly had = new Map<number, Set<number>>();
  /** The ticks where its run as it is now was seen. A seek or a new run passes others unseen. */
  readonly seen = new Set<number>();
  private edits = 0;
  private was?: { c: LiveController; generation: number; tick: number };
  constructor(
    public doc: DiagramFile,
    readonly net: Net & { doc: () => number },
  ) {
    this.room = new Room(net);
  }
  peer(name: string): Peer {
    const peer = { name, c: new LiveController(this.doc, { replayDelayMs: 0 }), doc: this.doc, edits: this.edits };
    this.peers.push(peer);
    return peer;
  }
  drive(peer: Peer, adopt?: ConstructorParameters<typeof LiveDriver>[5]) {
    this.host = peer;
    const run = session(peer.c, () => peer.doc);
    if (!adopt && !runOrigin(peer.c)) {
      // As ./watch.ts: a run that can't be told from its start starts over at the same moment.
      const at = peer.c.tick * 10;
      peer.c.restart();
      if (peer.c.runNow) peer.c.seek(at);
    }
    peer.driver = new LiveDriver(this.room.channel(peer.name), run, () => {}, undefined, timers, adopt);
  }
  follow(peer: Peer, adopt?: ConstructorParameters<typeof LiveFollower>[6]) {
    const [channel, run] = [this.room.channel(peer.name), session(peer.c, () => peer.doc)];
    peer.follower = new LiveFollower(channel, run, this.host.name, () => {}, () => {}, timers, adopt); // prettier-ignore
  }
  /** The document changes: at once where somebody edits it, later at the others. Only the host's run takes it. */
  edit(doc: DiagramFile) {
    this.doc = doc;
    const edits = ++this.edits;
    for (const peer of this.peers) {
      // Two edits in any order come to the same document.
      const has = () => edits > peer.edits && Object.assign(peer, { doc, edits });
      if (peer === this.host) has();
      else setTimeout(has, this.net.doc());
    }
    return this.host.c.as("sync", () => this.host.c.updateDiagram(doc));
  }
  take(peer: Peer) {
    Object.assign(peer, { doc: this.doc, edits: this.edits });
  }
  note() {
    const { c } = this.host;
    if (c.busy) return;
    const { generation } = c.getState();
    const { was } = this;
    if (c !== was?.c || generation !== was.generation || c.tick < was.tick) this.seen.clear();
    this.was = { c, generation, tick: c.tick };
    this.seen.add(c.tick);
    const had = this.had.get(c.tick) ?? new Set();
    this.had.set(c.tick, had.add(digest(c)));
  }
  frame(see?: (peer: Peer) => void) {
    vi.advanceTimersByTime(10);
    this.host.c.advance(10);
    this.note();
    for (const peer of this.peers) {
      if (!peer.follower) continue;
      peer.c.advance(peer.follower.pace(10));
      see?.(peer);
    }
  }
  frames(ms: number, see?: (peer: Peer) => void) {
    for (let t = 0; t < ms; t += 10) this.frame(see);
  }
  /** The host pauses, and everybody comes to where it is. */
  settled(said: string) {
    this.host.c.setPlaying(false);
    const there = (p: Peer) => p.follower!.phase === "following" && p.c.tick === this.host.c.tick && !p.c.isPlaying;
    const guests = this.peers.filter((p) => p.follower);
    for (let i = 0; i < 6000 && !guests.every(there); i++) this.frame();
    this.frames(1500);
    for (const peer of guests) {
      const { phase } = peer.follower!;
      expect([peer.name, phase, peer.c.tick, digest(peer.c)], said).toEqual([
        peer.name,
        "following",
        this.host.c.tick,
        digest(this.host.c),
      ]);
      expect(peer.c.hasJoins, said).toBe(this.host.c.hasJoins);
      expect(peer.c.joinOf("added"), said).toEqual(this.host.c.joinOf("added"));
    }
  }
  end() {
    for (const { driver, follower } of this.peers) (driver ?? follower)?.dispose();
  }
}

const seeds = Array.from({ length: 16 }, (_, i) => i + 1);
/** What is added is checked as part of a whole diagram: without a planning revision that has the first format. */
const valid = ({ diagram: d, ...w }: SavedWorld): SavedWorld => ({
  ...w,
  diagram: d.planning ? d : { ...d, format: "diagrams/v1" },
});
const worlds = seeds.map((seed) => valid(savedWorld(seed))).filter((w) => w.joins);
const patched = (d: DiagramFile, id: string, props: object): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});
const without = (d: DiagramFile): DiagramFile => ({
  ...d,
  nodes: d.nodes.filter((n) => n.id !== "added"),
  edges: d.edges.filter((e) => e.from !== "added" && e.to !== "added"),
});
const withAdded = (d: DiagramFile, w: SavedWorld): DiagramFile => whole({ diagram: d, added: w.added });

describe("a consumer that is added to a shared run", () => {
  it.each(worlds.flatMap((w) => ["near", "far", "lossy"].map((net) => ({ w, net, seed: w.seed }))))(
    "is in everybody's run as in the host's (seed $seed, $net)",
    ({ w, net, seed }) => {
      const random = mulberry32(seed * 101 + net.length);
      const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)];
      let calm = false;
      const last = new Map<string, number>();
      const share = new Share(w.diagram, {
        delay: (to) => {
          if (calm) return 20;
          // In any order, and one in thirty never.
          if (net === "lossy") return random() < 0.03 ? undefined : random() * 300;
          // In their order, as the room sends them: soon enough to be there in time, or not.
          const at = Math.max(last.get(to) ?? 0, Date.now() + random() * (net === "near" ? 400 : 1500));
          last.set(to, at);
          return at - Date.now();
        },
        twice: () => net === "lossy" && !calm && random() < 0.1,
        doc: () => pick([0, 100, 3000]),
      });
      const free = random() < 0.3;
      const [a, b] = [share.peer("aa00aa00"), share.peer("bb00bb00")];
      const { c } = a;
      if (free) c.setTraffic(true);
      else c.selectSimulation(w.simulation);
      share.drive(a);
      share.follow(b);
      c.setPlaying(true);
      const said: string[] = [w.said, free ? "free play" : ""];
      const text = () => said.join("\n");
      // Nothing but the host's own run on anybody's screen.
      const see = (peer: Peer) => {
        if (net !== "near" || peer.follower!.phase !== "following" || peer.c.busy) return;
        const { seen, had } = share;
        // One that's still on the run before the host's has nothing to compare with.
        if (!peer.follower!.holds(share.host.driver!.runId ?? "")) return;
        if (seen.has(peer.c.tick))
          expect(had.get(peer.c.tick)!.has(digest(peer.c)), `${text()}\n${peer.name} at ${peer.c.tick}`).toBe(true);
      };
      const play = (ms: number) => {
        for (let t = 0; t < ms; t += 10) {
          if (share.host.c.runNow?.waiting && random() < 0.1) {
            share.host.c.resume();
            share.note();
          }
          share.frame(see);
        }
      };
      play(w.at);
      for (let i = 0; i < 14; i++) {
        const host = share.host.c;
        const there = share.doc.nodes.some((n) => n.id === "added");
        const what = i ? pick(["play", "play", "add", "add", "edit", "act", "seek", "inputs", "late", "leave", "hand", "undo", "name"]) : "add"; // prettier-ignore
        said.push(`${host.tick * 10} ${what}`);
        if (what === "add" && !there) {
          // Now and then with a setting of another one, in one change of the document.
          const doc = withAdded(share.doc, w);
          const both = i > 0 && random() < 0.3;
          said.push(both ? "both" : "", share.edit(both ? patched(doc, pick(["busy", "db"]), { latencyMs: 70 }) : doc));
        } else if (what === "undo" && there && random() < 0.5) said.push(share.edit(without(share.doc)));
        else if (what === "edit") {
          const of = pick(there ? ["added", "busy"] : ["busy", "db"]);
          said.push(share.edit(patched(share.doc, of, { latencyMs: pick([20, 90, 300]) })));
        } else if (what === "name" && there) {
          const label = pick(["Mailer", "added", "Order mailer"]);
          said.push(
            share.edit({ ...share.doc, nodes: share.doc.nodes.map((n) => (n.id === "added" ? { ...n, label } : n)) }),
          );
        } else if (what === "act") {
          const of = pick(there ? ["added", "busy"] : ["busy", "db"]);
          pick([
            () => host.setNodeStatus(of, pick(["up", "paused"])),
            () => host.setFault({ kind: "slow", node: of, factor: pick([1, 5]) }),
            () => host.inject("bus", 20, { spreadMs: 200 }),
            () => host.injectAtSources(10),
            () => host.setTraffic(random() < 0.5),
          ])();
        } else if (what === "seek" && !free) {
          const to = Math.round(random() * host.tick * 1.2) * 10;
          said.push(`to ${to}`);
          host.seek(to);
          if (random() < 0.8) host.setPlaying(true);
        } else if (what === "inputs") host.setInputs({ ...emptyInputs(), capacity: pick([1, 2]) });
        else if (what === "late" && share.peers.length < 3) share.follow(share.peer("cc00cc00"));
        else if (what === "leave") {
          const gone = pick(share.peers.filter((p) => p.follower));
          gone.follower!.dispose();
          gone.follower = undefined;
          play(500);
          share.follow(gone);
        } else if (what === "hand") {
          // To somebody who is level with the run: as ./watch.ts does it.
          const was = share.host;
          const next = share.peers.find((p) => p.follower)!;
          host.setPlaying(false);
          for (let t = 0; t < 300 && !next.follower!.levelWith(host.tick, 0); t++) share.frame(see);
          const snapshot =
            was.driver!.ready && next.follower!.levelWith(host.tick, 0) && was.driver!.handoff(next.name);
          if (snapshot) {
            // The next one drives once the handoff has reached them, with a run of their own if an op got lost.
            share.frames(net === "near" ? 400 : 1500, see);
            const level = next.follower!.levelWith(host.tick, snapshot.seq);
            was.driver = undefined;
            next.follower!.dispose();
            next.follower = undefined;
            share.drive(next, level);
            share.follow(was, snapshot);
            // What the document has by now.
            share.take(next);
            next.c.as("sync", () => next.c.updateDiagram(next.doc));
            said.push(`to ${next.name}`);
          }
          share.host.c.setPlaying(true);
        }
        share.note();
        play(pick([30, 400, 1500]));
      }
      calm = true;
      share.frames(4000);
      // One who lost the run for good (a few drifts in a row) watches on their own, and says so.
      if (net === "near") share.settled(text());
      else {
        for (const peer of share.peers.filter((p) => p.follower)) {
          peer.follower!.dispose();
          share.follow(peer);
        }
        share.settled(text());
      }
      share.end();
    },
  );
});

describe("what a room sends of an addition", () => {
  const shop = {
    format: "diagrams/v2",
    title: "Shop",
    planning: { revision: "p4-w4" },
    nodes: [node("src", "client.user", { ratePerSec: 20 }), node("bus", "kafka.topic"), node("db", "postgres")],
    edges: [line("src", "bus")],
  } as DiagramFile;
  const added = {
    nodes: [node("worker", "service.dotnet", { concurrency: 5, latencyMs: 100 })],
    edges: [line("bus", "worker"), line("worker", "db", "sync")],
  };
  const op = { kind: "extend", ...added } as LiveOp;
  const sim = {
    id: "s",
    title: "Rush",
    durationMs: 60_000,
    traffic: [{ id: "a", node: "src", shape: { kind: "constant", ratePerSec: 30, durationMs: 60_000 } }],
  } as unknown as Simulation;
  const shared = (simulation: Simulation | null = sim) => {
    const share = new Share(shop, { delay: () => 50, doc: () => 100 });
    const [a, b] = [share.peer("aa00aa00"), share.peer("bb00bb00")];
    if (simulation) a.c.selectSimulation(simulation);
    else a.c.setTraffic(true);
    share.drive(a);
    share.follow(b);
    a.c.setPlaying(true);
    share.frames(3000);
    return { share, a, b };
  };

  it("joins without a restart, whether the document or the run comes first, also for somebody who comes later", () => {
    for (const simulation of [sim, null])
      for (const doc of [0, 20_000]) {
        const { share, a, b } = shared(simulation);
        share.net.doc = () => doc;
        const { runId } = a.driver!;
        expect(share.edit(whole({ diagram: shop, added }))).toBe("joined");
        share.frames(3000);
        const late = share.peer("cc00cc00");
        share.follow(late);
        share.frames(2000);
        expect(a.driver!.runId).toBe(runId);
        expect([b, late].map(({ c }) => c.joinOf("worker"))).toEqual(Array(2).fill({ atMs: 3000, waits: false }));
        expect(late.c.snapshot().nodes.worker.processed).toBeGreaterThan(20);
        share.settled("");
        expect(share.room.sent.filter((m) => m.t === "start").length).toBe(3);
        share.end();
      }
  });

  it("waits for the document when a new run has more than it, and then follows", () => {
    const { share, b } = shared();
    share.net.doc = () => 6000;
    const nodes = [...added.nodes, node("second", "service.dotnet")];
    const both = { nodes, edges: [...added.edges, line("bus", "second")] };
    expect(share.edit(whole({ diagram: shop, added: both }))).toBe("reloaded");
    share.frames(3000);
    const has = () => b.c.currentDiagram.nodes.some((n) => n.id === "second");
    expect([b.follower!.phase, has()]).toEqual(["joining", false]);
    share.settled("");
    expect(has()).toBe(true);
    share.end();
  });

  it("has it from the start once the host goes back to before it, for everybody", () => {
    const { share, a, b } = shared();
    share.edit(whole({ diagram: shop, added }));
    share.frames(3000);
    a.c.seek(5000);
    share.settled("after it");
    expect(a.c.joinOf("worker")).toEqual({ atMs: 3000, waits: false });
    a.c.seek(2000);
    share.settled("before it");
    expect([a, b].map(({ c }) => [c.hasJoins, c.inRun("worker")])).toEqual(Array(2).fill([false, true]));
    expect(b.c.snapshot().nodes.worker.processed).toBeGreaterThan(5);
    a.c.seek(9000);
    share.settled("and on");
    share.end();
  });

  it("takes a well-formed one, and no other", () => {
    const wire = (v: unknown) => parseOp(JSON.parse(JSON.stringify(v)));
    expect(wire(op)).toEqual(JSON.parse(JSON.stringify(op)));
    const [worker] = added.nodes;
    const [edge] = added.edges;
    const many = <T>(of: T, n: number) => Array.from({ length: n }, () => of);
    let deep: unknown = 1;
    for (let i = 0; i < 12; i++) deep = { deep };
    for (const bad of [
      {},
      { nodes: [], edges: [edge] },
      { nodes: [worker], edges: [] },
      { nodes: { 0: worker }, edges: [edge] },
      { nodes: [null], edges: [edge] },
      { nodes: many(worker, 101), edges: [edge] },
      { nodes: [worker], edges: many(edge, 101) },
      { nodes: [{ ...worker, id: "" }], edges: [edge] },
      { nodes: [{ ...worker, id: "x".repeat(300) }], edges: [edge] },
      { nodes: [{ ...worker, stencil: "no.such" }], edges: [edge] },
      { nodes: [{ ...worker, stencil: undefined }], edges: [edge] },
      { nodes: [{ ...worker, props: { deep } }], edges: [edge] },
      { nodes: [{ ...worker, label: "x".repeat(20_000) }], edges: [edge] },
      { nodes: [worker], edges: [{ ...edge, to: 5 }] },
    ]) {
      expect(wire({ kind: "extend", ...bad }), JSON.stringify(bad).slice(0, 200)).toBeUndefined();
      const entry = { seq: 1, tick: 5, op: { kind: "extend", ...bad } };
      expect(parseMessage({ t: "op", run: "r", entry })).toBeUndefined();
    }
  });

  it("never leaves a guest beside the host's run with one it can't have: that guest stops following, and nothing breaks", () => {
    const [worker] = added.nodes;
    for (const bad of [
      { nodes: [{ ...worker, id: "db" }], edges: added.edges },
      { nodes: [worker, worker], edges: added.edges },
      { nodes: [{ ...worker, x: "left" }], edges: added.edges },
      { nodes: [{ ...worker, group: "nowhere" }], edges: added.edges },
      { nodes: [{ ...worker, props: { concurrency: -4 } }], edges: added.edges },
      { nodes: [{ ...worker, props: { replicas: 1e12 } }], edges: added.edges },
      { nodes: [worker], edges: [line("bus", "gone")] },
      { nodes: [worker], edges: [line("db", "worker")] },
      { nodes: [worker], edges: [line("bus", "worker", "async", { deny: true })] },
      { nodes: [worker], edges: [...added.edges, line("src", "db")] },
    ]) {
      const { share, a, b } = shared();
      const said = JSON.stringify(bad);
      share.frames(500);
      const generation = () => b.c.currentDiagram.nodes.map((n) => n.id).join();
      const was = generation();
      const send = a.driver as unknown as { logged(entry: object): void; number: number };
      send.logged({ run: send.number, seq: 99, tick: a.c.tick, op: { kind: "extend", ...bad } });
      share.frames(4000);
      expect(b.follower!.phase, said).toBe("cant-follow");
      expect(generation(), said).toBe(was);
      share.end();
    }
  });
});
