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
  // By hand, for 1,051.2 and 105.12 million questions of 55 ms and 10,005 ms (5 ms of it waiting for the table):
  // $2 a million at the API, $0.50 at the function and at the table, and $0.00001 a GB-second for half a GB.
  expect(short.total!).toBeCloseTo(1051.2 * (2 + 0.5 + 0.5) + 1051.2e6 * 0.055 * 0.5 * 0.00001, 6);
  expect(long.total!).toBeCloseTo(105.12 * (2 + 0.5 + 0.5) + 105.12e6 * 10.005 * 0.5 * 0.00001, 6);
  expect([short.total!, long.total!].map((n) => n.toFixed(2))).toEqual(["3442.68", "5573.99"]);
  expect(short.rows.reduce((a, b) => (a.cost! > b.cost! ? a : b)).id).toBe("api");
  expect(long.rows.reduce((a, b) => (a.cost! > b.cost! ? a : b)).id).toBe("status");
});
