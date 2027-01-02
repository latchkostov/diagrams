import { describe, expect, it } from "vitest";
import { shopAfter, shopBefore } from "../../lab/compareFixture";
import type { DiagramFile, Simulation } from "../../model/types";
import { judge } from "./judge";
import { FREE_PLAY, type Versions } from "./plan";
import { inSingles, playVersions, simulationFor, type RunsEnd, type RunsStep } from "./play";

function play(versions: Versions, simulation: Simulation, options?: Parameters<typeof playVersions>[2]) {
  const steps: RunsStep[] = [];
  const all = playVersions(versions, simulation, options);
  for (;;) {
    const next = all.next();
    if (next.done) return { end: next.value, steps };
    steps.push(next.value);
  }
}
const complete = (end: RunsEnd) => {
  if (end.end !== "complete") throw new Error(end.end);
  return end;
};
const web = (ratePerSec: number, durationMs = 6000): Simulation => ({
  id: "s",
  title: "S",
  traffic: [{ id: "t", node: "web", shape: { kind: "constant", ratePerSec, durationMs } }],
});
const shops: Versions = { older: shopBefore, newer: shopAfter };
const withProps = (d: DiagramFile, id: string, props: Record<string, unknown>): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => (n.id === id ? { ...n, props: { ...n.props, ...props } } : n)),
});

describe("playing two versions", () => {
  it("sends both the same messages, and gives the same numbers every time", () => {
    const first = complete(play(shops, web(20)).end);
    expect(first.pairs).toHaveLength(8);
    for (const { older, newer } of first.pairs) {
      expect(older.sent).toBeGreaterThan(100);
      expect(newer.sent).toBe(older.sent);
      expect(newer.scale).toBe(older.scale);
    }
    expect(complete(play(shops, web(20)).end).pairs).toEqual(first.pairs);
  });

  it("finds no difference at all between a version and itself, with failures by chance", () => {
    const flaky = withProps(shopBefore, "email", { failureRate: 0.3 });
    const { pairs } = complete(play({ older: flaky, newer: structuredClone(flaky) }, web(20)).end);
    for (const { older, newer } of pairs) expect(newer).toEqual(older);
    expect(pairs[0].older).not.toEqual(pairs[1].older);
    const verdicts = judge(pairs)!.rows.map((row) => row.verdict);
    expect(verdicts.every((v) => v === undefined || v === "same")).toBe(true);
  });

  it("shows more messages processed when the newer version delivers them again more often", () => {
    const flaky = (d: DiagramFile, maxDeliveryCount: number) =>
      withProps(withProps(d, "email", { failureRate: 0.5 }), "queue", { maxDeliveryCount });
    const { pairs } = complete(play({ older: flaky(shopBefore, 1), newer: flaky(shopBefore, 8) }, web(5, 40_000)).end);
    for (const { older, newer } of pairs) {
      expect(newer.work.email.processed).toBeGreaterThan(1.5 * older.work.email.processed);
      expect(older.harmed && newer.harmed).toBe(true);
    }
  });

  it("tells how far it is, one run of one version at a time", () => {
    const playing = play(shops, web(5, 2000)).steps.filter((s) => s.kind === "playing");
    expect(playing).toEqual(Array.from({ length: 16 }, (_, done) => ({ kind: "playing", done, total: 16 })));
  });

  it("gives up when the time is over, without half a result", () => {
    let clock = 0;
    expect(play(shops, web(20), { now: () => (clock += 400), wallMs: 1000 }).end).toEqual({ end: "time" });
  });

  it("plays both versions with one seed and one scale, and another seed the second time", () => {
    const [a, b] = [0, 1].map((run) => simulationFor(shops, web(20_000, 60_000), run));
    expect(a.seed).not.toBe(b.seed);
    expect(a.scale).toBeGreaterThan(1);
    expect(b.scale!).toBeGreaterThan(a.scale!);
  });

  it("plays Free play for a shorter time, down to 10 s, rather than with more messages to a dot", () => {
    const free = (rate: number) => inSingles(shops, { ...web(rate, 60_000), id: FREE_PLAY });
    const lasts = (sim: Simulation) => "durationMs" in sim.traffic[0].shape && sim.traffic[0].shape.durationMs;
    expect(lasts(free(5))).toBe(60_000);
    expect(lasts(free(300))).toBeLessThan(60_000);
    for (const run of [0, 1]) expect(simulationFor(shops, free(300), run).scale).toBe(1);
    expect(lasts(free(20_000))).toBe(10_000);
    expect(lasts(inSingles(shops, web(20_000, 60_000)))).toBe(60_000);
  });
});
