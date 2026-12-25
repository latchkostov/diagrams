import { lazyComponent } from "../lib/lazyLoad";
import { t } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import type { StencilAboutProps } from "./StencilAbout";

/** The About text of the inspector and the library drawer: it downloads when one of them first shows it. */
export const LazyStencilAbout = lazyComponent<StencilAboutProps>(
  () =>
    withCatalogs(
      ["stencils", "stencilAbout"],
      import("./StencilAbout").then((m) => m.StencilAbout),
    ),
  ({ testIdPrefix = "stencil" }, { failed }) => (
    <div role="status" data-testid={`${testIdPrefix}-about-loading`} aria-busy={!failed}>
      {failed ? t("fileDialog.loadFailed") : t("common.loading")}
    </div>
  ),
  true,
);
