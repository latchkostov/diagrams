import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { collapseAll, createProjection } from "../canvas/summary/project";
import { liveSummary, SummaryRun } from "../canvas/summary/live";
import { toFlow } from "../canvas/convert";
import type { DiagramFile } from "../model/types";
import { LiveController } from "./controller";
import { currentHealth } from "./healthWindow";
import { snapshotContinuity } from "./snapshotContinuity";

// The run is the diagram's, whatever is drawn of it (src/canvas/summary/live.ts): with boundaries collapsed, opened and
// collapsed again as it plays, stops, goes back and starts over, it is the same run to the last event.

const load = (id: string) => JSON.parse(readFileSync(`src/examples/${id}.json`, "utf8")) as DiagramFile;

function play(d: DiagramFile, sim: string, summarized: boolean) {
  const c = new LiveController(d);
  const { nodes, edges } = toFlow(d);
  const all = collapseAll(nodes);
  const seen = new SummaryRun();
  const summary = (ids: string[]) => {
    const drawn = createProjection()(nodes, edges, new Set(ids));
    return (
      drawn &&
      liveSummary(
        drawn,
        () => nodes,
        () => edges,
        seen,
      )
    );
  };
  let live = summarized ? summary(all) : undefined;
  const told: unknown[] = [];
  const frame = (ms: number) => {
    c.advance(ms);
    c.publish();
    const snap = c.snapshot();
    live?.run(snap, c.getState().snapshot, currentHealth, snapshotContinuity);
    const { time, nodes, edges, particles, events, inSystem } = snap;
    told.push(JSON.stringify({ time, nodes, edges, particles, events, inSystem, note: c.getState().run?.note }));
    if (c.getState().run?.waiting) c.resume();
  };
  const collapse = (ids: string[]) => {
    if (!summarized) return;
    live = summary(ids);
    // What the canvas does then: the graph it draws changed, so Live is handed the diagram again. It's the same one.
    expect(c.updateDiagram(structuredClone(d))).toBe("none");
  };
  c.selectSimulation(d.simulations!.find((s) => s.id === sim)!);
  c.setPlaying(true);
  for (let i = 0; i < 60; i++) frame(100);
  collapse([]);
  for (let i = 0; i < 20; i++) frame(100);
  collapse(all.slice(0, 1));
  c.setPlaying(false);
  collapse(all);
  frame(100);
  c.seek(3_000);
  collapse([]);
  c.setPlaying(true);
  for (let i = 0; i < 20; i++) frame(100);
  collapse(all);
  c.restart();
  for (let i = 0; i < 20; i++) frame(100);
  const generation = c.getState().generation;
  c.dispose();
  return { told, generation };
}

describe("a run on a summary", () => {
  it.each([
    ["aws-serverless-orders", "three-pl-outage"],
    ["payments-ledger", "psp-brownout"],
  ])("%s, %s: the same numbers, events and notes as without one", (id, sim) => {
    const d = load(id);
    const plain = play(d, sim, false);
    const summarized = play(d, sim, true);
    expect(summarized.generation).toBe(plain.generation);
    expect(summarized.told.length).toBeGreaterThan(100);
    expect(summarized.told.findIndex((x, i) => x !== plain.told[i])).toBe(-1);
  });
});
