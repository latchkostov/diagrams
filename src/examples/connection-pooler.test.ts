import { afterAll, describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { validateDiagram } from "../interop/native";
import { LiveController } from "../live/controller";
import data from "./connection-pooler.json";

const diagram = data as unknown as DiagramFile;
const rush = diagram.simulations![0];
const controller = new LiveController(diagram);
controller.selectSimulation(rush);
afterAll(() => controller.dispose());

type Side = "top" | "bottom";
function at(seconds: number) {
  controller.seek(seconds * 1000);
  return controller.getState().snapshot.nodes;
}
/** Orders answered and orders failed, a second, from one moment to another. */
function answers(side: Side, from: number, to: number) {
  const [was, now] = [at(from), at(to)].map((n) => n[`${side}-orders`]);
  return { ok: (now.processed - was.processed) / (to - from), failed: (now.failed - was.failed) / (to - from) };
}
const line = (side: Side, seconds: number) => at(seconds)[`${side}-db`].backlog;

it("is valid", () => {
  expect(validateDiagram(diagram).ok).toBe(true);
});

/** What each note says is so at its second. */
const SAYS: Record<string, () => void> = {
  // "each with 60 orders a second … it can take 100 a second"
  1: () => {
    for (const side of ["top", "bottom"] as const) {
      expect(answers(side, 3, 7)).toEqual({ ok: 60, failed: 0 });
      expect(at(7)[`${side}-db`]).toMatchObject({ queryLimit: 20, backlog: 0 });
      expect(answers(side, 10, 11).ok).toBeCloseTo(100, 0);
    }
  },
  8.5: () => {
    for (const side of ["top", "bottom"] as const) expect(at(9)[`${side}-db`]).toMatchObject({ inFlight: 20 });
  },
  // "After 2 seconds a caller gives up, but its query stays in line and still runs."
  14.5: () => {
    expect(line("top", 14.5)).toBeGreaterThan(300);
    expect(answers("top", 14, 16).failed).toBeGreaterThan(150);
    expect((at(18)["top-db"].processed - at(16)["top-db"].processed) / 2).toBeCloseTo(100, 0);
  },
  // "every answer at the top comes too late. At the bottom about 100 orders a second still go through"
  18: () => {
    expect(answers("top", 15, 20).ok).toBe(0);
    const { ok, failed } = answers("bottom", 15, 20);
    expect(ok).toBeCloseTo(100, 0);
    expect(failed).toBeCloseTo(60, 0);
  },
  23: () => expect(answers("bottom", 23, 30)).toEqual({ ok: 60, failed: 0 }),
  28: () => {
    expect(line("top", 28)).toBeGreaterThan(300);
    expect(answers("top", 24, 34)).toEqual({ ok: 0, failed: 60 });
  },
  // "About 15 seconds after the rush, the top answered in time again." The rush ends at 20.
  41: () => {
    expect(answers("top", 34, 35).ok).toBe(0);
    expect(answers("top", 35, 36).ok).toBeGreaterThan(0);
    expect(answers("top", 41, 45)).toEqual({ ok: 60, failed: 0 });
  },
};
describe("every note is true when it's shown", () => {
  const notes = rush.timeline!.filter((s) => s.action.do === "note").map((s) => String(s.atMs / 1000));
  it("and has a check", () => expect(notes.sort()).toEqual(Object.keys(SAYS).sort()));
  it.each(Object.entries(SAYS))("at %s s", (_, check) => check());
});

it("has one goal that fails at the top and holds at the bottom", () => {
  let most = { top: 0, bottom: 0 };
  for (let second = 1; second <= 45; second++)
    most = { top: Math.max(most.top, line("top", second)), bottom: Math.max(most.bottom, line("bottom", second)) };
  expect(most.top).toBeGreaterThan(600);
  expect(most.bottom).toBeLessThanOrEqual(10);
  expect(rush.expectations!.map((e) => e.value)).toEqual([10, 10]);
});
