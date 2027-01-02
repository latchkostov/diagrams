import { afterAll, describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { validateDiagram } from "../interop/native";
import { LiveController } from "../live/controller";
import { currentHealth } from "../live/healthWindow";
import { runEndResult } from "../live/runEndResult";
import data from "./charged-twice.json";

const diagram = data as unknown as DiagramFile;
const slow = diagram.simulations![0];
const controller = new LiveController(diagram);
controller.selectSimulation(slow);
afterAll(() => controller.dispose());

type Side = "top" | "bottom";
function at(side: Side, seconds: number) {
  controller.seek(seconds * 1000);
  const { nodes } = controller.getState().snapshot;
  return { orders: nodes[`${side}-orders`], payments: nodes[`${side}-payments`], bank: nodes[`${side}-bank`] };
}

it("is valid", () => {
  expect(validateDiagram(diagram).ok).toBe(true);
});

/** What each note says is so at its second. */
const SAYS: Record<string, () => void> = {
  // "each with 2 orders a second"
  1: () => {
    for (const side of ["top", "bottom"] as const)
      expect(at(side, 6).orders.processed - at(side, 3).orders.processed).toBe(6);
  },
  // "a charge takes 1.25 seconds instead of 0.25"
  6.5: () => {
    for (const side of ["top", "bottom"] as const)
      expect(diagram.nodes.find((n) => n.id === `${side}-bank`)!.props!.latencyMs).toBe(250);
    expect(slow.timeline!.filter((s) => s.action.do === "fault" && s.atMs === 7000)).toHaveLength(2);
  },
  // "gives up after a second and tries again. But the first try goes on, and the card is charged."
  10.5: () => {
    expect(at("top", 8).bank.processed).toBe(at("top", 7).bank.processed);
    expect(at("top", 9).bank.processed).toBeGreaterThan(at("top", 8).bank.processed);
  },
  // "the second try charges the card again. Both tries take too long, so the order fails all the same."
  13: () => {
    const [was, now] = [at("top", 13), at("top", 18)];
    expect(now.bank.processed - was.bank.processed).toBe(20);
    expect(now.bank.repeated! - was.bank.repeated!).toBe(10);
    expect(now.orders.failed - was.orders.failed).toBe(10);
    expect(now.orders.processed).toBe(was.orders.processed);
  },
  // "one charge, and the order goes through"
  16: () => {
    const [was, now] = [at("bottom", 13), at("bottom", 18)];
    expect(now.bank.processed - was.bank.processed).toBe(10);
    expect(now.orders.processed - was.orders.processed).toBe(10);
    expect(now.orders.failed).toBe(0);
  },
  // "That was all 60 orders. At the top 24 were charged twice, and 22 of those failed. At the bottom Payments skipped 24 copies"
  31: () => {
    for (const seconds of [31, 41]) {
      const [top, bottom] = [at("top", seconds), at("bottom", seconds)];
      expect(at("top", seconds).orders.processed + top.orders.failed).toBe(60);
      // The red label counts what was lost in the last 10 seconds: a number of its own beside "22".
      expect([
        currentHealth(top.orders).dropped,
        currentHealth(controller.getState().snapshot.nodes["top-shop"]).dropped,
      ]).toEqual([0, 0]);
      expect(top.bank.repeated).toBe(24);
      expect(top.orders.failed).toBe(22);
      expect(bottom.payments.skipped).toBe(24);
      expect([bottom.payments.repeated, bottom.bank.repeated]).toEqual([undefined, undefined]);
    }
  },
};
describe("every note is true when it's shown", () => {
  const notes = slow.timeline!.filter((s) => s.action.do === "note").map((s) => String(s.atMs / 1000));
  it("and has a check", () => expect(notes.sort()).toEqual(Object.keys(SAYS).sort()));
  it.each(Object.entries(SAYS))("at %s s", (_, check) => check());
});

it("has one goal that fails at the top and holds at the bottom", () => {
  expect(at("top", 41).bank.processed).toBe(84);
  expect(at("bottom", 41).bank.processed).toBe(60);
  expect(slow.expectations!.map((e) => e.value)).toEqual([60, 60]);
});

it("ends with what it cost, not with a recovery or a queue it never had", () => {
  controller.seek(41_000);
  expect(runEndResult(controller.getState(), diagram)?.replace(/[\u2068\u2069]/g, "")).toMatch(/^Lost 22 messages at /);
});
