import { withCatalogs } from "../i18n/surfaces";
import { lazyComponent } from "../lib/lazyLoad";

/**
 * The story of a run loads when one has ended. Its own file, because an exported file leaves it out
 * (scripts/interactive-viewer.ts), and not a registered surface (src/lib/lazySurfaces.ts), whose list those files hold.
 */
export const RunStory = lazyComponent(() =>
  withCatalogs(
    ["simulation"],
    import("./RunStory").then((m) => m.RunStory),
  ),
);
