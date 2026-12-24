import { expect, it } from "vitest";
import data from "../examples/long-polling-cost.json";
import type { DiagramFile } from "../model/types";
import { validateDiagram } from "../interop/native";
import { costReport } from "./usage";

const diagram = data as DiagramFile;
const [short, long] = diagram.simulations!.map((s) => costReport(diagram, s));
const cost = (r: typeof short, id: string) => r.rows.find((x) => x.id === id)!.cost!;

it("the example prices everything it counts", () => {
  expect(validateDiagram(diagram)).toMatchObject({ ok: true, warnings: [] });
  for (const r of [short, long]) {
    expect(r.missing).toBe(0);
    expect(r.notCounted.map((n) => n.id)).toEqual(["phones"]);
  }
});

it("asks a tenth as often and costs more, because the function is billed while it waits", () => {
  expect(cost(long, "api")).toBeCloseTo(cost(short, "api") / 10, 6);
  expect(cost(long, "status")).toBeGreaterThan(5 * cost(short, "status"));
  expect(short.total!).toBeCloseTo(3417, -2);
  expect(long.total!).toBeCloseTo(5571, -2);
  expect(short.rows.reduce((a, b) => (a.cost! > b.cost! ? a : b)).id).toBe("api");
  expect(long.rows.reduce((a, b) => (a.cost! > b.cost! ? a : b)).id).toBe("status");
});
