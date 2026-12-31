import { actionRegistry } from "../editor/actions";
import { t } from "../i18n";
import { loadOnce, retryOffer } from "../lib/lazyLoad";
import type { LiveSubmenus } from "./liveActions";

// The live submenus' code (./liveSubmenus.ts) downloads when a context menu opens over the live canvas, before the
// pointer or the arrow keys reach one of its submenus, or when the palette lists what they hold. An open menu shows
// its submenu as loading and fills it in; a failed download says so there, with Retry (opening a menu tries again too).
// The palette has no such place, so there the usual toast offers Retry.

let code: LiveSubmenus | undefined;
let state: "idle" | "loading" | "failed" = "idle";
/** The palette (or a tutorial, which presses the palette's rows) asked. */
let listed = false;
const offer = retryOffer();
const load = loadOnce(() => import("./liveSubmenus").then((m) => (code = m.liveSubmenus)));

export function preloadLiveSubmenus(): void {
  if (code || state === "loading") return;
  state = "loading";
  offer.withdraw();
  load().then(
    () => actionRegistry.refresh(),
    () => {
      state = "failed";
      if (listed) {
        offer.make(preloadLiveSubmenus);
        // Its toast goes: opening the palette again tries again. Not at once, as it reads the actions now.
        setTimeout(() => {
          if (state === "failed") state = "idle";
        }, 1000);
      }
      actionRegistry.refresh();
    },
  );
}

/** Live is left: nobody waits for the submenus any more, and there is nothing to retry. */
export function forgetLiveSubmenus(): void {
  listed = false;
  offer.withdraw();
}

export const lazySubmenus: LiveSubmenus = (host, which, ctx) => {
  if (code) return code(host, which, ctx);
  const palette = ctx.surface === "palette";
  if (palette) listed = true;
  if (state === "idle") preloadLiveSubmenus();
  // A command that can't run yet isn't listed: the palette reads the actions again once they're here.
  if (palette) return [];
  const failed = state === "failed";
  return [
    {
      type: "item",
      id: `sim.${which}:loading`,
      label: failed ? t("common.retry") : t("common.loading"),
      title: failed ? t("ai.loadFailed") : undefined,
      disabled: !failed,
      loading: true,
      run: () => {
        preloadLiveSubmenus();
        actionRegistry.refresh();
      },
    },
  ];
};
