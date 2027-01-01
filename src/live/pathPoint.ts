// Where a dot is on a sampled edge path (./pathSampler.ts), for whatever draws it.
import { type PathSamples } from "./pathSampler";

/** Writes the point at fraction `t` (0..1) of the path into `out` (no allocation). */
export function pointOnSamples(s: PathSamples, t: number, out: { x: number; y: number }): { x: number; y: number } {
  const n = s.points.length / 2 - 1;
  const f = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const k = f - i;
  const a = i * 2;
  out.x = s.points[a] + (s.points[a + 2] - s.points[a]) * k;
  out.y = s.points[a + 1] + (s.points[a + 3] - s.points[a + 1]) * k;
  return out;
}

/** Index of the sample at or before fraction `t`. Trails walk samples from here back to their tail. */
export function sampleIndex(s: PathSamples, t: number): number {
  const n = s.points.length / 2 - 1;
  return Math.min(n, Math.max(0, Math.floor(Math.min(1, Math.max(0, t)) * n)));
}
