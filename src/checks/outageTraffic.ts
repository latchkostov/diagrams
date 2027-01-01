import type { Simulation } from "../model/types";
import { trafficRateAt, trafficWindow } from "../sim/simulation";
import { resolveMultiplier, resolveScale } from "../sim/units";
import type { SourceTraffic } from "./outagePlan";

/** When a source's rate can jump or bend. */
function cutsOf({ shape }: Simulation["traffic"][number]): number[] {
  const { startMs, endMs } = trafficWindow(shape);
  if (shape.kind === "spike") return [startMs, shape.atMs, shape.atMs + Math.max(0, shape.peakMs), endMs];
  if (shape.kind !== "ramp") return [startMs, endMs];
  let at = startMs;
  return [startMs, ...shape.stages.map((stage) => (at += Math.max(0, stage.durationMs)))];
}

/** The lowest and highest rate of some profiles together, from the start until `endMs`, and how many that makes. */
function rateIn(profiles: Simulation["traffic"], endMs: number) {
  const cuts = [...new Set([0, endMs, ...profiles.flatMap(cutsOf)])]
    .filter((at) => at >= 0 && at <= endMs)
    .sort((a, b) => a - b);
  const at = (ms: number) => profiles.reduce((sum, { shape }) => sum + trafficRateAt(shape, ms), 0);
  let sum = 0;
  // Between two of them it's a straight line: what it ends at follows from its start and its middle.
  const all = cuts.slice(1).flatMap((to, i) => {
    const [start, middle] = [at(cuts[i]), at((cuts[i] + to) / 2)];
    sum += (middle * (to - cuts[i])) / 1000;
    return [start, Math.max(0, 2 * middle - start)];
  });
  return { low: Math.min(...all), high: Math.max(...all), sum };
}

/**
 * What each source sent in a run, most first: as many as the engine started there (`kinds` are its messages', see
 * commonLuck.ts), and at which rate. A source whose traffic only comes later sent nothing, and isn't here.
 */
export function trafficSent(kinds: readonly string[], simulation: Simulation): SourceTraffic[] {
  const counts = new Map<string, number>();
  for (const kind of kinds) {
    const [node] = JSON.parse(kind) as [string];
    counts.set(node, (counts.get(node) ?? 0) + 1);
  }
  const times = resolveMultiplier(simulation.multipliers?.traffic);
  const scale = resolveScale(simulation.scale);
  return [...counts]
    .map(([node, count]) => {
      const own = simulation.traffic.filter((p) => p.node === node && p.shape.kind !== "burst");
      const { low, high, sum } = rateIn(own, simulation.durationMs!);
      // The rates never make more than this: one that does sent some at a moment of their own.
      const more = count > (sum * times) / scale + 1e-6;
      return {
        node,
        count: count * scale,
        ...(high > 0 && { rate: { low: low * times, high: high * times, ...(more && { more }) } }),
      };
    })
    .sort((a, b) => b.count - a.count);
}
