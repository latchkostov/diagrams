// Route presentation and authoring load with routing controls and playback, not file validation.
import {
  ROUTE_MARKERS,
  type RequestRoute,
  type RequestAddress,
  type RouteMarker,
  type TrafficMix,
} from "./requestRouting";
import { SIM_LIMITS } from "./simLimits";

// ---------------------------------------------------------------- appearance

/** Okabe–Ito colour-universal palette: distinct under common colour-vision deficiencies. */
export const ROUTE_PALETTE = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7"] as const;
/** Every colour once per marker before any pair repeats: 28 distinct pairs. */
export const ROUTE_PAIRS = ROUTE_PALETTE.length * ROUTE_MARKERS.length;

export interface RouteLook {
  color: string;
  marker: RouteMarker;
}
export const pair = (index: number): { paletteSlot: number; marker: RouteMarker } => ({
  paletteSlot: index % ROUTE_PALETTE.length,
  marker: ROUTE_MARKERS[Math.floor(index / ROUTE_PALETTE.length) % ROUTE_MARKERS.length],
});
export function hash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** A route's saved colour and marker, or a deterministic one from its id when none was saved. */
export function routeLook(route: Pick<RequestRoute, "id" | "appearance">): RouteLook {
  const a = route.appearance ?? pair(hash(route.id) % ROUTE_PAIRS);
  return { color: ROUTE_PALETTE[a.paletteSlot] ?? ROUTE_PALETTE[0], marker: a.marker };
}

/** "POST /orders" (method and path); a label, when given, names it in lists. */
export const addressText = (address: Pick<RequestAddress, "method" | "path">) => `${address.method} ${address.path}`;

/** A rates-mode mix with every row × factor (the Inputs panel's entry rate, Traffic ×): one scaling, all rows. */
export function scaleMix(mix: TrafficMix, factor: number): TrafficMix {
  if (mix.mode !== "rates") return mix;
  const f = Number.isFinite(factor) ? Math.max(0, factor) : 1;
  return {
    mode: "rates",
    entries: mix.entries.map((e) => ({ ...e, ratePerSec: Math.min(SIM_LIMITS.ratePerSec, e.ratePerSec * f) })),
  };
}
