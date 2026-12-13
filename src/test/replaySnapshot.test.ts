import { expect, it } from "vitest";
import type { SimSnapshot } from "../sim/types";
import { assertSameTick, sameSnapshotData } from "./replaySnapshot";

it("recognizes matching ordered snapshot data including null-prototype dictionaries", () => {
  const nodes = Object.assign(Object.create(null), { web: { rates: [0, 2, 3], tag: undefined } });
  const a = { nodes, load: -0 },
    b = { nodes: { web: { rates: [0, 2, 3], tag: undefined } }, load: 0 };
  expect(sameSnapshotData(a, b)).toBe(true);
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
});

it("defers to JSON for differences in values, field order, missing keys and custom serialization", () => {
  const pairs: [unknown, unknown][] = [
    [{ events: [{ id: 1 }] }, { events: [{ id: 2 }] }],
    [
      { a: 1, b: 2 },
      { b: 2, a: 1 },
    ],
    [{ a: 1 }, { a: 1, b: 2 }],
    [{ a: undefined }, {}],
    [NaN, null],
    [[1], [1, 2]],
    [
      [1, 2],
      [2, 1],
    ],
    [[], {}],
    [new Date(0), new Date(1)],
    [Object.defineProperty({}, "toJSON", { value: () => 1 }), {}],
    [Object.assign([], { toJSON: () => 1 }), []],
  ];
  for (const [a, b] of pairs) {
    expect(sameSnapshotData(a, b)).toBe(false);
    expect(sameSnapshotData(b, a)).toBe(false);
  }
});

it("preserves the serialized snapshot failure and catches a draw-only change", () => {
  const base: SimSnapshot = { time: 10, particles: [], nodes: {}, edges: {}, events: [], inSystem: 0 };
  const changed = { ...base, inSystem: 1 };
  const mismatch = () => assertSameTick(changed, base, 3, 3);
  expect(mismatch).toThrow(
    expect.objectContaining({ actual: JSON.stringify(changed), expected: JSON.stringify(base) }),
  );
  expect(() => assertSameTick(base, base, 4, 3)).toThrow(expect.objectContaining({ actual: 4, expected: 3 }));
  // Optional properties with undefined values disappear in the serialized form.
  expect(() => assertSameTick({ ...base, faults: undefined }, base, 3, 3)).not.toThrow();
});
