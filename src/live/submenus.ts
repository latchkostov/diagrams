import { actionRegistry } from "../editor/actions";
import { t } from "../i18n";
import { loadOnce, retryOffer } from "../lib/lazyLoad";
import type { LiveSubmenus } from "./liveActions";

// The live submenus' code (./liveSubmenus.ts) downloads when a context menu opens over the live canvas, before the
// pointer or the arrow keys reach one of its submenus, or when the palette lists what they hold. An open menu shows
// its submenu as loading and fills it in; a failed download says so there, with Retry (opening a menu tries again too).
// The palette has no such place: a toast offers Retry in it, and opening it tries again.

let code: LiveSubmenus | undefined;
let state: "idle" | "loading" | "failed" = "idle";
/** The palette (or a tutorial, which presses the palette's rows) waits for the download that runs. */
let listed = false;
const offer = retryOffer();
const load = loadOnce(() => import("./liveSubmenus").then((m) => (code = m.liveSubmenus)));

/** `forPalette`: for a surface that lists what the submenus hold, and can't say itself that it's missing. */
function fetch(forPalette: boolean): void {
  if (code) return;
  listed ||= forPalette;
  if (state === "loading") return;
  state = "loading";
  offer.withdraw();
  load().then(
    () => actionRegistry.refresh(),
    () => {
      state = "failed";
      if (listed) offer.make(listLiveSubmenus);
      listed = false;
      actionRegistry.refresh();
    },
  );
}
export const preloadLiveSubmenus = () => fetch(false);
/** The palette opens: it lists their commands, now or as they arrive. */
export const listLiveSubmenus = () => fetch(true);

/** Live is left: nobody waits for the submenus any more, and there is nothing to retry. */
export function forgetLiveSubmenus(): void {
  listed = false;
  offer.withdraw();
}

export const lazySubmenus: LiveSubmenus = (host, which, ctx) => {
  if (code) return code(host, which, ctx);
  const palette = ctx.surface === "palette";
  // After a failure that was said here, not again: the palette reads the actions more than once.
  if (state !== "failed" || (palette && !offer.standing)) fetch(palette);
  // A command that can't run yet isn't listed: the palette reads the actions again once they're here.
  if (palette) return [];
  const failed = state === "failed";
  return [
    {
      type: "item",
      id: `sim.${which}:loading`,
      label: failed ? t("common.retry") : t("common.loading"),
      hint: failed ? t("ai.loadFailed") : undefined,
      className: failed ? "cm-failed" : undefined,
      disabled: !failed,
      loading: true,
      run: () => {
        preloadLiveSubmenus();
        actionRegistry.refresh();
      },
    },
  ];
};
