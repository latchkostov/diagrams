import type { TimelineMarker } from "../sim/types";
import { placeMarkers, timeToFraction } from "./timelineMath";

export const chartWindow = (time: number, total: number) =>
  Math.min(total, Math.ceil(Math.max(12000, time + 2500) / 1000) * 1000);
export function niceMaximum(value: number): number {
  if (!(value > 0)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 2.5, 5, 10].find((n) => n * magnitude >= value) ?? 10) * magnitude;
}

/** Keep the one-second short-run grid; long runs spend work on visible pixels, not elapsed seconds. */
export function runGrid(end: number, width: number) {
  const seconds = Math.max(0, end / 1000);
  const count = Math.max(1, Math.min(300, Math.floor(width / 8)));
  const step = Math.max(1, Math.ceil(seconds / count));
  const labelStep = Math.max(5, Math.ceil(seconds / 25) * 5);
  return {
    ticks: Array.from({ length: Math.floor(seconds / step) + 1 }, (_, i) => i * step * 1000),
    labels: Array.from({ length: Math.floor(seconds / labelStep) + 1 }, (_, i) => i * labelStep * 1000),
  };
}
export interface FlagGroup {
  kind: "note" | "fault";
  x: number;
  markers: { index: number; marker: TimelineMarker }[];
}
/** Pointer merges within a lane; coarse pointers merge across both lanes to avoid overlapping 44px targets. */
export function groupRunFlags(
  markers: readonly TimelineMarker[],
  total: number,
  width: number,
  gap: number,
  coarse = false,
): FlagGroup[] {
  const groups: FlagGroup[] = [];
  const lastByLane: Partial<Record<FlagGroup["kind"], FlagGroup>> = {};
  for (const [index, marker] of placeMarkers(markers, total).entries()) {
    const kind = marker.kind === "note" ? "note" : "fault";
    const x = timeToFraction(marker.atMs, total) * width;
    const previous = coarse ? groups.at(-1) : lastByLane[kind];
    const last = previous?.markers.at(-1)?.marker;
    if (previous && last && x - timeToFraction(last.atMs, total) * width < gap)
      previous.markers.push({ index, marker });
    else {
      const group: FlagGroup = { kind, x, markers: [{ index, marker }] };
      groups.push(group);
      lastByLane[kind] = group;
    }
  }
  return groups;
}
