import { lazyComponent } from "../lib/lazyLoad";
import { t } from "../i18n";
import { withCatalogs } from "../i18n/surfaces";
import type { StencilAboutProps } from "./StencilAbout";

/**
 * The About text of the inspector and the library drawer: it downloads when one of them first shows it. Retry is in
 * place, because the drawer's backdrop covers the toast that would offer it.
 */
export const LazyStencilAbout = lazyComponent<StencilAboutProps>(
  () =>
    withCatalogs(
      ["stencils", "stencilAbout"],
      import("./StencilAbout").then((m) => m.StencilAbout),
    ),
  ({ testIdPrefix = "stencil" }, { failed, retry }) => (
    <div className="insp-note" role="status" data-testid={`${testIdPrefix}-about-loading`} aria-busy={!failed}>
      {failed ? t("fileDialog.loadFailed") : t("common.loading")}{" "}
      {failed && (
        <button type="button" className="link-btn" onClick={retry} data-testid={`${testIdPrefix}-about-retry`}>
          {t("common.retry")}
        </button>
      )}
    </div>
  ),
);
