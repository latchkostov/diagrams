import type { SimRole } from "../model/types";

/** Each simulation role's colour. Its name and description are galleryRoleMeta (src/i18n/galleryRoles.ts). */
export const simRoleMeta: Record<SimRole, { hue: string }> = {
  source: { hue: "#22a06b" },
  topic: { hue: "#8b5cf6" },
  queue: { hue: "#e5a00d" },
  stream: { hue: "#0ea5b7" },
  processor: { hue: "#3b82f6" },
  gateway: { hue: "#14b8a6" },
  store: { hue: "#a1785c" },
  sink: { hue: "#e5484d" },
  none: { hue: "#8a94a6" },
};
