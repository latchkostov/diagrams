import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DiagramFile, Simulation } from "../../model/types";
import { levelsFor, type Reading, type TryPlan } from "./plan";
import { aboutWords, shown, tryWords } from "./words";
import { TryRuns, tryRunsOf, type Workload } from "./tryRuns";
import type { TryMessage, TryRequest } from "./tryWorker";

const diagram: DiagramFile = {
  format: "diagrams/v2",
  title: "D",
  nodes: [{ id: "api", stencil: "service.go", label: "API", x: 0, y: 0 }],
  edges: [],
};
const simulation = { id: "s", title: "Sale", traffic: [] } as Simulation;
const workload: Workload = { diagram, simulation, own: false };
const plan: TryPlan = {
  base: simulation,
  own: false,
  ...levelsFor(1),
  peak: 10,
  judged: [],
  exact: [],
  fromMs: 0,
};
const good: Reading = { signs: [], missed: [], scale: 1, playedMs: 60_000 };

class FakeWorker {
  onmessage: ((e: MessageEvent<TryMessage>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  sent: TryRequest[] = [];
  terminate = vi.fn();
  postMessage(request: TryRequest) {
    this.sent.push(request);
  }
  say(data: TryMessage) {
    this.onmessage?.({ data } as MessageEvent<TryMessage>);
  }
  played(level: number, run: number, reading = good) {
    const traffic = plan.levels[level];
    this.say({
      kind: "played",
      next: { level, run },
      reading,
      simulation: { ...simulation, seed: 1 + run, multipliers: { traffic } },
    });
  }
}
let workers: FakeWorker[];
let runs: TryRuns;
beforeEach(() => {
  vi.useFakeTimers();
  workers = [];
  runs = new TryRuns(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
});
afterEach(() => void vi.useRealTimers());

it("plays in a worker, says where it is, and ends it with the answer", () => {
  runs.start(workload);
  const [worker] = workers;
  expect(worker.sent).toEqual([{ ...workload, wallMs: 60_000 }]);
  worker.say({ kind: "plan", plan });
  worker.say({ kind: "playing", next: { level: plan.start, run: 0 } });
  expect(runs.get()).toMatchObject({ status: "running", next: { level: plan.start, run: 0 } });
  worker.played(plan.start, 0);
  worker.say({ kind: "end", end: "complete" });
  expect(runs.get()).toMatchObject({ status: "done" });
  expect(runs.get()).not.toHaveProperty("early");
  expect(worker.terminate).toHaveBeenCalled();
});

it("keeps what it found when someone stops it, and hears nothing more", () => {
  runs.start(workload);
  workers[0].say({ kind: "plan", plan });
  workers[0].played(plan.start, 0);
  expect(runs.stop()).toBe(true);
  expect(workers[0].terminate).toHaveBeenCalled();
  expect(runs.get()).toMatchObject({ status: "done", early: "stop" });
  workers[0].played(plan.start, 1);
  const view = runs.get();
  expect(view.status === "done" && view.played.get(plan.start)?.[1]).toBeUndefined();
  expect(runs.stop(), "nothing is left to stop: Esc closes the panel").toBe(false);
});

it("says that it was stopped when nothing was found yet", () => {
  runs.start(workload);
  runs.stop();
  expect(runs.get()).toEqual({ status: "idle", stopped: "stop" });
});

it("starts again from nothing", () => {
  runs.start(workload);
  workers[0].say({ kind: "plan", plan });
  workers[0].played(plan.start, 0);
  runs.start(workload);
  expect(workers[0].terminate).toHaveBeenCalled();
  expect(runs.get()).toEqual({ status: "running" });
});

it("gives up on a worker that never answers", () => {
  runs.start(workload);
  workers[0].say({ kind: "plan", plan });
  vi.advanceTimersByTime(64_000);
  expect(runs.get().status).toBe("running");
  vi.advanceTimersByTime(2_000);
  expect(runs.get()).toEqual({ status: "none", why: "time" });
  expect(workers[0].terminate).toHaveBeenCalled();
});

it("says what stood in the way", async () => {
  for (const [end, why] of [
    ["traffic", "traffic"],
    ["time", "time"],
  ] as const) {
    runs.start(workload);
    workers.at(-1)!.say({ kind: "end", end });
    expect(runs.get()).toEqual({ status: "none", why });
  }
  runs.start(workload);
  workers.at(-1)!.say({ kind: "error", error: "no" });
  expect(runs.get()).toEqual({ status: "none", why: "failed" });
  runs.start(workload);
  workers.at(-1)!.onerror!({ preventDefault() {} } as ErrorEvent);
  expect(runs.get()).toEqual({ status: "none", why: "unsupported" });
  const without = new TryRuns(() => {
    throw new Error("no workers");
  });
  without.start(workload);
  await Promise.resolve();
  expect(without.get()).toEqual({ status: "none", why: "unsupported" });
});

it("says that a confirmation is missing when the second run never came, whatever ended it", () => {
  for (const end of ["stop", "time"] as const) {
    runs.start(workload);
    const worker = workers.at(-1)!;
    worker.say({ kind: "plan", plan: { ...plan, levels: [1], start: 0 } });
    worker.played(0, 0);
    if (end === "stop") runs.stop();
    else worker.say({ kind: "end", end });
    const view = runs.get();
    expect(view).toMatchObject({ status: "done", early: end });
    if (view.status !== "done") return;
    const { headline, notes } = tryWords(
      view,
      (id) => id,
      () => false,
      undefined,
    );
    expect(headline.replace(/[\u2068\u2069]/g, "")).toBe("So far: held at 1×");
    expect(notes.join(" ")).toContain("Not every setting here was checked with a second run.");
    expect(aboutWords(view, null).join(" ")).not.toContain("played again");
  }
});

it("drops the reason why there was no answer when something changes", () => {
  runs.start(workload);
  workers[0].say({ kind: "end", end: "traffic" });
  runs.look(workload);
  expect(runs.get()).toEqual({ status: "none", why: "traffic" });
  runs.look({ ...workload, simulation: { ...simulation, multipliers: { traffic: 2 } } });
  expect(runs.get()).toEqual({ status: "idle" });
  expect(runs.isStale()).toBe(false);
});

it("marks a result when what it measured changes, until the change is undone", () => {
  runs.start(workload);
  workers[0].say({ kind: "plan", plan });
  workers[0].played(plan.start, 0);
  workers[0].say({ kind: "end", end: "complete" });
  const changed = vi.fn();
  runs.subscribe(changed);
  // Another copy of the same, or another name for the simulation, changes nothing.
  runs.look(structuredClone(workload));
  runs.look({ ...workload, simulation: { ...simulation, title: "Renamed" } });
  expect(runs.isStale()).toBe(false);
  expect(changed).not.toHaveBeenCalled();
  runs.look({ ...workload, simulation: { ...simulation, multipliers: { traffic: 2 } } });
  expect(runs.isStale()).toBe(true);
  expect(changed).toHaveBeenCalled();
  runs.look(workload);
  expect(runs.isStale()).toBe(false);
});

it("stops when the diagram changes under it", () => {
  runs.start(workload);
  runs.look({ ...workload, diagram: { ...diagram, nodes: [] } });
  expect(workers[0].terminate).toHaveBeenCalled();
  expect(runs.get()).toEqual({ status: "idle", stopped: "edit" });
});

it("opens exactly the run whose numbers are shown, and stays current for it", () => {
  const two: TryPlan = { ...plan, levels: [1], start: 0 };
  const late: Reading = { ...good, signs: [{ node: "api", what: "refused", atMs: 5, count: 9, share: 0.1 }] };
  runs.start(workload);
  workers[0].say({ kind: "plan", plan: two });
  workers[0].played(0, 0, late);
  workers[0].played(0, 1, { ...late, scale: 2 });
  workers[0].say({ kind: "end", end: "complete" });
  const view = runs.get();
  const at = shown(view as Extract<typeof view, { status: "done" }>)!;
  expect(at).toEqual({ level: 0, run: 1 });
  const opened = runs.simulationOf(at, { id: "traffic", title: "Sale at 1×" })!;
  expect(opened).toMatchObject({ id: "traffic", title: "Sale at 1×", seed: 2 });
  runs.look({ diagram, simulation: opened, own: false });
  expect(runs.isStale()).toBe(true);
  runs.opens(opened, diagram);
  runs.look({ diagram, simulation: opened, own: false });
  expect(runs.isStale()).toBe(false);
  expect(runs.simulationOf({ level: 4, run: 0 }, { id: "x", title: "x" }), "not played").toBeUndefined();
});

it("is kept per Live session", () => {
  const session = {};
  expect(tryRunsOf(session)).toBe(tryRunsOf(session));
  expect(tryRunsOf(session)).not.toBe(tryRunsOf({}));
});
