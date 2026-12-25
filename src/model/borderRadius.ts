/** Corner radius of a boundary, and of a zone, whose file gives none (as groups.css and annotations.css have it). */
export const BOUNDARY_RADIUS = 20;
export const ZONE_RADIUS = 18;

/** Untrusted radii never reach CSS. Finite numbers clamp to the inspector's range. */
export function borderRadius(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(40, value)) : undefined;
}
