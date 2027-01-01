import { afterEach, describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import { validateDiagram } from "../interop/native";
import { LiveController } from "../live/controller";
import data from "./one-big-shop.json";

const diagram = data as unknown as DiagramFile;
let controller: LiveController | undefined;
afterEach(() => controller?.dispose());

/** What waits at `seconds`, in partition 1 and in the others, and who packs. */
function at(id: string, seconds: number) {
  controller?.dispose();
  controller = new LiveController(diagram);
  controller.selectSimulation(diagram.simulations!.find((s) => s.id === id)!);
  controller.seek(seconds * 1000);
  const { orders, packing } = controller.getState().snapshot.nodes;
  const { replicas, activeReplicas } = packing;
  return { lag: orders.backlog, parts: controller.partitionLag("orders"), replicas, activeReplicas };
}
/** Orders more that wait, each second from one moment to another. */
const grows = (from: number, to: number) => (at("more-readers", to).lag - at("more-readers", from).lag) / (to - from);

it("is valid", () => {
  expect(validateDiagram(diagram).ok).toBe(true);
});

/** What each note says is so at its second. `null`: it only says what the settings are. */
const SAYS: Record<string, Record<string, (() => void) | null>> = {
  "more-readers": {
    1: null,
    // "orders pile up, nearly all of them in partition 1"
    8: () => {
      const { parts, replicas } = at("more-readers", 8);
      expect(replicas).toBe(3);
      expect(parts).toMatchObject({ partition: 1, partitions: 6 });
      expect(parts!.waiting).toBeGreaterThan(25);
      expect(parts!.others).toBeLessThanOrEqual(2);
    },
    // "They get 14 orders a second, and a reader packs 10."
    14: () => expect(grows(4, 14)).toBeCloseTo(24 * 0.6 - 10, 0),
    21.5: () => expect(at("more-readers", 21.5)).toMatchObject({ replicas: 6, activeReplicas: 6 }),
    // "about 2 a second, where it was more than 4"
    30: () => {
      const before = grows(5, 19);
      expect(before).toBeGreaterThan(4);
      expect(before).toBeLessThan(5);
      expect(Math.round(grows(21, 30))).toBe(2);
    },
    // "Six readers have nothing to read."
    41.5: () => expect(at("more-readers", 41.5)).toMatchObject({ replicas: 12, activeReplicas: 6 }),
    // "as fast as with 6 readers"
    51: () => {
      expect(Math.round(grows(42, 51))).toBe(2);
      expect(at("more-readers", 60).parts!.others).toBeLessThanOrEqual(2);
    },
  },
  "spread-evenly": {
    1: null,
    14: () => {
      for (const second of [14, 30, 45]) expect(at("spread-evenly", second)).toMatchObject({ lag: 0, replicas: 3 });
      expect(at("spread-evenly", 14).parts).toBeUndefined();
    },
    28: null,
  },
};
describe("every note is true when it's shown", () => {
  it.each(diagram.simulations!.map((s) => [s.id, s] as const))("%s", (id, { timeline }) => {
    const notes = timeline!.filter((s) => s.action.do === "note").map((s) => String(s.atMs / 1000));
    expect(notes.sort()).toEqual(Object.keys(SAYS[id]).sort());
    for (const second of notes) SAYS[id][second]?.();
  });
});
