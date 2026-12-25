import type { EditorApi } from "../editor/types";
import { withCatalogs } from "../i18n/surfaces";
import { retryOffer } from "../lib/lazyLoad";
import { paletteHost } from "../palette/host";
import type { PatternId } from "./catalog";
import type { PatternTarget } from "./place";

const offer = retryOffer();
let unwatch: (() => void) | undefined;
const withdraw = () => {
  unwatch?.();
  unwatch = undefined;
  offer.withdraw();
};

/** The canvas it was asked for, if it's still the one on screen and isn't being presented. */
const stillOpen = (editor: EditorApi) => {
  const { canvas } = paletteHost.get();
  return canvas?.editor === editor && !canvas.presenting ? canvas : undefined;
};

/**
 * Adds a pattern, downloaded on first use, to what is selected or to `to` (where it was dropped). In live view, also
 * when that began meanwhile, it's added by itself, as a stencil is: nothing gets connected mid-run. A failed download
 * is offered again as long as that canvas is open.
 */
export function addPattern(
  editor: EditorApi,
  id: PatternId,
  to: PatternTarget | undefined = paletteHost.get().canvas?.live ? {} : undefined,
) {
  withdraw();
  withCatalogs(["stencils"], import("./insert")).then(
    (m) => {
      const canvas = stillOpen(editor);
      if (canvas) m.insertPattern(editor, id, canvas.live ? (to?.at ? { at: to.at } : {}) : to);
    },
    () => {
      if (!stillOpen(editor)) return;
      withdraw();
      offer.make(() => addPattern(editor, id, to));
      // A canvas takes itself off and publishes itself again in one go whenever something about it changes.
      unwatch = paletteHost.subscribe(() => queueMicrotask(() => stillOpen(editor) || withdraw()));
    },
  );
}
