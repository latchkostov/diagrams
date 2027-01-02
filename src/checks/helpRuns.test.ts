import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DiagramFile } from "../model/types";
import { askHelp, type HelpEvents } from "./helpClient";
import { HELP_RUNS, type HelpBefore, type HelpChange, type HelpKind } from "./helpPlan";
import { helpDone, HelpRuns } from "./helpRuns";
import type { OutageOutcome } from "./outagePlan";
import type { HelpMessage, HelpRequest } from "./outageWorker";

const row = { node: "db", missing: 33, fallback: [], failed: [], recoveredMs: 0 } as unknown as OutageOutcome;
/** In every run the change helps, so it takes all of them. */
const measured = (share: number): HelpBefore => ({
  share,
  there: 1000,
  recoveredMs: 0,
  standIns: {},
  places: { web: -10 * share },
  expectations: [],
});
const RUNS = Array.from({ length: HELP_RUNS }, (_, run) => run);
const changes: HelpChange[] = (["retry", "fallback"] as HelpKind[]).map((kind) => ({ kind, edits: [] }));
const diagram = { nodes: [], edges: [] } as unknown as DiagramFile;

/** The runs with a client that does nothing by itself, and what it was asked. */
function runs() {
  const asked: { on: HelpEvents; done?: readonly HelpKind[]; stop: ReturnType<typeof vi.fn> }[] = [];
  const all = new HelpRuns((_diagram, on, { done }) => {
    const stop = vi.fn();
    asked.push({ on, done, stop });
    return stop;
  });
  const choice = (at: number) =>
    asked[at].on.step({ kind: "choice", choice: { changes, skipped: [] }, watchedMs: 45_000 });
  const after = (at: number, change: HelpKind, run: number) =>
    asked[at].on.step({ kind: "after", change, run, outcome: measured(0) });
  const before = (at: number) =>
    RUNS.forEach((run) => asked[at].on.step({ kind: "before", run, outcome: measured(33) }));
  return { all, asked, choice, after, before };
}

it("keeps what was tried when it stops, drops half a change, and goes on with the rest", () => {
  const { all, asked, choice, after, before } = runs();
  all.start(row, diagram, null);
  expect(all.get(row)).toEqual({ running: true });
  choice(0);
  before(0);
  for (const run of RUNS.slice(1)) after(0, "retry", run);
  expect(helpDone(all.get(row)!.tried)).toEqual([]);
  after(0, "retry", 0);
  after(0, "fallback", 0);
  expect(all.stop()).toBe(true);
  expect(asked[0].stop).toHaveBeenCalled();
  expect(all.get(row)).toMatchObject({ running: false, early: "stop" });
  expect(all.stop()).toBe(false);

  all.start(row, diagram, null);
  expect(asked[1].done).toEqual(["retry"]);
  expect(all.get(row)!.tried!.after.fallback).toBeUndefined();
  choice(1);
  for (const run of RUNS) after(1, "fallback", run);
  asked[1].on.end("complete");
  expect(all.get(row)).not.toHaveProperty("early");
  expect(helpDone(all.get(row)!.tried)).toEqual(["retry", "fallback"]);
});

it("a Stop after the last result left nothing out, and another outage stops the one before", () => {
  const { all, asked, choice, after, before } = runs();
  all.start(row, diagram, null);
  choice(0);
  before(0);
  for (const kind of ["retry", "fallback"] as const) RUNS.forEach((run) => after(0, kind, run));
  all.stop("closed");
  expect(all.get(row)).not.toHaveProperty("early");
  const other = { ...row, node: "api" };
  all.start(other, diagram, null);
  all.start(row, diagram, null);
  expect(asked[1].stop).toHaveBeenCalled();
  expect(all.get(other)).toMatchObject({ running: false, early: "stop" });
});

class FakeWorker {
  onmessage: ((e: { data: HelpMessage }) => void) | null = null;
  onerror: ((e: { preventDefault(): void }) => void) | null = null;
  request?: HelpRequest;
  terminate = vi.fn();
  postMessage(request: HelpRequest) {
    this.request = request;
  }
  end(end: Extract<HelpMessage, { kind: "end" }>["end"]) {
    this.onmessage!({ data: { kind: "end", end } });
  }
}
function ask(workers: number) {
  const made: FakeWorker[] = [];
  const on = { step: vi.fn(), end: vi.fn() };
  const create = () => (made.push(new FakeWorker()), made.at(-1) as unknown as Worker);
  const stop = askHelp(diagram, on, { node: "db", workers, create, wallMs: 1000 });
  return { made, on, stop };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("shares the runs between two workers at most", () => {
  expect(ask(2).made.map((w) => w.request!.help.runs)).toEqual([
    RUNS.filter((run) => run % 2 === 0),
    RUNS.filter((run) => run % 2),
  ]);
  expect(ask(1).made.map((w) => w.request!.help.runs)).toEqual([RUNS]);
  expect(ask(3).made).toHaveLength(2);
});

it("ends once, when both have, with what one of them couldn't do", () => {
  const a = ask(2);
  a.made[0].end("time");
  expect(a.on.end).not.toHaveBeenCalled();
  a.made[1].end("complete");
  expect(a.on.end.mock.calls).toEqual([["time"]]);
  const b = ask(2);
  b.made[0].end("tooBig");
  b.made[1].end("complete");
  expect(b.on.end.mock.calls).toEqual([["tooBig"]]);
  expect(b.made.every((w) => w.terminate.mock.calls.length)).toBe(true);
});

it("gives up on a worker that never answers, and says nothing after Stop", () => {
  const a = ask(1);
  vi.advanceTimersByTime(6001);
  expect(a.on.end).toHaveBeenCalledWith("time");
  const b = ask(1);
  b.stop();
  b.made[0].end("complete");
  vi.advanceTimersByTime(10_000);
  expect(b.on.end).not.toHaveBeenCalled();
  const c = ask(1);
  c.made[0].onerror!({ preventDefault() {} });
  expect(c.on.end).toHaveBeenCalledWith("unsupported");
});
