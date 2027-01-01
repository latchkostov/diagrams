import { t } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import { loadingDialog } from "../interop/ui/loadingDialog";
import { lazyComponent } from "../lib/lazyLoad";

/** Loads when Drill sheet… is pressed in What breaks first?. */
export const DrillSheetDialog = lazyComponent(
  () =>
    withCatalogs(
      ["drillSheet", "exports", "checks"],
      import("./DrillSheetDialog").then((m) => m.DrillSheetDialog),
    ),
  loadingDialog(() => t("whatBreaks.drillSheet")),
);
