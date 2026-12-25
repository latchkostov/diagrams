import { t } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import { loadingDialog } from "../interop/ui/loadingDialog";
import { lazyComponent } from "../lib/lazyLoad";

/** Loads when File ▸ Export as ▸ Review report… is chosen: it brings the analysis, the checks and their words. */
export const ReportDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports", "checks", "simulation", "liveView", "livePanels", "inspector"],
      import("./ReportDialog").then((m) => m.ReportDialog),
    ),
  loadingDialog(() => t("export.report")),
);
