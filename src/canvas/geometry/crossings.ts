import type { Point } from "./rect";

const turn = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

/** How often lines cross. Touching at an end isn't crossing. */
export function countCrossings(lines: readonly (readonly Point[])[]): number {
  const parts = lines.flatMap((points, line) =>
    points.slice(1).map((b, i) => {
      const a = points[i];
      return { line, a, b, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x) };
    }),
  );
  parts.sort((p, q) => p.left - q.left);
  let n = 0;
  for (let i = 0; i < parts.length; i++) {
    const { line, a, b, right } = parts[i];
    for (let j = i + 1; j < parts.length && parts[j].left < right; j++) {
      const { a: c, b: d } = parts[j];
      if (parts[j].line === line) continue;
      if (Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) continue;
      if (turn(a, b, c) * turn(a, b, d) < -1e-6 && turn(c, d, a) * turn(c, d, b) < -1e-6) n++;
    }
  }
  return n;
}
