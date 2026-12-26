import { describe, expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import { playOutages, workerCount, type OutageEvents } from "./outageClient";
import type { OutageOutcome, OutagePlan } from "./outagePlan";
import { OutageRuns } from "./outageRuns";
import type { OutageMessage } from "./outageWorker";

const diagram = (over: Partial<DiagramFile> = {}): DiagramFile => ({
  format: "diagrams/v1",
  title: "D",
  nodes: [{ id: "a", stencil: "service.node", label: "A", x: 0, y: 0 }],
  edges: [],
  simulations: [
    { id: "s1", title: "One", traffic: [] },
    { id: "s2", title: "Two", traffic: [] },
  ],
  ...over,
});
const plan = {
  candidates: ["a", "b"],
  boundaries: [],
  connections: [],
  idle: [],
  startMs: 5000,
} as unknown as OutagePlan;
const outcome = (node: string) => ({ node }) as OutageOutcome;

function setup() {
  let on!: OutageEvents;
  const halt = vi.fn();
  const play = vi.fn((_d: DiagramFile, events: OutageEvents, _o?: { simulation?: string }) => {
    on = events;
    return halt;
  });
  const runs = new OutageRuns(() => Promise.resolve({ playOutages: play } as never));
  const start = async (traffic: string | null = null) => {
    runs.start(diagram(), traffic);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { runs, start, play, halt, on: () => on };
}

describe("the runs behind the card", () => {
  it("uses an outcome already available during a sweep without trying that target twice", async () => {
    const s = setup();
    await s.start();
    s.on().plan(plan);
    s.on().outcome(outcome("a"));
    s.runs.start(diagram(), null, { kind: "component", id: "a" });
    await Promise.resolve();
    expect(s.play).toHaveBeenCalledTimes(1);
    expect(s.runs.get()).toMatchObject({ status: "done", early: "only", outcomes: [{ node: "a" }] });
  });

  it("counts up, then shows the whole result", async () => {
    const s = setup();
    await s.start("s1");
    expect(s.play.mock.calls[0][2]).toEqual({ simulation: "s1" });
    expect(s.runs.get()).toEqual({ status: "running", done: 0 });
    s.on().plan(plan);
    s.on().outcome(outcome("a"));
    expect(s.runs.get()).toEqual({ status: "running", done: 1, total: 2 });
    s.on().outcome(outcome("b"));
    s.on().end("complete");
    expect(s.runs.get()).toMatchObject({ status: "done", outcomes: [{ node: "a" }, { node: "b" }] });
    expect(s.runs.get()).not.toHaveProperty("early");
    expect(s.runs.stop()).toBe(false);
  });

  it("keeps what it found when stopped or out of time, and says it's partial", async () => {
    for (const why of ["stop", "edit", "time", "tooBig", "failed"] as const) {
      const s = setup();
      await s.start();
      s.on().plan(plan);
      s.on().outcome(outcome("a"));
      if (why === "stop" || why === "edit") expect(s.runs.stop(why)).toBe(true);
      else s.on().end(why);
      expect(s.halt).toHaveBeenCalledTimes(why === "stop" || why === "edit" ? 1 : 0);
      expect(s.runs.get()).toMatchObject({ status: "done", early: why, outcomes: [{ node: "a" }] });
    }
  });

  it("stopped with nothing found, goes back to offering it", async () => {
    const s = setup();
    await s.start();
    s.runs.stop();
    expect(s.runs.get()).toEqual({ status: "idle", stopped: "stop" });
    // Before its code arrived, too: nothing starts afterwards.
    s.runs.start(diagram(), null);
    s.runs.stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(s.play).toHaveBeenCalledTimes(1);
  });

  it("says why there's nothing to rank", async () => {
    for (const why of ["traffic", "tooBig", "failed", "unsupported"] as const) {
      const s = setup();
      await s.start();
      s.on().end(why);
      expect(s.runs.get()).toEqual({ status: "none", why });
    }
    const offline = new OutageRuns(() => Promise.reject(new Error("offline")));
    offline.start(diagram(), null);
    await vi.waitFor(() => expect(offline.get()).toEqual({ status: "none", why: "failed" }));
  });

  it("is out of date after an edit a simulation sees, until Undo; not after a move or another simulation", async () => {
    const s = setup();
    await s.start("s1");
    const d = diagram();
    expect(s.runs.isStale(d)).toBe(false);
    expect(s.runs.isStale({ ...d, nodes: [{ ...d.nodes[0], x: 90 }] })).toBe(false);
    expect(s.runs.isStale({ ...d, nodes: [{ ...d.nodes[0], props: { replicas: 3 } }] })).toBe(true);
    // Keeping an outage that was played adds a simulation.
    expect(s.runs.isStale({ ...d, simulations: [...d.simulations!, { id: "x", title: "X", traffic: [] }] })).toBe(
      false,
    );
    expect(s.runs.isStale({ ...d, simulations: d.simulations!.slice(1) })).toBe(true);
  });

  it("looks soon after an edit, however many there are: a sweep stops, a result is marked and unmarked", async () => {
    vi.useFakeTimers();
    try {
      const edited = diagram({ nodes: [{ ...diagram().nodes[0], props: { replicas: 3 } }] });
      const s = setup();
      const read = vi.fn(() => edited);
      s.runs.changed(read);
      vi.advanceTimersByTime(1000);
      // Nothing to look at yet.
      expect(read).not.toHaveBeenCalled();
      await s.start();
      s.on().plan(plan);
      s.on().outcome(outcome("a"));
      for (let i = 0; i < 9; i++) s.runs.changed(read);
      vi.advanceTimersByTime(1000);
      expect(read).toHaveBeenCalledTimes(1);
      expect(s.halt).toHaveBeenCalled();
      expect(s.runs.get()).toMatchObject({ status: "done", early: "edit" });
      expect(s.runs.shownStale()).toBe(true);
      s.runs.lookNow(() => diagram());
      expect(s.runs.shownStale()).toBe(false);
      s.runs.changed(read);
      s.runs.stopLooking();
      vi.advanceTimersByTime(1000);
      expect(s.runs.shownStale()).toBe(false);
      // A sweep of the diagram as it is now isn't stale, whatever was edited before.
      s.runs.lookNow(read);
      s.runs.start(edited, null);
      expect(s.runs.shownStale()).toBe(false);
      s.runs.lookNow(read);
      expect(s.runs.get().status).toBe("running");
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes on from where it ended, with what it found, and starts afresh for anything else", async () => {
    const s = setup();
    await s.start("s1");
    s.on().plan(plan);
    s.on().outcome(outcome("a"));
    s.runs.stop();
    expect(s.runs.canContinue(diagram(), "s1")).toBe(true);
    await s.start("s1");
    expect(s.play.mock.lastCall![2]).toEqual({ simulation: "s1", done: ["component:a"] });
    // Until the plan is there again, too, what was found counts.
    expect(s.runs.get()).toEqual({ status: "running", done: 1, total: 2 });
    s.on().plan(plan);
    s.on().outcome(outcome("b"));
    s.on().end("complete");
    expect(s.runs.get()).toMatchObject({ status: "done", outcomes: [{ node: "a" }, { node: "b" }] });
    expect(s.runs.get()).not.toHaveProperty("early");
    // Complete: Run again is a new one.
    expect(s.runs.canContinue(diagram(), "s1")).toBe(false);
    await s.start("s1");
    expect(s.play.mock.lastCall![2]).toEqual({ simulation: "s1" });
    s.on().plan(plan);
    s.on().outcome(outcome("a"));
    s.runs.stop();
    // Other traffic, or another diagram.
    expect(s.runs.canContinue(diagram(), null)).toBe(false);
    expect(s.runs.canContinue(diagram({ nodes: [] }), "s1")).toBe(false);
    await s.start();
    expect(s.play.mock.lastCall![2]).toEqual({});
    s.on().plan(plan);
    s.on().outcome(outcome("a"));
    s.on().end("tooBig");
    expect(s.runs.canContinue(diagram(), null)).toBe(false);
  });

  it("tries one that's asked for, opens it, and keeps what's known of the same diagram", async () => {
    const s = setup();
    const more = { ...plan, boundaries: ["zone"] };
    const ask = async (id: string, kind: "component" | "boundary") => {
      s.runs.start(diagram(), null, { kind, id });
      await Promise.resolve();
      await Promise.resolve();
      expect(s.play.mock.lastCall![2]).toEqual({ only: { kind, id } });
      s.on().plan(more);
      expect(s.runs.get()).toMatchObject({ status: "running", only: { kind, id } });
    };
    await ask("zone", "boundary");
    s.on().outcome({ ...outcome("zone"), boundary: { down: ["a"], keeps: [] } });
    s.on().end("complete");
    expect(s.runs.get()).toMatchObject({ status: "done", early: "only", outcomes: [{ node: "zone" }] });
    expect(s.runs.focus()).toEqual({ kind: "boundary", open: "zone" });
    // One without a message: the others' results stay.
    await ask("c", "component");
    s.on().end("complete");
    expect(s.runs.get()).toMatchObject({ early: "only", nothing: { kind: "component", id: "c" } });
    expect(s.runs.get()).toMatchObject({ outcomes: [{ node: "zone" }] });
    s.runs.focusOn({ kind: "boundary", open: "zone" });
    expect(s.runs.get()).not.toHaveProperty("nothing");
    // Then the rest.
    await s.start();
    expect(s.play.mock.lastCall![2]).toEqual({ done: ["boundary:zone"] });
    s.on().plan(more);
    s.on().outcome(outcome("a"));
    s.on().outcome(outcome("b"));
    s.on().end("complete");
    await ask("c", "component");
    s.on().end("complete");
    expect(s.runs.get()).not.toHaveProperty("early");
    expect(s.runs.get()).toMatchObject({ nothing: { kind: "component", id: "c" } });
    s.runs.focusOn({ kind: "component", open: "a" });
    expect(s.runs.get()).not.toHaveProperty("nothing");
  });

  it("counts components first, then what comes after them; the report has components only", async () => {
    const s = setup();
    await s.start();
    s.on().plan({ ...plan, boundaries: ["zone"], connections: ["e"] });
    s.on().outcome(outcome("a"));
    s.on().outcome({ ...outcome("e"), connection: { from: "a", to: "b" } });
    expect(s.runs.get()).toEqual({ status: "running", done: 1, total: 2, more: { done: 1, total: 2 } });
    const report = new OutageRuns(() => Promise.resolve({ playOutages: s.play } as never), true);
    report.start(diagram(), null);
    await vi.waitFor(() => expect(s.play.mock.lastCall![2]).toEqual({ componentsOnly: true }));
  });

  it("uses the diagram's own traffic, else the first simulation, else what was picked", () => {
    const { runs } = setup();
    expect(runs.traffic(diagram(), true)).toBeNull();
    expect(runs.traffic(diagram(), false)).toBe("s1");
    expect(runs.traffic(diagram({ simulations: undefined }), false)).toBeNull();
    runs.pick("s2");
    expect(runs.traffic(diagram(), true)).toBe("s2");
    expect(runs.traffic(diagram({ simulations: [] }), true)).toBeNull();
    runs.pick(null);
    expect(runs.traffic(diagram(), false)).toBeNull();
  });
});

describe("the workers", () => {
  class FakeWorker {
    onmessage: ((e: { data: OutageMessage }) => void) | null = null;
    onerror: ((e: { preventDefault(): void }) => void) | null = null;
    postMessage = vi.fn();
    terminate = vi.fn();
    send = (data: OutageMessage) => this.onmessage!({ data });
  }
  function start(workers: number, wallMs?: number) {
    const made: FakeWorker[] = [];
    const on = { plan: vi.fn(), outcome: vi.fn(), end: vi.fn() };
    const create = () => {
      const w = new FakeWorker();
      made.push(w);
      return w as unknown as Worker;
    };
    return { made, on, stop: playOutages(diagram(), on, { create, workers, wallMs }) };
  }

  it("share the components, make one plan, and end when all have", () => {
    const { made, on } = start(2);
    expect(made.map((w) => w.postMessage.mock.calls[0][0].options)).toMatchObject([
      { part: 0, of: 2 },
      { part: 1, of: 2 },
    ]);
    made[0].send({ kind: "plan", plan });
    made[1].send({ kind: "plan", plan });
    expect(on.plan).toHaveBeenCalledTimes(1);
    made[1].send({ kind: "outcome", outcome: outcome("b") });
    made[1].send({ kind: "end", end: "time" });
    expect(on.end).not.toHaveBeenCalled();
    made[0].send({ kind: "end", end: "complete" });
    // One ran out of time, so the whole isn't complete.
    expect(on.end.mock.calls).toEqual([["time"]]);
    expect(made.every((w) => w.terminate.mock.calls.length === 1)).toBe(true);
  });

  it("go on when one finds the traffic too big, before or after it made its plan", () => {
    for (const planned of [true, false]) {
      const { made, on } = start(2);
      if (planned) made[0].send({ kind: "plan", plan });
      made[0].send({ kind: "end", end: "tooBig" });
      expect(on.end).not.toHaveBeenCalled();
      made[1].send({ kind: "plan", plan });
      made[1].send({ kind: "outcome", outcome: outcome("b") });
      made[1].send({ kind: "end", end: "complete" });
      expect(on.outcome).toHaveBeenCalledTimes(1);
      expect(on.end.mock.calls).toEqual([["tooBig"]]);
    }
  });

  it("stop at once, and nothing arrives after", () => {
    const { made, on, stop } = start(2);
    stop();
    made[0].send({ kind: "outcome", outcome: outcome("a") });
    made[0].send({ kind: "end", end: "complete" });
    expect(made.every((w) => w.terminate.mock.calls.length === 1)).toBe(true);
    expect(on.outcome).not.toHaveBeenCalled();
    expect(on.end).not.toHaveBeenCalled();
  });

  it("report no traffic, an error, a script that can't load and a worker that hangs", () => {
    let s = start(2);
    s.made[1].send({ kind: "end", end: "traffic" });
    expect(s.on.end.mock.calls).toEqual([["traffic"]]);
    s = start(1);
    s.made[0].send({ kind: "error", error: "boom" });
    expect(s.on.end.mock.calls).toEqual([["failed"]]);
    s = start(1);
    s.made[0].onerror!({ preventDefault() {} });
    expect(s.on.end.mock.calls).toEqual([["unsupported"]]);
    vi.useFakeTimers();
    s = start(1, 1000);
    s.made[0].send({ kind: "plan", plan });
    vi.advanceTimersByTime(6001);
    expect(s.on.end.mock.calls).toEqual([["time"]]);
    vi.useRealTimers();
  });

  it("are one for a small diagram, and leave most cores free for a large one", () => {
    expect(workerCount(5, 32)).toBe(1);
    expect(workerCount(60, 32)).toBe(3);
    expect(workerCount(60, 8)).toBe(2);
    expect(workerCount(60, 2)).toBe(1);
  });
});
