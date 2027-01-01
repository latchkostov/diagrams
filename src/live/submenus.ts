import { actionRegistry } from "../editor/actions";
import { t } from "../i18n";
import { loadOnce, retryOffer } from "../lib/lazyLoad";
import type { LiveSubmenus } from "./liveActions";

// The live submenus' code (./liveSubmenus.ts) downloads when a context menu opens over the live canvas, before the
// pointer or the arrow keys reach one of its submenus, or when the palette lists what they hold. An open menu shows
// its submenu as loading and fills it in; a failed download says so there, with Retry (opening a menu tries again too).
// The palette has no such place: a toast offers Retry in it, once each time it opens on something with submenus.

let code: LiveSubmenus | undefined;
let state: "idle" | "loading" | "failed" = "idle";
/** The palette (or a tutorial, which presses the palette's rows) waits for the download that runs. */
let listed = false;
/** The palette is open. */
let open = false;
/** It has asked for them since it opened. */
let asked = false;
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
      if (listed) offer.make(() => fetch(true));
      listed = false;
      actionRegistry.refresh();
    },
  );
}
export const preloadLiveSubmenus = () => fetch(false);
/** The palette opens; returns what to call when it closes. Reading their rows is what asks for them (below). */
export const openLivePalette = () => {
  open = true;
  return () => {
    open = false;
    forgetLiveSubmenus();
  };
};

/** Live is left, or the palette: nobody waits for the submenus any more, and there is nothing to retry. */
export function forgetLiveSubmenus(): void {
  listed = asked = false;
  offer.withdraw();
}

export const lazySubmenus: LiveSubmenus = (host, which, ctx) => {
  if (code) return code(host, which, ctx);
  if (ctx.surface === "palette") {
    // The palette reads the actions more than once: a failure it has said, or that was dismissed, stays as it is.
    if (!asked && !offer.standing) fetch(true);
    asked = open;
    // A command that can't run yet isn't listed: the palette reads the actions again once they're here.
    return [];
  }
  if (state !== "failed") fetch(false);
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
