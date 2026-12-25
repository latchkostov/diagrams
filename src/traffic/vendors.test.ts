import { expect, it } from "vitest";
import { answer } from "./answer";
import { exports } from "./vendors";

it.each(exports.map((e) => [e.file, e] as const))("%s", async (_, e) => {
  const { asks, curve, layout, reading, rows, hint } = await answer(e.text, { reading: e.reading, ...e.answers });
  expect({
    time: layout.columns[layout.time].name,
    requests: layout.value === null ? null : layout.columns[layout.value].name,
    asks,
    reading,
    peak: Number(curve.peak.toPrecision(4)),
    total: Number(curve.total.toPrecision(6)),
    skipped: rows.skipped,
  }).toEqual({
    time: e.time,
    requests: e.requests,
    asks: e.asks,
    reading: e.reading,
    peak: e.peak,
    total: Number(e.total.toPrecision(6)),
    skipped: e.skipped ?? 0,
  });
  expect(hint === undefined).toBe(e.asks.includes("reading"));
});
