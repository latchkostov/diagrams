// @vitest-environment happy-dom
import { ReactFlowProvider } from "@xyflow/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import retryStorm from "../examples/retry-storm.json";
import slowPayment from "../examples/slow-payment-provider.json";
import cacheStampede from "../examples/cache-stampede.json";
import { faultDrillFixture } from "../lab/faultDrillFixture";
import { waitingFixture } from "../lab/waitingFixture";
import type { Fault } from "../model/faults";
import type { DiagramFile, Simulation } from "../model/types";
import { loadScaling } from "../sim/scalingBridge";
import { LiveContext, type LiveUi } from "./context";
import { LiveController } from "./controller";
import { NoteCallout } from "./NoteCallout";
import { tellStory, type StoryMoment, type StoryRequest } from "./storyFacts";
import { storyRequest } from "./storyRequest";
import { storyWords } from "./storyWords";

// Every finding of the review of the first version, as the reviewer described it: on the real engine, in the real
// note, with runs that end by playing.

type Answer = (moments?: StoryMoment[]) => void;
vi.mock("./followCallsClient", () => ({
  followSlowCalls: () => () => {},
  findStory: (request: StoryRequest, answer: Answer) => {
    const moments = tellStory(structuredClone(request));
    const timer = setTimeout(() => answer(moments), 0);
    return () => clearTimeout(timer);
  },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const stops: (() => void)[] = [];
// With what the note loads for a story, so that no test waits for it.
beforeAll(() => Promise.all([loadScaling(), import("./RunStory")]));
afterEach(() => stops.splice(0).forEach((stop) => stop()));

const steady = (node: string, ratePerSec: number, durationMs: number): Simulation["traffic"][number] => ({
  id: node,
  node,
  shape: { kind: "constant", ratePerSec, durationMs },
});
const fault = (atMs: number, f: Fault) => ({ atMs, action: { do: "fault" as const, fault: f } });
const sim = (durationMs: number | undefined, extra: Partial<Simulation>): Simulation => ({
  id: "run",
  title: "Run",
  seed: 7,
  scale: 1,
  durationMs,
  traffic: [],
  ...extra,
});

/** Plays on until `ms`, or the end. */
function play(c: LiveController, ms = Infinity) {
  if (c.getState().run!.done) return;
  c.setSpeed(8);
  c.setPlaying(true);
  for (let i = 0; i < 20_000; i++) {
    const run = c.getState().run!;
    const { time } = c.snapshot();
    if (run.done || time >= ms) break;
    if (run.waiting) c.resume();
    c.advance(Math.min(20, (ms - time) / 8));
    if (i % 20 === 0) c.publish();
  }
  c.setPlaying(false);
  c.publish();
}

async function live(diagram: DiagramFile, simulation: Simulation) {
  const controller = new LiveController(diagram, { replayDelayMs: 0 });
  controller.selectSimulation(simulation);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  stops.push(() => {
    act(() => root.unmount());
    host.remove();
    controller.dispose();
  });
  const show = async () => {
    act(() =>
      root.render(
        <ReactFlowProvider>
          <LiveContext value={{ controller } as unknown as LiveUi}>
            <input name="live-timeline" />
            <NoteCallout state={controller.getState()} docked />
          </LiveContext>
        </ReactFlowProvider>,
      ),
    );
    // The replay itself happens at once here (above): its answer and the first look at the note are all that is awaited.
    for (let i = 0; i < 40 && !host.querySelector("[data-testid^='live-run-story']"); i++)
      await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  };
  const lines = () =>
    [...host.querySelectorAll<HTMLElement>("[data-testid^='live-run-story-'][data-at]")].map((el) => ({
      el,
      at: Number(el.dataset.at),
      jumps: el.tagName === "BUTTON",
      text: el.textContent.replace(/[\u2066-\u2069]/g, ""),
    }));
  await show();
  return { controller, show, lines, host };
}
/** As the End key does it (./RunStrip.tsx). */
const end = (c: LiveController) => {
  const run = c.getState().run!;
  c.seek(Math.round(Math.max(run.totalMs, run.time) / 10) * 10);
};
const counts = (c: LiveController) => JSON.stringify(c.realSnapshot().nodes);

/** Every line that is a button shows its moment as the run had it, and End gives the same end and the same story. */
async function jumpsAreTrue(ui: Awaited<ReturnType<typeof live>>, again: () => LiveController) {
  const { controller, lines, show } = ui;
  const first = lines().map(({ at, text, jumps }) => ({ at, text, jumps }));
  const last = counts(controller);
  for (const [i, { at, jumps }] of first.entries()) {
    if (!jumps) continue;
    act(() => lines()[i].el.click());
    const same = again();
    play(same, at);
    expect(controller.snapshot().time).toBe(at);
    expect(counts(controller)).toBe(counts(same));
    same.dispose();
    end(controller);
    expect(controller.getState().run!.done).toBe(true);
    expect(counts(controller)).toBe(last);
    await show();
    expect(lines().map(({ at, text, jumps }) => ({ at, text, jumps }))).toEqual(first);
  }
  return first;
}
const facts = (diagram: DiagramFile, simulation: Simulation) => {
  const c = new LiveController(diagram, { replayDelayMs: 0 });
  c.selectSimulation(simulation);
  play(c);
  return { c, moments: storyOf(c) };
};
const storyOf = (c: LiveController) => tellStory(storyRequest(c));
const words = (moments: StoryMoment[] | undefined, d: DiagramFile) =>
  moments?.map((m) => `${m.atMs} ${storyWords(m, d).replace(/[\u2066-\u2069]/g, "")}`);

it("1. a jump never drops what was done by hand later", async () => {
  const simulation = sim(6000, { traffic: [steady("caller", 5, 5000)] });
  const ui = await live(faultDrillFixture(), simulation);
  play(ui.controller, 1100);
  ui.controller.setNodeStatus("worker", "down");
  play(ui.controller, 3200);
  ui.controller.setNodeStatus("worker", "up");
  play(ui.controller);
  await ui.show();
  const again = () => {
    const c = new LiveController(faultDrillFixture(), { replayDelayMs: 0 });
    c.selectSimulation(simulation);
    play(c, 1100);
    c.setNodeStatus("worker", "down");
    play(c, 3200);
    c.setNodeStatus("worker", "up");
    return c;
  };
  const told = await jumpsAreTrue(ui, again);
  expect(told.map((l) => l.text)).toEqual([expect.stringMatching(/goes down$/), expect.stringMatching(/is up again$/)]);
  // Not even the last action can be jumped to: a run that was touched has no buttons.
  expect(told.map((l) => l.jumps)).toEqual([false, false]);
});

it("2. a jump never shows a diagram the run didn't have", async () => {
  const ui = await live(waitingFixture(), sim(16_000, { traffic: [steady("source", 20, 16_000)] }));
  play(ui.controller, 8500);
  const more = waitingFixture();
  more.nodes[1].props!.concurrency = 100;
  ui.controller.updateDiagram(more);
  play(ui.controller);
  await ui.show();
  expect(ui.lines().length).toBeGreaterThan(0);
  expect(ui.lines().every((l) => !l.jumps)).toBe(true);
});

it("3. tells how things are after every change of a moment", () => {
  const d = faultDrillFixture();
  const { moments } = facts(
    d,
    sim(5000, {
      timeline: [
        fault(1000, { kind: "node", node: "worker", down: true }),
        fault(2000, { kind: "node", node: "worker", down: false }),
        fault(2000, { kind: "boundary", boundary: "zone-b", down: true }),
      ],
    }),
  );
  expect(words(moments, d)).toEqual(["1000 Worker goes down", "2000 Zone b goes down"]);
});

const storm = (retry: object, extra: Partial<Simulation>) => {
  const d = structuredClone(retryStorm) as unknown as DiagramFile;
  const pay = d.edges.find((e) => e.id === "pay")!;
  const caller = pay.props!.caller as { retry: object };
  caller.retry = { ...caller.retry, ...retry };
  const base = d.simulations!.find((s) => s.id === "three-quick-retries")!;
  return facts(d, { ...base, setup: undefined, expectations: [], seed: 7, ...extra }).moments!.filter(
    (m) => m.kind === "retries",
  );
};
it.each([
  [1, 21_000],
  [5, 9000],
])("4. late retries never claim to double the calls, at scale %i with %i ms between tries", (scale, backoffMs) => {
  const d = retryStorm as unknown as DiagramFile;
  const node = d.simulations!.find((s) => s.id === "three-quick-retries")!.traffic[0].node;
  const told = storm(
    { backoffMs, maxAttempts: 2 },
    {
      scale,
      durationMs: 30_000,
      traffic: [steady(node, 60, 2000)],
      timeline: [fault(0, { kind: "fail", node: "payments", rate: 0.5 })],
    },
  );
  expect(told).toEqual([]);
});

it.each([
  [retryStorm, "three-quick-retries", 6840],
  [slowPayment, "three-retries-hold-threads", 10_000],
])("5. retries are told when they have doubled the calls, and not before", (file, id, soonest) => {
  const d = file as unknown as DiagramFile;
  const simulation = { ...d.simulations!.find((s) => s.id === id)!, expectations: [], durationMs: 12_000 };
  const { moments } = facts(d, simulation);
  expect(moments!.find((m) => m.kind === "retries")!.atMs).toBeGreaterThanOrEqual(soonest);
});

it("6. full threads are told from the first moment it is true", () => {
  const d = waitingFixture();
  d.nodes[1].props = { replicas: 1, concurrency: 2, latencyMs: 100, jitter: 0.4 };
  d.nodes[2].props = { latencyMs: 200, api: { latencyMs: 200 }, jitter: 0.2 };
  d.edges[1].props = { travelMs: 25 };
  const { moments } = facts(
    d,
    sim(12_000, {
      seed: 8,
      traffic: [steady("source", 20, 12_000)],
      timeline: [fault(1600, { kind: "slow", node: "partner", factor: 5 })],
    }),
  );
  expect(moments!.find((m) => m.kind === "threads")!.atMs).toBe(850);
});

it("7. a fault that lowers the failures isn't told as failures that start, nor as failures that end", () => {
  const d = faultDrillFixture();
  d.nodes[2].props!.failureRate = 1;
  const { moments } = facts(
    d,
    sim(5000, {
      traffic: [steady("caller", 5, 4000)],
      timeline: [
        fault(1000, { kind: "fail", node: "worker", rate: 0.1 }),
        fault(2000, { kind: "fail", node: "worker", rate: 0 }),
      ],
    }),
  );
  expect(moments).toEqual([]);
});

it("10. tells the first and the last moment", () => {
  const d = structuredClone(cacheStampede) as unknown as DiagramFile;
  const purge = d.simulations!.find((s) => s.id === "hard-purge")!;
  const step = purge.timeline!.find((s) => s.action.do === "fault")!;
  const first = facts(d, { ...purge, expectations: [], durationMs: 3000, timeline: [{ ...step, atMs: 0 }] });
  expect(words(first.moments, d)![0]).toMatch(/^0 The cache of Edge CDN is purged$/);

  const drill = faultDrillFixture();
  drill.nodes[2].props!.status = "down";
  const zone = facts(drill, sim(2000, { timeline: [fault(0, { kind: "boundary", boundary: "zone-b", down: true })] }));
  expect(words(zone.moments, drill)!.sort()).toEqual(["0 Worker is down from the start", "0 Zone b goes down"]);

  const last = facts(
    faultDrillFixture(),
    sim(4000, {
      timeline: [
        fault(1000, { kind: "node", node: "worker", down: true }),
        fault(4000, { kind: "node", node: "worker", down: false }),
      ],
    }),
  );
  expect(words(last.moments, drill)).toEqual(["1000 Worker goes down", "4000 Worker is up again"]);
});

it("11. End brings back the story of a run that outlasts its estimate, and a jump shows the very moment", async () => {
  // Work that drains slowly: the estimate is ten seconds after the traffic.
  const d = waitingFixture();
  d.nodes[1].props = { replicas: 1, concurrency: 1, latencyMs: 10, jitter: 0 };
  const late = sim(undefined, { traffic: [steady("source", 40, 1000)] });
  const ui = await live(d, late);
  play(ui.controller);
  await ui.show();
  const { run } = ui.controller.getState();
  expect(run!.time).toBeGreaterThan(run!.totalMs);
  expect(ui.lines().length).toBeGreaterThan(0);
  const replay = (diagram: DiagramFile, simulation: Simulation) => () => {
    const c = new LiveController(diagram, { replayDelayMs: 0 });
    c.selectSimulation(simulation);
    return c;
  };
  await jumpsAreTrue(ui, replay(d, late));

  const brief = sim(4000, {
    timeline: [
      fault(1000, { kind: "node", node: "worker", down: true }),
      fault(1010, { kind: "node", node: "worker", down: false }),
    ],
  });
  const short = await live(faultDrillFixture(), brief);
  play(short.controller);
  await short.show();
  const told = await jumpsAreTrue(short, replay(faultDrillFixture(), brief));
  expect(told.map((l) => [l.at, l.jumps])).toEqual([
    [1000, true],
    [1010, true],
  ]);
});

it("12. tells nothing of a run whose actions or setup the replay doesn't have", () => {
  const c = new LiveController(faultDrillFixture(), { replayDelayMs: 0 });
  c.selectSimulation(sim(4000, {}));
  play(c, 1000);
  c.setNodeStatus("worker", "down");
  play(c, 2000);
  c.setNodeStatus("worker", "up");
  play(c);
  const asked = storyRequest(c);
  expect(tellStory(asked)).toHaveLength(2);
  expect(tellStory({ ...asked, context: { ...asked.context, controls: [] } })).toBeUndefined();
  const origin = structuredClone(asked.context.origin);
  origin.diagram.nodes[2].props!.latencyMs = 200;
  expect(tellStory({ ...asked, context: { ...asked.context, origin } })).toBeUndefined();
});

// The second review. A to E were wrong lines or jumps; F was a missing one.

const note = (atMs: number) => ({ atMs, action: { do: "note" as const, text: "Look", pause: true } });
const busy = (durationMs: number, extra: Partial<Simulation> = {}) =>
  sim(durationMs, { traffic: [steady("caller", 5, durationMs)], ...extra });
/** The same drill, with the calling service made to send by itself when the traffic switch is on. */
const sending = () => {
  const d = faultDrillFixture();
  d.nodes.find((n) => n.id === "caller")!.props = { ratePerSec: 20 };
  return d;
};

it("A. lines are words only once the traffic was switched on by hand", async () => {
  const outage = fault(1200, { kind: "node", node: "worker", down: true });
  const ui = await live(sending(), busy(4000, { timeline: [outage] }));
  play(ui.controller, 500);
  ui.controller.setTraffic(true);
  play(ui.controller);
  await ui.show();
  expect(ui.lines().map(({ at, jumps }) => [at, jumps])).toEqual([[1200, false]]);

  // Back to before the switch, as on the timeline: the run from there on has the traffic that is on now.
  ui.controller.seek(300);
  play(ui.controller);
  await ui.show();
  expect(ui.lines().map(({ at, jumps }) => [at, jumps])).toEqual([[1200, false]]);
});

it("B. the last and the first moment are read once their pausing notes are passed", async () => {
  const d = faultDrillFixture();
  const last = busy(4000, {
    timeline: [
      fault(1000, { kind: "slow", node: "worker", factor: 2 }),
      fault(4000, { kind: "node", node: "worker", down: true }),
      note(4000),
      fault(4000, { kind: "node", node: "worker", down: false }),
    ],
  });
  const ui = await live(d, last);
  play(ui.controller);
  await ui.show();
  expect(ui.controller.snapshot().nodes.worker.status).toBe("up");
  expect(ui.lines().map((l) => l.text)).toEqual([expect.stringMatching(/slows down/)]);
  // End would stop at that note, without the story.
  expect(ui.lines().map((l) => l.jumps)).toEqual([false]);

  const first = [
    fault(0, { kind: "node", node: "worker", down: true }),
    note(0),
    fault(0, { kind: "node", node: "worker", down: false }),
  ];
  expect(facts(d, busy(2000, { timeline: first })).moments).toEqual([]);
  // What is done by hand while the last note waits is part of the run.
  const { controller } = await live(d, busy(3000, { timeline: [note(3000)] }));
  play(controller, 3000);
  expect(controller.getState().run!.waiting).toBe(true);
  controller.setNodeStatus("worker", "down");
  controller.resume();
  expect(controller.getState().run!.done).toBe(true);
  controller.setNodeStatus("store", "down");
  expect(words(storyOf(controller), d)).toEqual(["3000 Worker goes down"]);
});

it("C. failures that start where the component's own failures end in the same moment aren't told", () => {
  const d = faultDrillFixture();
  d.nodes.find((n) => n.id === "worker")!.props!.failureRate = 1;
  const own = (failureRate: number) => ({
    atMs: 2000,
    action: { do: "props" as const, node: "worker", props: { failureRate } },
  });
  const fewer = [own(0), fault(2000, { kind: "fail", node: "worker", rate: 0.1 })];
  expect(facts(d, busy(4000, { timeline: fewer })).moments).toEqual([]);
  expect(facts(d, busy(4000, { timeline: [...fewer].reverse() })).moments).toEqual([]);
});

it("D. a first try that only ran out of time waiting for a connection isn't the first of two", () => {
  // Of sixty calls, thirty leave in time, and two of those again. The others leave for the first time as second tries.
  const d: DiagramFile = { ...waitingFixture(), planning: { revision: "p3-w2" } };
  d.nodes[1].props = { replicas: 1, concurrency: 100, latencyMs: 1, jitter: 0 };
  d.nodes[2].props = { latencyMs: 20, api: { latencyMs: 20 }, jitter: 0 };
  const retry = { maxAttempts: 2, backoffMs: 50, strategy: "fixed", retryOn: ["transient", "timeout", "throttled"] };
  d.edges[1].props = { travelMs: 10, caller: { deadlineMs: 300, poolConnections: 2, retry } };
  const burst = { id: "all", node: "source", shape: { kind: "burst" as const, count: 60, atMs: 0 } };
  const { moments } = facts(d, sim(12_000, { traffic: [burst] }));
  expect(moments!.filter((m) => m.kind === "retries")).toEqual([]);
});

it("E. a moment the scrubber shows as the end isn't jumped to", async () => {
  const late = [
    fault(1000, { kind: "node", node: "worker", down: true }),
    fault(29_990, { kind: "node", node: "worker", down: false }),
  ];
  const ui = await live(faultDrillFixture(), sim(30_000, { timeline: late }));
  play(ui.controller);
  await ui.show();
  expect(ui.lines().map(({ at, jumps }) => [at, jumps])).toEqual([
    [1000, true],
    [29_990, false],
  ]);
});

it("F. a queue that grows from the start is told after ten seconds", () => {
  const d = waitingFixture();
  const overload = (ms: number) => facts(d, sim(ms, { traffic: [steady("source", 60, ms)] }));
  const told = overload(10_000);
  expect(told.c.realSnapshot().nodes.caller.backlog).toBeGreaterThan(300);
  const queue = told.moments!.find((m) => m.kind === "queue");
  expect(queue).toBeDefined();
  expect(queue!.atMs).toBeLessThan(500);
  expect(overload(9_990).moments!.find((m) => m.kind === "queue")).toBeUndefined();
});

it("G. the end of something that wasn't told isn't told either", () => {
  const d = faultDrillFixture();
  const { moments } = facts(
    d,
    busy(6000, {
      timeline: [
        fault(1000, { kind: "node", node: "worker", down: true }),
        fault(2000, { kind: "slow", node: "worker", factor: 5 }),
        fault(2000, { kind: "fail", node: "worker", rate: 0.5 }),
        fault(3000, { kind: "node", node: "worker", down: false }),
        fault(4000, { kind: "slow", node: "worker", factor: 1 }),
        fault(4000, { kind: "fail", node: "worker", rate: 0 }),
      ],
    }),
  );
  expect(words(moments, d)).toEqual(["1000 Worker goes down", "3000 Worker is up again"]);
});

// The third review.

it("tells a slowdown only when the work gets slower than it was just before", () => {
  const d = faultDrillFixture();
  const slow = (atMs: number, factor: 1 | 2 | 5 | 10) => fault(atMs, { kind: "slow", node: "worker", factor });
  const down = (atMs: number, is: boolean) => fault(atMs, { kind: "node", node: "worker", down: is });
  const hidden = (factor: 5 | 10, ...then: ReturnType<typeof fault>[]) => {
    const timeline = [down(1000, true), slow(1500, factor), down(2000, false), ...then];
    return words(facts(d, busy(7000, { timeline })).moments, d);
  };
  const before = ["1000 Worker goes down", "2000 Worker is up again"];
  expect(hidden(10, slow(3000, 2))).toEqual(before);
  expect(hidden(10, slow(3000, 2), slow(4000, 1))).toEqual(before);
  // It was slow already, so the line says how much slower than normal, and its end is told.
  expect(hidden(5, slow(3000, 10), slow(4000, 2), slow(5000, 1))).toEqual([
    ...before,
    "3000 Worker now takes 10 times as long as normal",
    "4000 Worker now takes 2 times as long as normal",
    "5000 Worker is back to its normal speed",
  ]);
});

it("tells what was taken down by hand before the run went on, beside a boundary that is down from the start", async () => {
  const d = faultDrillFixture();
  const outside = d.nodes.find((n) => n.stencil !== "client.user" && n.group !== "zone-b" && n.id !== "caller")!;
  const zone = fault(0, { kind: "boundary", boundary: "zone-b", down: true });
  const { controller: c } = await live(d, busy(4000, { timeline: [zone] }));
  c.setNodeStatus(outside.id, "down");
  play(c, 1900);
  c.setNodeStatus(outside.id, "up");
  play(c);
  const told = storyOf(c)!.filter((m) => m.kind === "status");
  expect(told.map((m) => [m.atMs, m.node, m.status])).toEqual([
    [0, outside.id, "down"],
    [1900, outside.id, "up"],
  ]);
});

it("a jump passes every note that pauses at its moment, however many", async () => {
  const notes = Array.from({ length: 150 }, () => note(1000));
  const outage = fault(1000, { kind: "node", node: "worker", down: true });
  const ui = await live(faultDrillFixture(), busy(3000, { timeline: [...notes, outage] }));
  play(ui.controller);
  await ui.show();
  expect(ui.lines().map(({ at, jumps }) => [at, jumps])).toEqual([[1000, true]]);
  act(() => ui.lines()[0].el.click());
  expect(ui.controller.getState().run!.waiting).toBe(false);
  expect(ui.controller.snapshot().nodes.worker.status).toBe("down");
});
