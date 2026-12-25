import { defineLazySurface } from "../../lib/lazySurface";
import { withCatalogs } from "../../i18n/surfaces";
import { loadScaling } from "../../sim/scalingBridge";
import { InjectLoading } from "../InjectLoading";

// Deploying a new version: each part arrives when it is first needed. The chip on a card has its own file
// (./lazyRolloutChip.tsx), because an exported file shows it and leaves these out (scripts/interactive-viewer.ts).

export const DeployDialog = defineLazySurface({
  id: "live.deploy",
  // The rollout itself comes with the scaling policies, and the engine can't wait for it later.
  load: () =>
    Promise.all([
      withCatalogs(
        ["livePanels"],
        import("./DeployDialog").then((m) => m.DeployDialog),
      ),
      loadScaling(),
    ]).then(([dialog]) => dialog),
  placeholder: {
    render: (props, status) => <InjectLoading {...props} status={status} />,
  },
  focus: {},
  export: "skip",
  retryToast: true,
});

/** The report of a deployment made by hand in Free play: nothing of it is there until one has ended. */
export const HandReport = defineLazySurface({
  id: "live.hand-report",
  load: () =>
    withCatalogs(
      ["livePanels"],
      import("./HandReport").then((m) => m.HandReport),
    ),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});

export const DeployReport = defineLazySurface({
  id: "live.deploy-report",
  load: () =>
    withCatalogs(
      ["livePanels"],
      import("./DeployReport").then((m) => m.DeployReport),
    ),
  placeholder: {},
  focus: {},
  export: "skip",
  retryToast: true,
});
