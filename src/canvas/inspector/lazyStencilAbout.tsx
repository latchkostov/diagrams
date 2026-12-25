import { lazyComponent } from "../../lib/lazyLoad";
import { t } from "../../i18n";
import { surfaceCatalogs } from "../../i18n/surfaces";
import type { StencilAboutProps } from "../../components/StencilAbout";

export const LazyStencilAbout = lazyComponent<StencilAboutProps>(
  async () => {
    const [m] = await Promise.all([
      import("../../components/StencilAbout"),
      surfaceCatalogs(["stencils", "stencilAbout"]),
    ]);
    return m.StencilAbout;
  },
  (_props, { failed }) => (
    <div role="status" data-testid="inspector.about-loading" aria-busy={!failed}>
      {failed ? t("fileDialog.loadFailed") : t("common.loading")}
    </div>
  ),
  true,
);
