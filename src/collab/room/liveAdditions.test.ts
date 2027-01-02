import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagramFile, Simulation } from "../../model/types";
import { LiveController } from "../../live/controller";
import type { LiveOp } from "../../live/controlLog";
import type { LiveInputs } from "../../live/capacityModel";
import { emptyInputs } from "../../live/playbackInputs";
import { storyRequest } from "../../live/storyRequest";
import { tellStory } from "../../live/storyFacts";
import { storyWords } from "../../live/storyWords";
import type { WatchedSession } from "../../live/watchBridge";
import { snapshotDigest } from "../../sim/digest";
import { mulberry32 } from "../../sim/rng";
import { loadScaling } from "../../sim/scalingBridge";
import { line, node, savedWorld, whole, type SavedWorld } from "../../test/additionWorlds";
import { encodeMessage, LiveDecoder, parseMessage, parseOp } from "./liveWire";
import {
  HANDOFF_MS,
  LiveDriver,
  LiveFollower,
  runOrigin,
  type LiveChannel,
  type LiveMessage,
  type LiveTimers,
} from "./liveShare";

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
  /** How long a message takes, or undefined: it's lost. They come in order, as the room sends them. */
  delay: (to: string, message: LiveMessage) => number | undefined;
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
            const ms = this.net.delay(other, message);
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
  /** What the host was told. */
  readonly problems: string[] = [];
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
    peer.driver = new LiveDriver(
      this.room.channel(peer.name),
      run,
      () => {},
      (p) => this.problems.push(p),
      timers,
      adopt,
    );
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
      const has = () => {
        if (edits <= peer.edits) return;
        Object.assign(peer, { doc, edits });
        // As the live view does (LiveSync): who drives takes it, and who follows its names.
        if (peer.driver) return void this.sync(peer);
        peer.c.updateBeside(doc);
      };
      if (peer === this.host) Object.assign(peer, { doc, edits });
      else setTimeout(has, this.net.doc());
    }
    return this.sync(this.host);
  }
  sync({ c, doc }: Peer) {
    return c.as("sync", () => c.updateDiagram(doc));
  }
  /** Somebody else drives on, as ./watch.ts does it: at once for the last driver, and once the next one is level. */
  hand(next: Peer, see?: (peer: Peer) => void) {
    const was = this.host;
    if (!was.driver!.ready || next.follower!.phase !== "following" || !next.follower!.holds(was.driver!.runId ?? ""))
      return false;
    const snapshot = was.driver!.handoff(next.name)!;
    const { tick } = was.c;
    was.driver = undefined;
    this.host = next;
    this.follow(was, snapshot);
    const level = () =>
      next.follower!.driver === next.name ? next.follower!.levelWith(tick, snapshot.seq) : undefined;
    for (let t = 0; t < HANDOFF_MS && !level(); t += 10) this.frame(see);
    const adopt = level();
    next.follower!.dispose();
    next.follower = undefined;
    this.drive(next, adopt);
    this.sync(next);
    return adopt ? "level" : "anew";
  }
  note() {
    const { c, driver } = this.host;
    if (c.busy || !driver) return;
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
    if (this.host.driver) this.host.c.advance(10);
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
  /** What a person reads about the run: what joined and when, by which names, and its story. */
  told({ c }: Peer) {
    const { nodes } = c.currentDiagram;
    const story = c.runNow && c.runNow.time > 0 ? tellStory(storyRequest(c)) : undefined;
    return {
      joins: [c.hasJoins, ...nodes.map((n) => [n.id, n.label, c.joinOf(n.id)])].map((x) => JSON.stringify(x)).sort(),
      story: story?.map((moment) => `${moment.atMs} ${storyWords(moment, c.currentDiagram)}`),
    };
  }
  /** The host pauses, and everybody comes to where it is. */
  settled(said: string) {
    this.host.c.setPlaying(false);
    this.compare(said);
  }
  compare(said: string) {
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
      expect(this.told(peer), said).toEqual(this.told(this.host));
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
        delay: (to, m) => {
          if (calm) return 20;
          // One in thirty never comes. Who misses a handoff is told that the host dropped out, as ever.
          if (net === "lossy" && m.t !== "handoff" && random() < 0.03) return undefined;
          // Soon enough to be there in time, or not.
          const at = Math.max(last.get(to) ?? 0, Date.now() + random() * (net === "far" ? 1500 : 400));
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
        if (!peer.follower!.holds(share.host.driver?.runId ?? "")) return;
        // On the tick, but not done yet with what happened at it.
        const { next, run: its } = peer.follower as unknown as { next: number; run: { entries: { tick: number }[] } };
        if (its.entries[next]?.tick <= peer.c.tick) return;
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
          const joins = share.doc.nodes.flatMap((n) => host.joinOf(n.id)?.atMs ?? []);
          const to = pick([Math.round(random() * host.tick * 1.2) * 10, ...joins, ...joins.map((t) => t + 500)]);
          said.push(`to ${to}`);
          host.seek(to);
          if (random() < 0.8) host.setPlaying(true);
        } else if (what === "inputs") {
          const of = pick(there ? ["added", "added", "busy"] : ["busy", "db"]);
          const set = pick([{ replicas: 2 }, { latencyMs: 60 }, { concurrency: 2 }]);
          const inputs = pick([{ capacity: 2 }, { props: { [of]: set } }, { traffic: 2 }, {}]);
          said.push(JSON.stringify(inputs));
          host.setInputs({ ...emptyInputs(), ...inputs });
        } else if (what === "late" && share.peers.length < 3) share.follow(share.peer("cc00cc00"));
        else if (what === "leave") {
          const gone = pick(share.peers.filter((p) => p.follower));
          gone.follower!.dispose();
          gone.follower = undefined;
          play(500);
          share.follow(gone);
        } else if (what === "hand") {
          const guests = share.peers.filter((p) => p.follower);
          const next = pick(guests);
          // With more than half a second of delay the next one may be past the handoff already, and who joins meanwhile
          // gives up before they start over (docs/backlog/2027-01-01-shared-run-handoff.md).
          if (net !== "far" || guests.every((p) => p.follower!.phase === "following"))
            said.push(`to ${next.name}: ${share.hand(next, see)}`);
          share.host.c.setPlaying(true);
        }
        share.note();
        play(pick([30, 400, 1500]));
      }
      calm = true;
      share.frames(4000);
      share.settled(text());
      if (share.host.c.runNow && !share.host.c.runNow.done) {
        // And to the end of it.
        share.host.c.setPlaying(true);
        for (let i = 0; i < 4000 && !share.host.c.runNow.done; i++) {
          if (share.host.c.runNow.waiting) share.host.c.resume();
          share.frame();
        }
        share.compare(`${text()}\nthe end`);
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

  const inputs = (props: LiveInputs["props"]): LiveInputs => ({ ...emptyInputs(), props });
  /** Everybody is on the same run, and it is a new one or the one there was. */
  const same = ({ share, a }: ReturnType<typeof shared>, run: string | undefined, said: string) => {
    share.settled(said);
    expect(a.driver!.runId, said).toBeDefined();
    return a.driver!.runId === run ? "goes on" : "a new run";
  };

  it("is a new run once the host goes back to before it, and the host is told", () => {
    const room = shared();
    const { share, a, b } = room;
    share.edit(whole({ diagram: shop, added }));
    share.frames(3000);
    const { runId } = a.driver!;
    a.c.seek(5000);
    expect(same(room, runId, "after it")).toBe("goes on");
    expect(a.c.joinOf("worker")).toEqual({ atMs: 3000, waits: false });
    expect(share.problems).toEqual([]);
    a.c.seek(2000);
    expect(same(room, runId, "before it")).toBe("a new run");
    expect(share.problems).toEqual(["rebased"]);
    expect([a, b].map(({ c }) => [c.hasJoins, c.inRun("worker")])).toEqual(Array(2).fill([false, true]));
    expect(b.c.snapshot().nodes.worker.processed).toBeGreaterThan(5);
    a.c.seek(9000);
    share.settled("and on");
    share.end();
  });

  it("has done nothing yet when the host goes back to the very moment it joined", () => {
    const room = shared();
    const { share, a, b } = room;
    share.edit(whole({ diagram: shop, added }));
    share.frames(3000);
    const { runId } = a.driver!;
    a.c.seek(3000);
    expect(same(room, runId, "")).toBe("goes on");
    for (const { c } of [a, b]) {
      expect(c.joinOf("worker")).toEqual({ atMs: 3000, waits: false });
      expect(c.snapshot().nodes.worker.processed).toBe(0);
    }
    share.end();
  });

  it("is a new run between two additions, and goes on after both", () => {
    const room = shared();
    const { share, a, b } = room;
    const two = { nodes: [node("jobs", "aws.sqs")], edges: [line("src", "jobs")] };
    const both = { ...shop, nodes: [...shop.nodes, ...two.nodes], edges: [...shop.edges, ...two.edges] };
    share.edit(both);
    share.frames(3000);
    share.edit(whole({ diagram: both, added }));
    share.frames(3000);
    const second = { nodes: [node("sender", "service.dotnet")], edges: [line("jobs", "sender")] };
    expect(share.edit(whole({ diagram: whole({ diagram: both, added }), added: second }))).toBe("joined");
    share.frames(3000);
    const { runId } = a.driver!;
    a.c.seek(7000);
    expect(same(room, runId, "after both")).toBe("goes on");
    expect([a, b].map(({ c }) => [c.joinOf("worker")?.atMs, c.joinOf("sender")?.atMs])).toEqual(Array(2).fill([3000, 6000])); // prettier-ignore
    a.c.seek(4500);
    expect(same(room, runId, "between")).toBe("a new run");
    expect(share.problems).toEqual(["rebased"]);
    share.end();
  });

  it("goes on for everybody after a change in Inputs and a seek back to between the two", () => {
    const sets: LiveInputs["props"][] = [{ worker: { replicas: 3 } }, { db: { latencyMs: 40 } }];
    for (const set of sets)
      for (const to of [3000, 3800, 7600]) {
        const room = shared();
        const { share, a } = room;
        share.edit(whole({ diagram: shop, added }));
        share.frames(4500);
        a.c.setInputs(inputs(set));
        share.frames(1500);
        const { runId } = a.driver!;
        a.c.seek(to);
        expect(same(room, runId, `to ${to}`)).toBe(to > 7500 ? "goes on" : "a new run");
        a.c.setPlaying(true);
        share.frames(2000);
        share.settled("and on");
        share.end();
      }
  });

  it("notices any op that got lost, also while the run stands still, and after its end", () => {
    const acts: [string, (share: Share, c: LiveController) => void][] = [
      ["extend", (share) => share.edit(whole({ diagram: shop, added }))],
      ["patch", (share) => share.edit(patched(shop, "db", { latencyMs: 90 }))],
      ["status", (_, c) => c.setNodeStatus("db", "down")],
      ["fault", (_, c) => c.setFault({ kind: "slow", node: "db", factor: 5 })],
      ["inject", (_, c) => c.inject("bus", 20)],
      ["injectSources", (_, c) => c.injectAtSources(10)],
      ["inputs", (_, c) => c.setInputs(inputs({ db: { latencyMs: 40 } }))],
      ["traffic", (_, c) => c.setTraffic(false)],
      ["seek", (_, c) => c.seek(1000)],
      ["speed", (_, c) => c.setSpeed(2)],
      ["play", (_, c) => c.setPlaying(true)],
    ];
    for (const [kind, act] of acts)
      for (const where of ["paused", "just before the end"]) {
        if (where !== "paused" && kind === "play") continue;
        const { share, a, b } = shared();
        const end = where !== "paused";
        if (end) a.c.seek(59_900);
        a.c.setPlaying(false);
        share.settled("before");
        let lost = 0;
        share.net.delay = (_, m) => (m.t === "op" && m.entry.op.kind === kind && !lost++ ? undefined : 50);
        act(share, a.c);
        if (kind === "play") a.c.setPlaying(false);
        else if (end) a.c.setPlaying(true);
        // Nothing else is done. The run ends by itself.
        share.frames(8000);
        expect(lost, `${kind}, ${where}`).toBeGreaterThan(0);
        expect(b.follower!.phase, `${kind}, ${where}`).toBe("following");
        share.compare(`${kind}, ${where}`);
        share.end();
      }
  });

  it("gets a message of each kind again, or does without", () => {
    for (const kind of ["hello", "start", "log", "op", "beacon", "digest"]) {
      const share = new Share(shop, { delay: () => 50, doc: () => 100 });
      const [a, b] = [share.peer("aa00aa00"), share.peer("bb00bb00")];
      let lost = 0;
      share.net.delay = (_, m) => (m.t === kind && !lost++ ? undefined : 50);
      a.c.selectSimulation(sim);
      share.drive(a);
      share.follow(b);
      a.c.setPlaying(true);
      share.frames(4000);
      lost = 0;
      share.edit(whole({ diagram: shop, added }));
      share.frames(9000);
      share.settled(kind);
      expect(b.c.joinOf("worker"), kind).toEqual(a.c.joinOf("worker"));
      share.end();
    }
  });

  it("joins with notes of any length, and restarts when the room can't be sent the rest", () => {
    const [worker] = added.nodes;
    const long = "x".repeat(10_001);
    for (const [of, how] of [
      [{ description: long }, "joined"],
      [{ sublabel: long }, "reloaded"],
      [{ label: long }, "reloaded"],
    ] as const) {
      const { share, b } = shared();
      const next = whole({ diagram: shop, added: { ...added, nodes: [{ ...worker, ...of }] } });
      expect(share.edit(next), Object.keys(of)[0]).toBe(how);
      share.frames(3000);
      const late = share.peer("cc00cc00");
      share.follow(late);
      share.frames(2000);
      share.settled(Object.keys(of)[0]);
      for (const { c } of [b, late]) expect(c.currentDiagram.nodes.find((n) => n.id === "worker")).toMatchObject(of);
      share.end();
    }
  });

  it("is handed over once the next driver's document has it, and the run goes on", () => {
    for (const doc of [0, 4000, 40_000]) {
      const { share, a, b } = shared();
      const { runId } = a.driver!;
      share.net.doc = () => doc;
      share.edit(whole({ diagram: shop, added }));
      share.frames(1000);
      const { tick } = a.c;
      // Past the time for a handover, the next one starts over, as ever.
      expect(share.hand(b)).toBe(doc < 30_000 ? "level" : "anew");
      if (doc < 30_000) {
        expect([b.driver!.runId, b.c.tick]).toEqual([runId, tick]);
        expect(b.c.joinOf("worker")).toEqual({ atMs: 3000, waits: false });
      }
      b.c.setPlaying(true);
      share.frames(15_000);
      share.settled(`${doc}`);
      expect(a.c.currentDiagram.nodes.map((n) => n.id)).toContain("worker");
      share.end();
    }
  });

  it("is called in everybody's story as in the document", () => {
    const { share, a, b } = shared({ ...sim, durationMs: 6000 });
    share.edit(whole({ diagram: shop, added }));
    share.frames(1000);
    const named = {
      ...share.doc,
      nodes: share.doc.nodes.map((n) => (n.id === "worker" ? { ...n, label: "Mailer" } : n)),
    };
    expect(share.edit(named)).not.toBe("reloaded");
    const late = share.peer("cc00cc00");
    share.follow(late);
    share.frames(6000);
    expect(a.c.runNow!.done).toBe(true);
    share.compare("");
    for (const peer of [a, b, late]) expect(share.told(peer).story!.join()).toContain("Mailer");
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
