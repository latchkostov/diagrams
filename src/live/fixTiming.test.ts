import "../sim/cache/cacheRuntime";
import { expect, it, vi } from "vitest";
import payment from "../examples/slow-payment-provider.json";
import storm from "../examples/retry-storm.json";
import type { DiagramFile, Simulation } from "../model/types";
import { cacheStampede } from "../tutorials/catalog/cacheStampede";
import { confirmedCacheFix } from "./cacheFixPlan";
import { LiveController } from "./controller";
import type { TroubleAction } from "./observedTrouble";
import { confirmedResilienceFix } from "./resilienceFixPlan";
import { confirmedThreadFix } from "./threadFixPlan";
import { TroubleTracker } from "./troubleTracker";

// Whether a person is offered a fix must not depend on the moment live view looked, which depends on how fast their
// machine is (CI run 51737919098: the stampede lesson's coach pointed at a button that never came).

/** The lesson's 20 s cut: herds from 0.3, 5.4, 10.7 and 16.2 s; the first begins before any reply is measured. */
function lesson(): { diagram: DiagramFile; simulation: Simulation } {
  if (typeof cacheStampede.start !== "function") throw new Error("Expected the lesson's cut");
  const diagram = cacheStampede.start();
  return { diagram, simulation: diagram.simulations!.find((s) => s.id === "ttl-only")! };
}
const FIRST_MEASURED_HERD = 5380;

const cacheFixAt = (time: number) =>
  confirmedCacheFix({
    context: { revision: 0, origin: { ...lesson(), initialTraffic: false }, controls: [] },
    node: "cdn",
    rule: "launch",
    item: 1,
    edge: "fetch",
    time,
  });

it.each([5390, 6990, 10690, 16260, 20000])(
  "a stampede's fix is confirmed at every moment of every measurable herd (%i ms)",
  (time) => expect(cacheFixAt(time)).toMatchObject({ kind: "cache", step: "coalesce" }),
);

it("the warm-up's herd confirms nothing: the first replies are no baseline to recover to", () =>
  expect(cacheFixAt(1000)).toBeUndefined());

it("a fix that stops helping by the time asked about isn't confirmed, though an earlier herd recovered", () => {
  const { diagram, simulation } = lesson();
  const time = 16260;
  const at = (timeline: Simulation["timeline"]) =>
    confirmedCacheFix({
      context: {
        revision: 0,
        origin: { diagram, simulation: { ...simulation, timeline }, initialTraffic: false },
        controls: [],
      },
      node: "cdn",
      rule: "launch",
      edge: "fetch",
      time,
    });
  expect(at([])).toMatchObject({ step: "coalesce" });
  // From 13 s the origin is too slow for the other products alone, whatever the launch item does.
  expect(at([{ atMs: 13000, action: { do: "props", node: "origin", props: { latencyMs: 1500 } } }])).toBeUndefined();
});

it.each([9000, 13370, 20000])(
  "thread and retry fixes replay the whole run: the moment changes nothing (%i ms)",
  (time) => {
    const d = payment as DiagramFile;
    const action: TroubleAction = { kind: "add-timeout", edge: "pay", deadlineMs: 600 };
    const words = { headline: "", announce: "", detail: "" };
    const trouble = {
      key: "threads-exhausted:checkout",
      kind: "threads-exhausted" as const,
      node: "checkout",
      action,
      ...words,
    };
    const context = {
      revision: 0,
      origin: { diagram: d, simulation: d.simulations![0], initialTraffic: false },
      controls: [],
    };
    expect(confirmedThreadFix({ context, trouble, time })).toEqual(action);

    const retry = structuredClone(storm) as DiagramFile;
    // The example at a tenth of its traffic, within the replay budget (resilienceFixPlan.test.ts).
    retry.nodes[0].props!.ratePerSec = 30;
    retry.nodes[2].props = { ...retry.nodes[2].props, replicas: 1, concurrency: 4 };
    const simulation = structuredClone(retry.simulations![0]);
    simulation.traffic[0].shape = { kind: "constant", ratePerSec: 30, durationMs: 60000 };
    expect(
      confirmedResilienceFix({
        context: { revision: 0, origin: { diagram: retry, simulation, initialTraffic: false }, controls: [] },
        edge: "pay",
        time: time * 3,
      }),
    ).toMatchObject({ kind: "resilience", step: "breaker" });
  },
);

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/**
 * Plays the lesson's run `frame` ms at a time, first `offset`, on a machine whose answers take `delay` ms of the run.
 * The verdict is the real one, as tested above: a fix from the first measurable herd on.
 */
async function play({ frame, offset = 0, delay }: { frame: number; offset?: number; delay: number }) {
  const { diagram, simulation } = lesson();
  const fix = { kind: "cache", node: "cdn", rule: "launch", step: "coalesce" } as TroubleAction;
  const c = new LiveController(diagram);
  let now = 0,
    asked = 0,
    outstanding = 0,
    most = 0;
  const answers: { due: number; send: () => void }[] = [];
  const tracker = new TroubleTracker(
    c,
    (request) =>
      new Promise((resolve) => {
        const cache = request.trouble.action.kind === "cache";
        if (cache) asked++;
        most = Math.max(most, ++outstanding);
        const send = () => {
          outstanding--;
          resolve(cache && request.time >= FIRST_MEASURED_HERD ? fix : undefined);
        };
        answers.push({ due: now + delay, send });
      }),
    () => {},
  );
  const stop = tracker.subscribe(() => {});
  const offered = new Set<number>();
  try {
    c.selectSimulation(simulation);
    c.setPlaying(true);
    for (let step = offset || frame; now < simulation.durationMs!; step = frame) {
      c.advance(step);
      c.publish();
      now = c.getState().snapshot.time;
      while (answers.length && answers[0].due <= now) {
        answers.shift()!.send();
        await settle();
      }
      const trouble = tracker.current();
      if (!trouble) continue;
      // On screen, as TroubleCallout reports it.
      tracker.shown(trouble.key);
      if (trouble.action.kind === "cache") offered.add(c.getState().snapshot.nodes.cdn.cacheDetails!.herd!.expiredAt);
    }
    // What was asked near the end is answered after it, with the run stopped at its last moment.
    while (answers.length) {
      answers.shift()!.send();
      await settle();
    }
    return { asked, most, herds: offered.size, atEnd: tracker.current()?.action.kind };
  } finally {
    stop();
    c.dispose();
  }
}

it.each([
  ["1x", 20, 500],
  ["1x, a slow machine", 50, 3000],
  ["1x, a very slow machine", 50, 6000],
  ["4x", 60, 2000],
  ["4x, a slow machine", 60, 8000],
  ["throttled", 500, 2000],
  ["stopped at each question", 100, 0],
])("a person is offered the stampede's fix whatever frame it was seen in: %s", async (_name, frame, delay) => {
  for (let i = 0; i < 3; i++) {
    const seen = await play({ frame, offset: Math.floor((i * frame) / 3 / 10) * 10, delay });
    // The last herd is still on when the run ends, so the fix stays there to press.
    expect(seen, `offset ${i}`).toMatchObject({ atEnd: "cache", most: 1 });
    // One question for each herd until one is confirmed, never one for each frame.
    expect(seen.asked).toBeLessThanOrEqual(3);
  }
});

it.each([
  ["nothing could be replayed", undefined],
  ["replays solved nothing", { kind: "events", node: "cdn", tried: 2 } as TroubleAction],
])("a stampede no edit fixes is asked about once for each herd, and shown once: %s", async (_, answer) => {
  const { diagram, simulation } = lesson();
  const c = new LiveController(diagram);
  const verify = vi.fn(async () => answer);
  const tracker = new TroubleTracker(c, verify, () => {});
  const stop = tracker.subscribe(() => {});
  const shown = new Set<number>();
  try {
    c.selectSimulation(simulation);
    c.setPlaying(true);
    for (let at = 0; at < 20000; at += 100) {
      c.advance(100);
      c.publish();
      await settle();
      const trouble = tracker.current();
      if (!trouble) continue;
      tracker.shown(trouble.key);
      expect(trouble.action.kind).not.toBe("cache");
      if (trouble.kind === "cache-stampede") shown.add(Math.floor(at / 5000));
    }
    const herds = verify.mock.calls as unknown as [{ trouble: { kind: string } }][];
    expect(herds.filter(([r]) => r.trouble.kind === "cache-stampede")).toHaveLength(4);
    expect([...shown]).toEqual([0, 1]);
  } finally {
    stop();
    c.dispose();
  }
});
