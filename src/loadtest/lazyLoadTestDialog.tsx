import { t } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import { loadingDialog } from "../interop/ui/loadingDialog";
import { lazyComponent } from "../lib/lazyLoad";

/** Loads when File ▸ Export as ▸ Load test with k6… is chosen, or a results file is opened. */
export const LoadTestDialog = lazyComponent(
  () =>
    withCatalogs(
      ["loadTest", "simulation"],
      import("./LoadTestDialog").then((m) => m.LoadTestDialog),
    ),
  loadingDialog(() => t("export.loadTest")),
);
