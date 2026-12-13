import { expect } from "vitest";
import type { SimSnapshot } from "../sim/types";

// A sufficient check for equal JSON on the engine's acyclic, plain snapshot data.
// Preserve insertion order. If anything differs or needs custom serialization,
// let the original JSON assertion decide (and print its usual diff).
export function sameSnapshotData(a: unknown, b: unknown): boolean {
  if (a === null || typeof a !== "object") return a === b && typeof a !== "bigint" && typeof a !== "function";
  if (b === null || typeof b !== "object" || "toJSON" in a || "toJSON" in b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameSnapshotData(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const left = Object.getPrototypeOf(a),
    right = Object.getPrototypeOf(b);
  if ((left !== Object.prototype && left !== null) || (right !== Object.prototype && right !== null)) return false;
  const x = Object.keys(a),
    y = Object.keys(b);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) {
    const key = x[i];
    if (key !== y[i] || !sameSnapshotData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
      return false;
  }
  return true;
}

export function assertSameTick(
  actual: SimSnapshot,
  expected: SimSnapshot,
  actualDraws: number,
  expectedDraws: number,
): void {
  if (!sameSnapshotData(actual, expected)) expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
  if (!Object.is(actualDraws, expectedDraws)) expect(actualDraws).toBe(expectedDraws);
}
