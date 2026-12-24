import { withCatalogs } from "../../i18n/surfaces";

// The inspector surfaces that render its fields' and simulation words, each with the catalogs it renders: they
// arrive together, and share their surface's placeholder, failure and Retry (docs/I18N.md). A .ts module, so the
// component modules export only components (Fast Refresh).

export const loadNodeSimulation = () =>
  withCatalogs(
    ["simulation", "inspector"],
    import("./SimulationFields").then((m) => m.NodeSimulation),
  );
export const loadCallWaitFields = () =>
  withCatalogs(
    ["simulation", "inspector"],
    import("./CallWaitFields").then((m) => m.CallWaitFields),
  );
export const loadEdgePanel = () =>
  withCatalogs(
    ["simulation", "inspector"],
    import("./EdgePanel").then((m) => m.EdgePanel),
  );
export const loadMultiPanel = () =>
  withCatalogs(
    ["simulation", "inspector"],
    import("./MultiPanel").then((m) => m.MultiPanel),
  );
