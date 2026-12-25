import { expect, it } from "vitest";
import { prng } from "../lab/generators";
import { diagramDiff, sameStructure, structuralText } from "./diagramDiff";
import type { DiagramFile } from "./types";

// The AI review, WebMCP, applying a change and the version comparison all ask sameStructure, a quick answer to "are
// these the same once saved?". structuralText, which writes both out, is what the answer has to be.

const random = prng(41);
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
const KEYS = [
  "a",
  "b",
  "x",
  "0",
  "constructor",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "__proto__",
  "toJSON",
  "length",
];
const LEAVES: readonly unknown[] = [
  undefined,
  null,
  NaN,
  Infinity,
  -Infinity,
  0,
  -0,
  1,
  "",
  "0",
  "null",
  "NaN",
  true,
  false,
  () => 1,
  Symbol("s"),
  new Date(0),
  new Date(NaN),
];
const value = (depth = 0): unknown => {
  const kind = depth > 3 ? 0 : random();
  if (kind < 0.45) return pick(LEAVES);
  const size = Math.floor(random() * 4);
  if (kind < 0.7) return Array.from({ length: size }, () => value(depth + 1));
  // As JSON.parse makes them: "__proto__" is a property like any other.
  return Object.fromEntries(Array.from({ length: size }, () => [pick(KEYS), value(depth + 1)]));
};
/** Nearly the same value: properties in another order, and now and then one thing changed. */
const near = (v: unknown): unknown => {
  if (random() < 0.06) return value(3);
  if (Array.isArray(v)) {
    const out = v.map(near);
    if (random() < 0.08) out.push(pick(LEAVES));
    return out;
  }
  if (!v || typeof v !== "object" || v instanceof Date) return v;
  const entries = Object.entries(v).map(([k, x]) => [k, near(x)] as const);
  if (random() < 0.1) entries.push([pick(KEYS), pick(LEAVES)]);
  return Object.fromEntries(entries.reverse());
};

it("says two values are the same exactly when they are saved the same", () => {
  let same = 0;
  for (let i = 0; i < 40_000; i++) {
    const a = value();
    const b = random() < 0.7 ? near(a) : value();
    const expected = structuralText(a) === structuralText(b);
    if (expected) same++;
    if (sameStructure(a, b) !== expected)
      expect.fail(`${String(expected)}: ${structuralText([a])} ${structuralText([b])}`);
  }
  // Enough of both answers to mean something.
  expect(same).toBeGreaterThan(8_000);
  expect(same).toBeLessThan(32_000);
});

it.each<[string, unknown, unknown, boolean]>([
  ["NaN is saved as null", { a: NaN }, { a: NaN }, true],
  ["and so is infinity", [Infinity], [null], true],
  ["a list one longer is another list", [1, undefined], [1], false],
  ["a hole in a list is null", Array(1), [null], true],
  ["a property that's undefined isn't there", { a: 1, b: undefined }, { a: 1 }, true],
  ["one that's null is", { a: null }, {}, false],
  ["a property every object inherits isn't its own", { constructor: Object }, {}, true],
  ["nor the same as one it has", { toString: "x" }, {}, false],
  ["a list isn't the record of its places", ["a"], { 0: "a" }, false],
])("%s", (_, a, b, same) => {
  expect(structuralText(a) === structuralText(b)).toBe(same);
  expect(sameStructure(a, b)).toBe(same);
  expect(sameStructure(b, a)).toBe(same);
});

it("finds no change between two diagrams that hold NaN", () => {
  const d = (): DiagramFile => ({
    format: "diagrams/v1",
    title: "T",
    nodes: [{ id: "a", stencil: "postgres", label: "Store", x: NaN, y: 0 }],
    edges: [],
  });
  expect(diagramDiff(d(), d()).hasChanges).toBe(false);
});
