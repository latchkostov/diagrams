import { loadingDialog } from "../interop/ui/loadingDialog";
import { withCatalogs } from "../i18n/surfaces";
import { t } from "../i18n";
import { lazyComponent } from "../lib/lazyLoad";

/** Loads when a CSV file is dropped or the command is chosen. */
export const TrafficDialog = lazyComponent(
  () =>
    withCatalogs(
      ["livePanels", "liveView", "simulation"],
      import("./TrafficDialog").then((m) => m.TrafficDialog),
    ),
  loadingDialog(() => t("menu.csvTraffic")),
);
