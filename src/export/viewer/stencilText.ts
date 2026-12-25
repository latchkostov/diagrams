import type { Stencil } from "../../model/types";

// Offline files stay English. Reuse the catalog instead of carrying its translated copy too. A file carries no stencil
// descriptions, sublabels or vendors (scripts/stencil-table.ts), so there is nothing here to read them with: a viewer
// module that starts to use one fails the build until VIEWER_STENCIL_FIELDS has it.
export const stencilLabel = (s: Stencil): string => s.label;
