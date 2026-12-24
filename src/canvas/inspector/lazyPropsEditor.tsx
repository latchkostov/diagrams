import { defineLazySurface } from "../../lib/lazySurface";
import { withCatalogs } from "../../i18n/surfaces";

/** Free-form properties are only needed after Advanced opens. */
export const PropsEditor = defineLazySurface({
  id: "inspector.properties",
  load: () =>
    withCatalogs(
      ["inspector"],
      import("./PropsEditor").then((m) => m.PropsEditor),
    ),
  placeholder: { size: {}, testId: "inspector.properties-loading" },
  focus: {},
  export: "skip",
  retryToast: true,
});
