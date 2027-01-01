import { beforeAll, describe, expect, it, vi } from "vitest";
import { faultTimelineProblem } from "../model/faultRuntime";
import type { DiagramFile, Simulation } from "../model/types";
import { snapshotDigest } from "../sim/digest";
import { randomDraws } from "../sim/engine";
import { advanceHeadless, createHeadlessRun } from "../sim/headless";
import { loadScaling } from "../sim/scalingBridge";
import type { SimEngine } from "../sim/types";
import { mulberry32 } from "../sim/rng";
import { line, node, savedWorld, whole, type SavedWorld } from "../test/additionWorlds";
import { LiveController } from "./controller";
import { replayLive } from "./deploy/replay";
import autoscaling from "../examples/autoscaling-basics.json";
import { emptyInputs } from "./playbackInputs";
import { timeTick } from "./controlLog";
import { currentHealth } from "./healthWindow";
import * as record from "./slowmo/record";
import * as script from "./slowmo/script";
import { SlowMotion } from "./slowmo/session";
import { judge, plain } from "../test/storyJudge";
import { tellStory } from "./storyFacts";
import { storyRequest } from "./storyRequest";

// A consumer that joins a run of a saved simulation. Wherever the run is played again from, it has to be the run that
// was seen: in every component, connection, counter and random number, in its script, and in its drill report.

beforeAll(() => loadScaling());

const digest = (engine: SimEngine) => snapshotDigest(engine.snapshot(), randomDraws(engine));
const seen = (c: LiveController) => {
  const { time, done, expectations, drills, multipliers } = c.runNow!;
  return JSON.stringify([time, digest(c["engine"]), done, expectations, drills, multipliers]);
};
const live = (d: DiagramFile, simulation: Simulation) => {
  const c = new LiveController(d, { replayDelayMs: 0 });
  c.selectSimulation(simulation);
  expect(c.getState().simulation, c.getState().resourceError).toBe(simulation);
  c.setPlaying(true);
  return c;
};
/** An edit that plays the run again, until that is done. */
const replayed = (c: LiveController, edit: () => void) => {
  vi.useFakeTimers();
  edit();
  while (c.busy) vi.advanceTimersByTime(20);
  vi.useRealTimers();
};
const now = (c: LiveController) => c.runNow!.time;
const goOn = (c: LiveController) => {
  while (c.runNow!.waiting) c.resume();
};
/** Plays on, past every note, and writes down what there is every 500 ms. */
const play = (c: LiveController, until: number, told?: Map<number, string>) => {
  goOn(c);
  if (!c.runNow!.done) c.setPlaying(true);
  while (now(c) < until && !c.runNow!.done) {
    const before = now(c);
    c.advance(100);
    expect(now(c)).toBeGreaterThan(before);
    goOn(c);
    if (told && now(c) % 500 === 0) told.set(now(c), seen(c));
  }
};
/** What was seen, with those apart that the addition makes callers of each fault: itself, and the topic it reads. */
const others = (state: string) => {
  const parsed = JSON.parse(state) as unknown[];
  const drills = (parsed[4] ?? []) as { callers: string[]; startMs: number }[];
  const apart = drills.map(({ callers, startMs }) => ({ callers, startMs }));
  for (const drill of drills) drill.callers = drill.callers.filter((id) => id !== "added" && id !== "bus");
  return { state: parsed, apart };
};
/** Up to the addition, and the addition: `add` is what makes it. `inject`: what injects at all sources before that. */
const addedAt = (
  w: SavedWorld,
  c: LiveController,
  add: (c: LiveController) => void,
  told?: Map<number, string>,
  inject: (c: LiveController) => void = (c) => c.injectAtSources(10),
) => {
  while (now(c) < w.at) {
    goOn(c);
    if (now(c) === w.sources) inject(c);
    c.advance(100);
    if (!told || now(c) >= w.at || now(c) % 500) continue;
    goOn(c);
    told.set(now(c), seen(c));
  }
  expect(c.runNow!.waiting).toBe(!!w.note);
  if (w.note === "after") goOn(c);
  add(c);
  goOn(c);
  told?.set(now(c), seen(c));
};
const join = (w: SavedWorld) => (c: LiveController) => expect(c.updateDiagram(whole(w)), w.said).toBe("joined");

const worlds = Array.from({ length: 60 }, (_, i) => savedWorld(i + 1)).filter((w) => w.joins);

describe("a consumer that joins a saved simulation", () => {
  it("covers what it says it does", () => {
    const said = worlds.map((w) => JSON.parse(w.said) as Record<string, unknown> & { kinds: string[] });
    for (const kind of ["node", "slow", "fail", "link", "boundary", "deploy", "props", "inject", "note"])
      expect(said.filter((w) => w.kinds.includes(kind)).length, kind).toBeGreaterThan(5);
    for (const key of ["hot", "scales", "dead", "calls", "sources", "alone", "set", "edited"])
      expect(said.filter((w) => w[key]).length, key).toBeGreaterThan(3);
    for (const note of ["before", "after"]) expect(said.filter((w) => w.note === note).length).toBeGreaterThan(5);
    for (const steps of ["more", "burst", "steps"])
      expect(said.filter((w) => w.steps === steps).length).toBeGreaterThan(5);
    for (const w of worlds) expect(faultTimelineProblem(w.diagram, w.simulation)).toBeUndefined();
  });

  it.each(worlds)("is one that was down until then, and the run can be played again ($seed)", (w) => {
    const until = w.at + 9000;
    const told = new Map<number, string>();
    const c = live(w.diagram, w.simulation);
    while (now(c) < w.at - 1500) play(c, now(c) + 500, told);
    let sources: string[] = [];
    addedAt(w, c, join(w), told, (c) => (sources = c.injectAtSources(10)));
    expect(sources.includes("bus"), w.said).toBe(false);
    play(c, until, told);

    // Another way to the same run, which uses nothing of what adds one.
    const was = new Map<number, string>();
    const down = live(whole(w, { status: "down" }), w.simulation);
    const same = (c: LiveController) => sources.forEach((id) => c.inject(id, 10));
    addedAt(w, down, (c) => c.setNodeStatus("added", "up"), was, same);
    play(down, until, was);
    for (const [time, state] of was) {
      // The other run has it from the start.
      if (time < w.at) continue;
      const [ours, theirs] = [told.get(time)!, state].map(others);
      expect(ours.state, `${w.said} ${time}`).toEqual(theirs.state);
      // One that was there, but down, is named for losses from before it was up, and so is the topic for those of its
      // messages. One that joined isn't.
      ours.apart.forEach(({ callers, startMs }, i) => {
        const named = theirs.apart[i].callers;
        expect(named).toEqual(expect.arrayContaining(callers));
        if (startMs >= w.at) expect(callers, `${w.said} ${time}`).toEqual(named);
        else if (!w.added.nodes[0].group) expect(callers.includes("bus")).toBe(named.includes("bus"));
      });
    }

    // Played again from what the run was made of: reports, the story and fixes do that.
    const context = c.verificationContext();
    const replay = replayLive(context, { remaining: 1e7 });
    replay.play(until, () => true);
    expect(digest(replay.engine), w.said).toBe(digest(c["engine"]));
    const headless = createHeadlessRun(context.origin.diagram, context.origin.simulation, { remaining: 1e7 }, context);
    advanceHeadless(headless, until);
    expect(digest(headless.engine), w.said).toBe(digest(c["engine"]));
    expect(headless.state().drills, w.said).toEqual(c.runNow!.drills);

    expect(plain(tellStory(storyRequest(c))!).sort(), w.said).toEqual(judge(context, until).sort());

    // To any moment and on from there, from a checkpoint or from the start.
    const random = mulberry32(w.seed);
    const moments = [w.at - 1000, w.at, w.at + 500, ...Array.from({ length: 4 }, () => 500 * Math.ceil(random() * 24))];
    for (const moment of moments) {
      // Further back, and what was injected by hand is gone.
      if (w.sources && moment <= w.sources) continue;
      if (random() < 0.4) c["checkpoints"] = [];
      c.seek(moment);
      goOn(c);
      if (!told.has(moment)) continue;
      const said = `${w.said} to ${moment}`;
      const same = (time: number) =>
        expect(JSON.parse(seen(c))[1], said).toBe((JSON.parse(told.get(time)!) as unknown[])[1]);
      same(moment);
      expect(c.joinOf("added"), said).toEqual({ atMs: w.at, waits: moment < w.at });
      if (random() < 0.5) c.setSpeed(random() < 0.5 ? 2 : 1);
      const end = Math.min(until, moment + 2000);
      play(c, end);
      if (now(c) === end) same(end);
    }
  });

  it.each(worlds.filter((w) => w.edited))("joins with what its settings are by then ($seed)", (w) => {
    const until = w.at + 6000;
    const next: DiagramFile = {
      ...whole(w),
      nodes: [...w.diagram.nodes, ...w.added.nodes.map((n) => ({ ...n, props: w.edited!.props }))],
    };
    const c = live(w.diagram, w.simulation);
    addedAt(w, c, join(w));
    play(c, until);
    c.seek(w.at - 500);
    expect(["patched", "none"], w.said).toContain(c.updateDiagram(next));
    c.seek(until);
    goOn(c);
    const other = live(w.diagram, w.simulation);
    addedAt(w, other, (c) => expect(c.updateDiagram(next), w.said).toBe("joined"));
    play(other, until);
    expect(JSON.parse(seen(c)), w.said).toEqual(JSON.parse(seen(other)));
  });

  it.each(worlds.slice(0, 24))("is taken out by Undo, and then it was never there ($seed)", (w) => {
    const until = w.at + 9000;
    const c = live(w.diagram, w.simulation);
    addedAt(w, c, join(w));
    play(c, w.at + 3000);
    const first = seen(c);
    c.setNodeStatus("api", "down");
    play(c, w.at + 4000);
    expect(c.updateDiagram(w.diagram), w.said).toBe("back");
    expect(now(c)).toBe(w.at);
    expect(c.hasJoins).toBe(false);
    expect(c.snapshot().nodes.added).toBeUndefined();
    // Redo, there and then.
    if (w.note === "after") goOn(c);
    join(w)(c);
    play(c, w.at + 3000);
    expect(JSON.parse(seen(c)), w.said).toEqual(JSON.parse(first));
    expect(c.updateDiagram(w.diagram)).toBe("back");
    play(c, until);
    const without = live(w.diagram, w.simulation);
    addedAt(w, without, () => {});
    play(without, until);
    expect(JSON.parse(seen(c)), w.said).toEqual(JSON.parse(seen(without)));
  });
});

describe("a saved simulation that a consumer joined", () => {
  const shop: DiagramFile = {
    format: "diagrams/v2",
    title: "Shop",
    nodes: [
      node("src", "client.user"),
      node("bus", "kafka.topic"),
      node("db", "postgres"),
      node("api", "service.dotnet"),
    ],
    edges: [line("src", "bus"), line("src", "api", "sync")],
  } as DiagramFile;
  const added = {
    nodes: [node("worker", "service.dotnet", { concurrency: 5, latencyMs: 100 })],
    edges: [line("bus", "worker"), line("worker", "db", "sync")],
  };
  const all = whole({ diagram: shop, added });
  const sim = {
    id: "s",
    title: "Rush",
    durationMs: 40_000,
    traffic: [{ id: "a", node: "src", shape: { kind: "constant", ratePerSec: 30, durationMs: 40_000 } }],
  } as unknown as Simulation;
  const joined = (at = 10_000, until = 20_000) => {
    const c = live(shop, sim);
    play(c, at);
    expect(c.updateDiagram(all)).toBe("joined");
    play(c, until);
    return c;
  };
  const edited = (d: DiagramFile, id: string, props: object): DiagramFile => ({
    ...d,
    nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
  });

  it("goes on with what was kept, and plays whole from the start the next time", () => {
    const c = live(shop, sim);
    play(c, 10_000);
    const { generation, scale } = c.getState();
    const kept = c.realSnapshot().nodes.bus.backlog;
    expect(c.updateDiagram(all)).toBe("joined");
    expect(c.joinRefusal).toBeUndefined();
    expect(c.getState()).toMatchObject({ generation, scale, playing: true });
    play(c, 20_000);
    expect(c.realSnapshot().nodes.worker.processed).toBeGreaterThan(100);
    expect(c.realSnapshot().nodes.bus.backlog).toBeLessThan(kept);
    c.restart();
    expect(c.hasJoins).toBe(false);
    expect(c.verificationContext()).toMatchObject({ origin: { diagram: all }, controls: [] });
  });

  it("has its consumer again at its moment when an input starts the run again, with what the Inputs say", () => {
    const c = joined();
    replayed(c, () => c.setInputs({ ...emptyInputs(), rates: { src: 60 } }));
    expect(now(c)).toBe(20_000);
    expect(c.verificationContext().controls.map(({ time, op }) => [time, op.kind])).toEqual([[10_000, "extend"]]);
    c.seek(5000);
    expect(c.joinOf("worker")).toEqual({ atMs: 10_000, waits: true });
    // Its own settings, changed while it isn't there.
    c.setInputs({ ...emptyInputs(), rates: { src: 60 }, props: { worker: { replicas: 3 } } });
    expect(c.updateDiagram(edited(all, "worker", { latencyMs: 40 }))).toBe("patched");
    expect(now(c)).toBe(5000);
    play(c, 12_000);
    expect(c.effectiveProps("worker")).toMatchObject({ replicas: 3, latencyMs: 40 });
    const at = seen(c);
    c.seek(3000);
    c.seek(12_000);
    expect(seen(c)).toBe(at);
  });

  it("keeps what was done by hand in its order, also in the moment of the addition", () => {
    const c = live(shop, sim);
    play(c, 10_000);
    c.updateDiagram(all);
    c.inject("worker", 40);
    play(c, 12_000);
    c.setNodeProps("worker", { replicas: 2 });
    play(c, 15_000);
    const at = seen(c);
    c.seek(14_000);
    play(c, 15_000);
    expect(seen(c)).toBe(at);
    // Further back, and what was done after that is gone, but not the consumer.
    c.seek(9000);
    play(c, 15_000);
    expect(seen(c)).toBe(seen(joined(10_000, 15_000)));
  });

  it("waits again when a seek stops at a note of its moment, and what came after it is gone", () => {
    const noted = {
      ...sim,
      timeline: [
        { atMs: 10_000, action: { do: "note", text: "Look", pause: true } },
        { atMs: 10_000, action: { do: "inject", node: "bus", count: 30 } },
      ],
    } as Simulation;
    const c = live(shop, noted);
    play(c, 10_000);
    expect(c.updateDiagram(all)).toBe("joined");
    play(c, 15_000);
    const at = seen(c);
    // Past the note by a seek, which says nothing of it in the log.
    c.seek(5000);
    c.seek(15_000);
    expect(seen(c)).toBe(at);
    c.seek(10_000);
    expect(c.runNow!.waiting).toBe(true);
    expect(c.joinOf("worker")).toEqual({ atMs: 10_000, waits: true });
    c.resume();
    expect(c.joinOf("worker")).toEqual({ atMs: 10_000, waits: false });
    play(c, 15_000);
    expect(seen(c)).toBe(at);
    // The same when an input plays the run again up to there.
    c.seek(5000);
    c.seek(10_000);
    replayed(c, () => c.setInputs({ ...emptyInputs(), rates: { src: 20 } }));
    c.resume();
    play(c, 15_000);
    expect(c.snapshot().nodes.worker.processed).toBeGreaterThan(0);
  });

  it("names it for what a fault loses after it joined, and not for what was lost before", () => {
    const failing = (until: number) =>
      ({
        ...sim,
        timeline: [
          { atMs: 5000, action: { do: "fault", fault: { kind: "fail", node: "db", rate: 0.5 } } },
          { atMs: until, action: { do: "fault", fault: { kind: "fail", node: "db", rate: 0 } } },
        ],
      }) as Simulation;
    const calls = { ...shop, edges: [...shop.edges, line("api", "db", "sync")] };
    const report = (until: number) => {
      const c = live(calls, failing(until));
      play(c, 10_000);
      expect(c.updateDiagram(whole({ diagram: calls, added }))).toBe("joined");
      play(c, 30_000);
      return c.runNow!.drills![0];
    };
    expect(report(9900)).toMatchObject({ callers: ["api"], endMs: 9900 });
    expect(report(9900).lost).toBeGreaterThan(5);
    expect(report(20_000).callers).toEqual(["api", "worker"]);
  });

  it("isn't asked to go back when the addition is undone before its moment", () => {
    const c = joined();
    c.seek(4000);
    const before = seen(c);
    expect(c.updateDiagram(shop)).toBe("none");
    expect(seen(c)).toBe(before);
    expect(c.joinOf("worker")).toBeUndefined();
    play(c, 20_000);
    const without = live(shop, sim);
    play(without, 20_000);
    expect(seen(c)).toBe(seen(without));
  });

  it("is undone one by one, or two at once", () => {
    const mails = { nodes: [node("mails", "aws.sqs")], edges: [line("bus", "mails")] };
    const second = { nodes: [node("second", "service.java")], edges: [line("mails", "second")] };
    const one = whole({ diagram: shop, added: mails });
    const two = whole({ diagram: one, added: second });
    const c = live(shop, sim);
    play(c, 3000);
    expect(c.updateDiagram(one)).toBe("joined");
    play(c, 7000);
    expect(c.updateDiagram(two)).toBe("joined");
    play(c, 12_000);
    const at = seen(c);
    c.seek(5000);
    expect([c.joinOf("mails")?.waits, c.joinOf("second")?.waits]).toEqual([false, true]);
    c.seek(1000);
    expect([c.joinOf("mails")?.waits, c.joinOf("second")?.waits]).toEqual([true, true]);
    play(c, 12_000);
    expect(seen(c)).toBe(at);
    expect(c.updateDiagram(one)).toBe("back");
    expect(now(c)).toBe(7000);
    expect(c.updateDiagram(two)).toBe("joined");
    play(c, 9000);
    expect(c.updateDiagram(shop)).toBe("back");
    expect(now(c)).toBe(3000);
  });

  it("gives what was injected at the sources before it to those that were sources then", () => {
    // A topic nothing leads to or from is no source, until something reads it.
    const alone = { ...shop, edges: [line("src", "api", "sync")] };
    const burst = {
      ...sim,
      traffic: [...sim.traffic, { id: "b", node: "bus", shape: { kind: "burst", count: 50, atMs: 3000, spreadMs: 0 } }],
    } as Simulation;
    const c = live(alone, burst);
    play(c, 2000);
    expect(c.injectAtSources(10)).toEqual(["src"]);
    play(c, 7000);
    expect(c.updateDiagram(whole({ diagram: alone, added }))).toBe("joined");
    play(c, 12_000);
    const at = seen(c);
    expect(c.realSnapshot().nodes.worker.processed).toBe(50);
    for (const checkpoints of [c["checkpoints"], []]) {
      c["checkpoints"] = checkpoints;
      c.seek(4000);
      c.seek(12_000);
      expect(c.realSnapshot().nodes.worker.processed).toBe(50);
      expect(seen(c)).toBe(at);
    }
    // While it waits, it makes the topic no source either. Once it is there, it does.
    c.seek(5000);
    expect(c.injectAtSources(10)).toEqual(["src"]);
    play(c, 8000);
    expect(c.injectAtSources(10)).toEqual(["src", "bus"]);
  });

  /** A burst of 50, and a source that sends 10 a second while traffic is on. */
  const switched = () => {
    const d = edited(shop, "src", { ratePerSec: 10 });
    const script = {
      ...sim,
      traffic: [{ id: "b", node: "bus", shape: { kind: "burst", count: 50, atMs: 1000, spreadMs: 0 } }],
    } as Simulation;
    return { d, next: whole({ diagram: d, added }), script };
  };

  it("has Continuous traffic from when it was switched on, whatever the switch says by now", () => {
    const { d, next, script } = switched();
    for (const joins of [true, false]) {
      const c = live(joins ? d : next, script);
      play(c, 2000);
      if (joins) expect(c.updateDiagram(next)).toBe("joined");
      play(c, 3000);
      c.setTraffic(true);
      const told = new Map<number, string>();
      play(c, 8000, told);
      const { processed } = c.realSnapshot().nodes.worker;
      for (const keep of [true, false]) {
        if (!keep) c["checkpoints"] = [];
        for (const moment of [4000, 3500]) {
          c.seek(moment);
          expect(seen(c), `${joins} ${keep} ${moment}`).toBe(told.get(moment));
          c.seek(8000);
          expect(c.realSnapshot().nodes.worker.processed).toBe(processed);
          expect(seen(c)).toBe(told.get(8000));
        }
      }
      // Back before the switch, it stays as the person has it, from that moment on.
      c.seek(2500);
      const { controls } = c.verificationContext();
      expect(c.getState().traffic).toBe(true);
      expect(controls.filter(({ op }) => op.kind === "traffic")).toEqual([
        { time: 2500, op: { kind: "traffic", on: true } },
      ]);
      play(c, 8000);
      const at = seen(c);
      c.seek(1000);
      c.seek(0);
      c.setTraffic(false);
      play(c, 2000);
      play(c, 2500);
      c.setTraffic(true);
      play(c, 8000);
      expect(seen(c)).toBe(at);
    }
  });

  it("is undone while Slow motion records past it, and while that waits for a message", () => {
    const idle = { ...shop, nodes: [...shop.nodes, node("quiet", "client.user")] };
    idle.edges = [...shop.edges, line("quiet", "api", "sync")];
    const next = whole({ diagram: idle, added });
    for (const undo of [true, false]) {
      const c = live(idle, sim);
      play(c, 7000);
      expect(c.updateDiagram(next)).toBe("joined");
      play(c, 8000);
      c.seek(6000);
      const before = seen(c);
      const slices: (() => void)[] = [];
      const slow = new SlowMotion(c, {
        build: () => ({}) as never,
        code: { ...script, ...record },
        schedule: (work) => {
          slices.push(work);
          return () => slices.splice(slices.indexOf(work), 1);
        },
      });
      slow.start({ kind: "next", node: "quiet" });
      while (c["engine"].metrics().time < 7500 && slices.length) slices.shift()!();
      expect(c["engine"].metrics().time).toBeGreaterThan(7000);
      if (undo) expect(c.updateDiagram(idle)).toBe("none");
      else expect(c.updateDiagram(edited(next, "db", { latencyMs: 9 }))).toBe("patched");
      expect(c.isHeld).toBe(false);
      expect(now(c)).toBe(6000);
      if (undo) expect(seen(c)).toBe(before);
      expect(c.effectiveProps("db")).toEqual(undo ? {} : { latencyMs: 9 });
      expect(c.joinOf("worker")).toEqual(undo ? undefined : { atMs: 7000, waits: true });
      play(c, 9000);
      const other = live(undo ? idle : edited(idle, "db", { latencyMs: 9 }), sim);
      play(other, 7000);
      if (!undo) other.updateDiagram(edited(next, "db", { latencyMs: 9 }));
      play(other, 9000);
      expect(seen(c)).toBe(seen(other));
    }
  });

  it.each([undefined, "p3-w1"])(
    "has every failure since it joined on its card, played or sought (planning %s)",
    (revision) => {
      const planned = (d: DiagramFile) => (revision ? { ...d, planning: { revision } } : d) as DiagramFile;
      const broken = [node("worker", "service.dotnet", { concurrency: 5, latencyMs: 100, failureRate: 1 })];
      const c = live(planned(shop), sim);
      // As on screen, where the clock publishes as it goes.
      for (let time = 200; time <= 7000; time += 200) {
        play(c, time);
        c.publish();
      }
      expect(c.updateDiagram(planned(whole({ diagram: shop, added: { ...added, nodes: broken } })))).toBe("joined");
      const cards = () => {
        c.publish();
        const { nodes, edges } = c.realSnapshot();
        return [nodes.worker, nodes.bus, edges["worker-db"]?.calls].map((of) => ({ ...currentHealth(of) }));
      };
      const told = new Map<number, ReturnType<typeof cards>>();
      for (let time = 7200; time <= 24_000; time += 200) {
        play(c, time);
        told.set(time, cards());
        const { failed } = c.realSnapshot().nodes.worker;
        if (time <= 16_000) expect(told.get(time)![0].failed, `${time}`).toBe(failed);
      }
      expect(told.get(12_000)![0].failed).toBeGreaterThan(50);
      for (const time of [12_000, 9000, 16_000, 24_000, 8000]) {
        for (const from of [0, 6000, 11_000]) {
          c.seek(from);
          c.seek(time);
          const [worker, bus] = cards();
          expect([worker.failed, worker.processed, bus.processed], `${from} to ${time}`).toEqual([
            told.get(time)![0].failed,
            told.get(time)![0].processed,
            told.get(time)![1].processed,
          ]);
        }
      }
    },
  );

  it("counts recent failures in real messages after the size of a dot changed", () => {
    const failing = edited(all, "worker", { failureRate: 1 });
    const c = live(failing, { ...sim, scale: 1 } as Simulation);
    play(c, 11_000);
    replayed(c, () => c.setInputs({ ...emptyInputs(), scale: 5 }));
    play(c, 12_000);
    const failed = () => {
      c.publish();
      return currentHealth(c.realSnapshot().nodes.worker).failed;
    };
    const at = failed();
    c.seek(0);
    c.seek(12_000);
    expect(at).toBe(failed());
  });

  it("is undone after a change of Inputs was reset, with what was done before it", () => {
    for (const earlier of [false, true]) {
      const c = live(shop, sim);
      const other = live(shop, sim);
      for (const run of [c, other]) {
        play(run, 2000);
        if (earlier) run.setInputs({ ...emptyInputs(), props: { api: { latencyMs: 300 } } });
        play(run, 3000);
        run.inject("bus", 50);
        run.setFault({ kind: "node", node: "db", down: true });
        play(run, 7000);
      }
      expect(c.updateDiagram(all)).toBe("joined");
      play(c, 8000);
      const inputs = c.getState().inputs;
      c.setInputs({ ...inputs, capacity: 3 });
      play(c, 9000);
      c.setInputs(inputs);
      // With other settings from the start it would be another run: then it starts again, and Live says so.
      expect(c.updateDiagram(shop)).toBe(earlier ? "reloaded" : "back");
      if (earlier) expect(now(c)).toBe(0);
      else expect(seen(c)).toBe(seen(other));
    }
  });

  it("shows and logs nothing of what slow motion looks ahead at, whatever is done meanwhile", () => {
    const idle = { ...shop, nodes: [...shop.nodes, node("quiet", "client.user")] };
    idle.edges = [...shop.edges, line("quiet", "api", "sync")];
    const next = whole({ diagram: idle, added });
    const fresh = () => {
      const c = live(idle, sim);
      play(c, 7000);
      expect(c.updateDiagram(next)).toBe("joined");
      play(c, 8000);
      c.seek(6000);
      return c;
    };
    // Every public method of the controller: a new one needs its line here.
    const actions: Record<string, (c: LiveController) => unknown> = {
      controlLog: (c) => c.controlLog(),
      expectedTimeoutLosses: (c) => c.expectedTimeoutLosses(),
      verificationContext: (c) => c.verificationContext(),
      onOp: (c) => c.onOp(() => {})(),
      as: (c) => c.as("remote", () => c.setSpeed(2)),
      applyRemote: (c) => c.applyRemote({ tick: c.tick, op: { kind: "speed", speed: 2 } }),
      advanceTo: (c) => c.advanceTo(900),
      seekCost: (c) => c.seekCost(3000),
      digestInputs: (c) => c.digestInputs(),
      inRun: (c) => c.inRun("worker"),
      joinOf: (c) => c.joinOf("worker"),
      snapshot: (c) => c.snapshot(),
      realSnapshot: (c) => c.realSnapshot(),
      publish: (c) => c.publish(),
      traceNext: (c) => c.traceNext("bus"),
      traceMessage: (c) => c.traceMessage(1),
      traceSlowest: (c) => c.traceSlowest(),
      traceDeadLettered: (c) => c.traceDeadLettered(),
      sendOne: (c) => c.sendOne("bus"),
      endTrace: (c) => c.endTrace(),
      isHeld: (c) => c.isHeld,
      advance: (c) => c.advance(500),
      setPlaying: (c) => c.setPlaying(true),
      togglePlaying: (c) => c.togglePlaying(),
      setSpeed: (c) => c.setSpeed(2),
      trafficHint: (c) => c.trafficHint(),
      setTraffic: (c) => c.setTraffic(true),
      step: (c) => c.step(),
      resume: (c) => c.resume(),
      restart: (c) => c.restart(),
      seek: (c) => c.seek(3000),
      selectSimulation: (c) => c.selectSimulation({ ...sim, id: "other" }),
      setBase: (c) => c.setBase({ ...sim, multipliers: { capacity: 2 } } as Simulation),
      editBase: (c) => c.editBase({ ...sim, multipliers: { capacity: 2 } } as Simulation),
      setInputs: (c) => c.setInputs({ ...emptyInputs(), capacity: 2 }),
      commitInputs: (c) => c.commitInputs(sim),
      flush: (c) => c.flush(),
      inject: (c) => c.inject("bus", 5),
      injectAtSources: (c) => c.injectAtSources(5),
      setFault: (c) => c.setFault({ kind: "node", node: "db", down: true }),
      setNodeStatus: (c) => c.setNodeStatus("db", "down"),
      setNodeProps: (c) => c.setNodeProps("db", { latencyMs: 7 }),
      clearTweaks: (c) => c.clearTweaks("db"),
      effectiveProps: (c) => c.effectiveProps("db"),
      replicaPage: (c) => c.replicaPage("db"),
      queuedCalls: (c) => c.queuedCalls("src-api"),
      partitionLag: (c) => c.partitionLag("bus"),
      updateDiagram: (c) => c.updateDiagram({ ...next, title: "Other" }),
      updateBeside: (c) => c.updateBeside({ ...next, prices: {} } as DiagramFile),
      subscribe: (c) => c.subscribe(() => {})(),
    };
    // Slow motion's own, those that only end a controller, and those that read what is published.
    const apart = ["constructor", "hold", "lookAhead", "dispose", "getState"];
    const methods = Object.entries(Object.getOwnPropertyDescriptors(LiveController.prototype))
      .filter(([, { value }]) => typeof value === "function")
      .map(([name]) => name);
    expect(methods.filter((name) => !(name in actions) && !apart.includes(name))).toEqual([]);
    for (const [name, act] of Object.entries(actions)) {
      const c = fresh();
      const slices: (() => void)[] = [];
      const slow = new SlowMotion(c, {
        build: () => ({}) as never,
        code: { ...script, ...record },
        schedule: (work) => {
          slices.push(work);
          return () => slices.splice(slices.indexOf(work), 1);
        },
      });
      const shown: number[] = [];
      c.subscribe(() =>
        shown.push(c.getState().snapshot.time, timeTick(c.getState().run?.time ?? 0) * 10, c.tick * 10),
      );
      c.onOp(({ tick }) => shown.push(tick * 10));
      slow.start({ kind: "next", node: "quiet" });
      while (c["engine"].metrics().time < 7500 && slices.length) slices.shift()!();
      expect(c["engine"].metrics().time, name).toBeGreaterThan(7000);
      act(c);
      shown.push(c.tick * 10, c.snapshot().time, c.runNow!.time, c.getState().snapshot.time);
      expect(Math.max(...shown), name).toBeLessThanOrEqual(6000);
      for (const { tick } of c.controlLog()) expect(tick, name).toBeLessThanOrEqual(600);
      slow.end();
      expect(now(c), name).toBeLessThanOrEqual(6000);
    }
  });

  it("keeps what is asked to be followed, and the speed, while slow motion looks ahead", () => {
    const c = live(shop, sim);
    play(c, 1000);
    for (const act of [() => c.traceNext("db"), () => c.setSpeed(4)]) {
      c.hold(true, () => {
        ahead.restore();
        c.hold(false);
      });
      const ahead = c.lookAhead();
      ahead.tracer.request({ next: "message", node: "api" });
      ahead.step(2000);
      act();
      expect([now(c), c.isHeld]).toEqual([1000, false]);
    }
    expect(c["engine"].tracer.pending()).toEqual({ next: "message", node: "db" });
    expect(c.getState().speed).toBe(4);
  });

  it("joins when only something else of the script has the name of its connection", () => {
    const named = {
      ...sim,
      title: "worker",
      traffic: [{ ...sim.traffic[0], id: "bus-worker", label: "worker" }],
      expectations: [
        {
          id: "bus-worker",
          label: "worker",
          metric: { node: "bus", field: "backlog" },
          op: "<",
          value: 9,
          when: "end",
        },
      ],
    } as unknown as Simulation;
    const c = live(shop, named);
    play(c, 5000);
    expect(c.updateDiagram(all)).toBe("joined");
    const measured = {
      ...named,
      expectations: [{ ...named.expectations![0], metric: { node: "worker", field: "backlog" } }],
    };
    const d = live(shop, { ...measured, expectations: [] } as Simulation);
    play(d, 5000);
    expect(d.updateDiagram(all)).toBe("joined");
    replayed(d, () => d.setBase(measured as Simulation));
    expect(d.hasJoins).toBe(false);
  });

  it("has the settings the simulation gives it from the moment it joins", () => {
    const slowed = {
      ...sim,
      setup: { props: { worker: { concurrency: 1, latencyMs: 500 } } },
    } as unknown as Simulation;
    const c = live(all, slowed);
    play(c, 4000);
    expect(c.updateDiagram(shop)).toBe("reloaded");
    play(c, 5100);
    expect(c.updateDiagram(all)).toBe("joined");
    expect(c.effectiveProps("worker")).toMatchObject({ concurrency: 1, latencyMs: 500 });
    play(c, 10_100);
    const at = seen(c);
    expect(c.realSnapshot().nodes.worker.processed).toBeLessThan(12);
    c.seek(2000);
    c.seek(10_100);
    expect(seen(c)).toBe(at);
  });

  it("starts again with an autoscaled one that the simulation sets something for", () => {
    const { props } = autoscaling.nodes.find((n) => n.id === "image-workers")!;
    const scaled = (d: DiagramFile): DiagramFile => ({ ...d, planning: { revision: "p4-w4" } }) as DiagramFile;
    const own = { ...added, nodes: [node("worker", "service.dotnet", props)] };
    const next = whole({ diagram: scaled(shop), added: own });
    const c = live(scaled(shop), { ...sim, setup: { props: { worker: { replicas: 3 } } } } as unknown as Simulation);
    play(c, 5000);
    expect(c.updateDiagram(next)).toBe("reloaded");
    // What an input sets for one that joined already holds its autoscaler, also when the run is played again.
    const later = live(scaled(shop), sim);
    play(later, 5000);
    expect(later.updateDiagram(next)).toBe("joined");
    play(later, 8000);
    // Measured each second from when it joined, and not over the time before that.
    expect(later.snapshot().nodes.worker.fleet!.history.map(({ time }) => time)).toEqual([6000, 7000, 8000]);
    later.setInputs({ ...emptyInputs(), props: { worker: { replicas: 3 } } });
    play(later, 9000);
    expect(later.snapshot().nodes.worker.fleet).toMatchObject({ desired: 3 });
    later.seek(2000);
    later.seek(9000);
    expect(later.snapshot().nodes.worker.fleet).toMatchObject({ desired: 3, decision: { reason: "override" } });
  });

  it("joins without a setting that was cleared while it waited", () => {
    const plainly = (props?: object) => ({
      ...all,
      nodes: [...shop.nodes, node("worker", "service.dotnet", props), ...all.nodes.slice(shop.nodes.length + 1)],
    });
    for (const cleared of [undefined, {}]) {
      const c = live(shop, sim);
      play(c, 5000);
      expect(c.updateDiagram(plainly({ latencyMs: 1000 }))).toBe("joined");
      play(c, 10_000);
      c.seek(3000);
      expect(c.updateDiagram(plainly(cleared))).toBe("patched");
      c.seek(10_000);
      const without = live(shop, sim);
      play(without, 5000);
      without.updateDiagram(plainly(cleared));
      play(without, 10_000);
      expect(seen(c)).toBe(seen(without));
    }
  });

  it("takes nothing that is done to it or to its connections before it's there", () => {
    const c = joined();
    c.seek(5000);
    const before = c.controlLog().length;
    const everything = () => {
      const edge = "bus-worker";
      return [
        c.setFault({ kind: "link", edge, cut: true }),
        c.setFault({ kind: "link", edge: "worker-db", cut: true }),
        c.setFault({ kind: "node", node: "worker", down: true }),
        c.setFault({ kind: "slow", node: "worker", factor: 5 }),
        c.setNodeStatus("worker", "paused"),
        c.setNodeProps("worker", { replicas: 2 }),
        c.inject("worker", 10),
        c.sendOne("worker"),
      ];
    };
    expect(everything().some(Boolean)).toBe(false);
    expect(c.controlLog()).toHaveLength(before);
    expect(c.getState().tweaks.size).toBe(0);
    play(c, 20_000);
    expect(seen(c)).toBe(seen(joined()));
    const then = c.controlLog().length;
    everything();
    expect(c.controlLog()).toHaveLength(then + 8);
    expect(c.snapshot().faults).toContainEqual(expect.objectContaining({ kind: "link", edge: "bus-worker" }));
  });

  it("is taken back behind a note of its moment that was passed, also after a seek over it", () => {
    const noted = {
      ...sim,
      timeline: [
        { atMs: 10_000, action: { do: "inject", node: "bus", count: 30 } },
        { atMs: 10_000, action: { do: "note", text: "Look", pause: true } },
        { atMs: 10_000, action: { do: "inject", node: "bus", count: 20 } },
      ],
    } as Simulation;
    for (const from of [undefined, 5000]) {
      const c = live(shop, noted);
      // Over the note by a seek, or by hand.
      if (from) c.seek(11_000);
      c.seek(10_000);
      goOn(c);
      const before = seen(c);
      expect(c.updateDiagram(all)).toBe("joined");
      play(c, 15_000);
      if (from) c.seek(from);
      c.seek(14_000);
      expect(c.updateDiagram(shop)).toBe("back");
      expect(now(c)).toBe(10_000);
      expect(c.runNow!.waiting).toBe(false);
      expect(seen(c)).toBe(before);
      play(c, 15_000);
      const without = live(shop, noted);
      play(without, 15_000);
      expect(seen(c)).toBe(seen(without));
    }
  });

  it("joins at a note in the very last moment of a run, and the run still has its story", () => {
    const short = {
      ...sim,
      durationMs: 10_000,
      traffic: [{ ...sim.traffic[0], shape: { kind: "constant", ratePerSec: 30, durationMs: 9000 } }],
      timeline: [{ atMs: 10_000, action: { do: "note", text: "Look", pause: true } }],
    } as Simulation;
    const c = live(shop, short);
    while (!c.runNow!.waiting) c.advance(100);
    expect(now(c)).toBe(10_000);
    expect(c.updateDiagram(all)).toBe("joined");
    goOn(c);
    c.advance(100);
    expect(c.runNow!.done).toBe(true);
    const context = c.verificationContext();
    const story = tellStory(storyRequest(c)!);
    expect(story).toContainEqual({ atMs: 10_000, kind: "join", node: "worker" });
    expect(plain(story!).sort()).toEqual(judge(context, now(c)).sort());
  });

  it("is looked ahead into by slow motion, past the addition, and back exactly", () => {
    const c = joined();
    const then = seen(c);
    c.seek(9000);
    const before = seen(c);
    const { controls } = c.verificationContext();
    const ahead = c.lookAhead();
    while (ahead.time() < 12_000) ahead.step(50);
    expect(c["engine"].snapshot().nodes.worker.processed).toBeGreaterThan(0);
    ahead.restore();
    expect(seen(c)).toBe(before);
    expect(c.verificationContext().controls).toEqual(controls);
    expect(c.joinOf("worker")).toEqual({ atMs: 10_000, waits: true });
    play(c, 20_000);
    expect(seen(c)).toBe(then);
  });

  it.each([
    ["that is over", (c: LiveController) => play(c, 40_000), all],
    [
      "while another one waits for its moment",
      (c: LiveController) => {
        play(c, 5000);
        c.updateDiagram(
          whole({ diagram: shop, added: { nodes: [node("mails", "aws.sqs")], edges: [line("bus", "mails")] } }),
        );
        play(c, 8000);
        c.seek(2000);
      },
      whole({
        diagram: whole({ diagram: shop, added: { nodes: [node("mails", "aws.sqs")], edges: [line("bus", "mails")] } }),
        added: { nodes: [node("second", "service.java")], edges: [line("mails", "second")] },
      }),
    ],
  ])("starts again when one is added to a run %s", (_, before, next) => {
    const c = live(shop, sim);
    before(c);
    expect(c.updateDiagram(next)).toBe("reloaded");
    expect(c.joinRefusal).toBeUndefined();
    expect(now(c)).toBe(0);
    expect(c.hasJoins).toBe(false);
  });

  it("starts again with a consumer that its script names, when it's added and when it's named later", () => {
    const naming = { ...sim, timeline: [{ atMs: 30_000, action: { do: "status", node: "worker", status: "down" } }] };
    const c = live(shop, naming as Simulation);
    play(c, 10_000);
    expect(c.updateDiagram(all)).toBe("reloaded");
    const later = joined(5000, 6000);
    replayed(later, () => later.setBase(naming as Simulation));
    expect(later.hasJoins).toBe(false);
    expect(later.verificationContext().origin.diagram).toEqual(all);
    expect(later.controlLog().some((e) => e.op.kind === "extend")).toBe(false);
    play(later, 31_000);
    expect(later.snapshot().nodes.worker.status).toBe("down");
  });

  it("starts again when it's undone after a setting changed", () => {
    const c = joined();
    expect(c.updateDiagram(edited(all, "db", { latencyMs: 9 }))).toBe("patched");
    expect(c.updateDiagram(edited(shop, "db", { latencyMs: 9 }))).toBe("reloaded");
  });

  it("doesn't start to be shared while its consumer is still to join", async () => {
    const { runOrigin } = await import("../collab/room/liveShare");
    const c = joined();
    expect(runOrigin(c)).toBeUndefined();
    c.seek(4000);
    expect(c.controlLog().some((e) => e.op.kind === "extend")).toBe(false);
    expect(runOrigin(c)).toBeUndefined();
  });
});
