import { defineLazySurface } from "../../lib/lazySurface";
import { withCatalogs } from "../../i18n/surfaces";

export const RolloutChip = defineLazySurface({
  id: "live.rollout",
  load: () =>
    withCatalogs(
      ["livePanels"],
      import("./RolloutChip").then((m) => m.RolloutChip),
    ),
  placeholder: {},
  focus: {},
  export: "await",
  retryToast: true,
});
