import { beforeAll, describe, expect, it, vi } from "vitest";
import type { DeployFault } from "../model/faults";
import type { DiagramFile } from "../model/types";
import { snapshotDigest } from "../sim/digest";
import { randomDraws } from "../sim/engine";
import { advanceHeadless, createHeadlessRun } from "../sim/headless";
import { playedDiagram } from "../sim/playedDiagram";
import { loadScaling } from "../sim/scalingBridge";
import type { SimEngine } from "../sim/types";
import { buildJourney } from "../trace/journey";
import { stencilRole } from "../stencils/roles";
import { line, node, whole } from "../test/additionWorlds";
import { confirmedCacheFix } from "./cacheFixPlan";
import { LiveController } from "./controller";
import { compareStrategies } from "./deploy/compare";
import { AFTER_MS, replayByHand } from "./deploy/handRun";
import { replayLive } from "./deploy/replay";
import { confirmedResilienceFix } from "./resilienceFixPlan";
import { buildScript } from "./slowmo/script";
import { confirmedThreadFix } from "./threadFixPlan";

// One run of Free play with a consumer that joined, messages sent into it by hand, a deployment on it, one on what it
// calls and a fix: everything that plays it again has to see the run that was seen.

const start: DiagramFile = {
  format: "diagrams/v2",
  title: "Shop",
  planning: { revision: "p4-w4" },
  nodes: [
    node("src", "client.user", { ratePerSec: 20 }),
    node("bus", "kafka.topic"),
    node("api", "service.dotnet", { concurrency: 20, latencyMs: 20 }),
    node("price", "service.dotnet", { concurrency: 50, latencyMs: 50, jitter: 0 }),
  ],
  edges: [line("src", "bus"), line("src", "api", "sync"), line("api", "price", "sync")],
} as DiagramFile;
const all = whole({
  diagram: start,
  added: {
    nodes: [node("worker", "service.dotnet", { concurrency: 30, latencyMs: 20, jitter: 0 })],
    edges: [line("bus", "worker"), line("worker", "price", "sync", { caller: { deadlineMs: 120 } })],
  },
});
const slow: DeployFault = { kind: "deploy", node: "price", strategy: "canary", factor: 10, rollbackSlower: 3 };
const bad: DeployFault = { kind: "deploy", node: "worker", strategy: "rolling", rate: 0.5, rollbackAt: 5 };
const digest = (engine: SimEngine) => snapshotDigest(engine.snapshot(), randomDraws(engine));

beforeAll(() => loadScaling());

/** Live itself: what `acts` does at its times, until then. */
function live(acts: Record<number, (c: LiveController) => void>, until: number) {
  const c = new LiveController(start, { replayDelayMs: 0 });
  c.setTraffic(true);
  c.setPlaying(true);
  for (let at = 0; at < until; at += 100) {
    acts[at]?.(c);
    c.advance(100);
  }
  return c;
}
const join = (c: LiveController) => expect(c.updateDiagram(all)).toBe("joined");

describe("a run that a consumer joined, played again", () => {
  it("has the messages that were sent into it by hand, and the change that was made there", () => {
    const c = live(
      {
        3000: join,
        4000: (c) => c.inject("worker", 100),
        5000: (c) => c.setFault(bad),
        6000: (c) => c.setNodeProps("worker", { replicas: 2 }),
      },
      12_000,
    );
    const context = c.verificationContext();
    const replay = replayLive(context, { remaining: 1e7 });
    replay.play(12_000, () => true);
    const headless = createHeadlessRun(playedDiagram(context), context.origin.simulation, { remaining: 1e7 }, context);
    advanceHeadless(headless, 12_000);
    const seen = digest(c["engine"]);
    expect(digest(replay.engine)).toBe(seen);
    expect(digest(headless.engine)).toBe(seen);
    expect(playedDiagram(context)).toEqual({ ...start, nodes: all.nodes, edges: all.edges });
  });

  it("plays a changed diagram when one is being tried, not the one it started with", () => {
    const context = live({ 3000: join }, 4000).verificationContext();
    const answered = (d: DiagramFile) => {
      const run = createHeadlessRun(d, context.origin.simulation, { remaining: 1e7 }, context);
      advanceHeadless(run, 12_000);
      const { price, worker } = run.engine.snapshot().nodes;
      expect(worker.processed).toBeGreaterThan(0);
      return price.processed;
    };
    const played = playedDiagram(context);
    const busy = (d: DiagramFile) => ({
      ...d,
      nodes: d.nodes.map((n) => (n.id === "src" ? { ...n, props: { ...n.props, ratePerSec: 40 } } : n)),
    });
    expect(answered(busy(played))).toBeGreaterThan(answered(played) * 1.5);
    // With what joined in it or not.
    expect(answered(busy(start))).toBe(answered(busy(played)));
  });

  it("names it in the report of a deployment it calls, and compares one of its own", async () => {
    const c = live({ 3000: join, 6000: (c) => c.setFault(slow) }, 20_000);
    const rollout = c.realSnapshot().nodes.price.rollout!;
    const gaveUp = c.realSnapshot().edges["worker-price"].calls!.timedOut;
    expect(gaveUp).toBeGreaterThan(5);
    const replay = replayByHand(
      c.verificationContext(),
      { fault: slow, startMs: rollout.startedAt },
      { remaining: 1e7 },
    );
    replay.play(rollout.endedAt! + AFTER_MS, () => true);
    const report = replay.report()!;
    expect(report.callers).toContain("worker");

    const own = live({ 3000: join, 6000: (c) => c.setFault(bad) }, 20_000);
    const compared = await compareStrategies(own.verificationContext(), { fault: bad, startMs: 6000 }, () => false);
    const row = compared?.rows.find((r) => r.strategy === bad.strategy);
    const { served, failed } = own.realSnapshot().nodes.worker.rollout!;
    expect(row).toMatchObject({ met: served });
    expect(row!.failed).toBeGreaterThanOrEqual(failed);
  });

  it("claims nothing about a change to what joined it", () => {
    const c = live({ 3000: join, 5000: (c) => c.setFault({ kind: "slow", node: "price", factor: 10 }) }, 15_000);
    const context = c.verificationContext();
    const proven = vi.fn();
    const failed = vi.fn();
    const trouble = (node: string, edge: string) => ({
      key: `threads-exhausted:${node}`,
      kind: "threads-exhausted" as const,
      node,
      headline: "",
      announce: "",
      detail: "",
      action: { kind: "free-thread" as const, edge },
    });
    const said = { proven, failed };
    expect(confirmedThreadFix({ context, time: 15_000, trouble: trouble("worker", "worker-price") }, said)).toBe(
      undefined,
    );
    expect(confirmedResilienceFix({ context, time: 15_000, edge: "worker-price", ...said })).toBe(undefined);
    expect(confirmedCacheFix({ context, time: 15_000, node: "worker", rule: "r", ...said })).toBe(undefined);
    expect(proven).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    // What was there from the start is still tried.
    confirmedThreadFix({ context, time: 15_000, trouble: trouble("api", "api-price") }, said);
    expect(proven.mock.calls.length + failed.mock.calls.length).toBeGreaterThan(0);
  });

  it.each(["kafka.topic", "aws.sqs"])("doesn't say that a message is still kept once it was read (%s)", (stencil) => {
    const d = { ...start, nodes: start.nodes.map((n) => (n.id === "bus" ? { ...n, stencil } : n)) };
    const c = new LiveController(d, { replayDelayMs: 0 });
    c.setTraffic(true);
    c.setPlaying(true);
    for (let at = 0; at < 1000; at += 100) c.advance(100);
    const { tracer } = c["engine"];
    const kept = () =>
      tracer
        .recent()
        .map(({ rootId }) => (tracer.followRoot(rootId), tracer.current()!))
        .find((trace) => trace.steps.some((s) => s.kind === "park"))!;
    const before = kept();
    expect(buildJourney(before, start).kept).toEqual(["bus"]);
    c.updateDiagram({ ...all, nodes: [...d.nodes, all.nodes.at(-1)!] });
    for (let at = 0; at < 5000; at += 100) c.advance(100);
    tracer.followRoot(before.rootId);
    const after = tracer.current()!;
    expect(after.done).toBe(true);
    expect(buildJourney(after, all).kept).toEqual([]);
    const words = JSON.stringify(
      buildScript({
        trace: after,
        diagram: c.currentDiagram,
        roleOf: (id) => stencilRole(c.currentDiagram.nodes.find((n) => n.id === id)?.stencil ?? ""),
      }),
    );
    expect(words).not.toMatch(/[Nn]obody reads|[Kk]ept in|parked/);
  });
});
