import { lazyComponent } from "../lib/lazyLoad";
import { loadingDialog } from "../interop/ui/loadingDialog";
import { t } from "../i18n";

export const OpenApiDialog = lazyComponent(
  () => import("./OpenApiDialog").then((m) => m.OpenApiDialog),
  loadingDialog(() => t("planning.openApiTitle")),
);

export const EndpointEditorDialog = lazyComponent(
  () => import("./EndpointEditorDialog").then((m) => m.EndpointEditorDialog),
  loadingDialog(() => t("planning.endpointEdit")),
);
