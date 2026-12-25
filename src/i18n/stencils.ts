import { state, t } from "./core";
import type { Stencil } from "../model/types";

// Display text only. The catalog remains English for file defaults and agent contracts.
// Import from UI/search modules, never from the startup registry or model. Names, subtitles and vendors are core
// (the canvas shows them first); descriptions are in ./stencilDescriptions.ts, with the stencils catalog.
//
// The English of stencil.*Name and stencil.subtitle* (./en.ts) is the stencil's own label and subtitle
// (stencils.test.ts), and the build files their translations under "@" and that English (`stencilText` in
// scripts/i18n-plugin.ts), so no table from stencil to message ships as well.
const translated = (english: string) => (state.c?.[`@${english}`] as string | undefined) ?? english;

export const stencilLabel = (s: Stencil): string => translated(s.label);
export const stencilSubtitle = (s: Stencil): string | undefined => s.defaultSublabel && translated(s.defaultSublabel);
export const vendorLabel = (vendor: string): string =>
  vendor === "Generic" ? t("stencil.vendorGeneric") : vendor === "Client" ? t("stencil.vendorClient") : vendor;
