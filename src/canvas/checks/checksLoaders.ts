import { withCatalogs } from "../../i18n/surfaces";

// Findings, fixes and markers read planning, thread and broker words besides their own: their code and both catalogs
// arrive together, and share the surface's failure and Retry (docs/I18N.md).

export const loadChecksUi = () => withCatalogs(["simulation", "checks"], import("../../checks/ui/ChecksCard"));
export const loadChecksMarkers = () =>
  withCatalogs(
    ["simulation", "checks"],
    import("./ChecksMarkers").then((m) => m.ChecksMarkers),
  );
