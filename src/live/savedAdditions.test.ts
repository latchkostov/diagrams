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
import { emptyInputs } from "./playbackInputs";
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
/** What was seen, with the added one apart from the other callers of each fault. */
const others = (state: string) => {
  const named: boolean[] = [];
  const parsed = JSON.parse(state, (key, value: unknown) => {
    if (key !== "callers") return value;
    named.push((value as string[]).includes("added"));
    return (value as string[]).filter((id) => id !== "added");
  }) as unknown[];
  return { state: parsed, named };
};
/** Up to the addition, and the addition: `add` is what makes it. */
const addedAt = (w: SavedWorld, c: LiveController, add: (c: LiveController) => void, told?: Map<number, string>) => {
  while (now(c) < w.at) {
    goOn(c);
    c.advance(100);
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
    for (const key of ["hot", "scales", "dead", "calls"])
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
    while (now(c) < w.at - 500) play(c, now(c) + 500, told);
    addedAt(w, c, join(w), told);
    play(c, until, told);

    // Another way to the same run, which uses nothing of what adds one.
    const was = new Map<number, string>();
    const down = live(whole(w, { status: "down" }), w.simulation);
    addedAt(w, down, (c) => c.setNodeStatus("added", "up"), was);
    play(down, until, was);
    for (const [time, state] of was) {
      const [ours, theirs] = [told.get(time)!, state].map(others);
      expect(ours.state, `${w.said} ${time}`).toEqual(theirs.state);
      // One that was there, but down, is named for losses from before it was up. One that joined isn't.
      ours.named.forEach((named, i) => named && expect(theirs.named[i]).toBe(true));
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
