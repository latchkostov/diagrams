import type { EditorApi } from "../../editor/types";
import { withCatalogs } from "../../i18n/surfaces";
import { retryOffer } from "../../lib/lazyLoad";
import type { PatternTarget } from "../../patterns/place";

const offer = retryOffer();
let canvases = 0;
/** The canvas closed, or is being presented: what is still downloading isn't added to it, nor offered again. */
export const stopAdding = () => {
  canvases++;
  offer.withdraw();
};

/** Adds `pattern:<id>` (src/patterns), downloaded on first use; false for a stencil. `to`: where it was dropped. */
export function addPattern(editor: EditorApi, id: string, to?: PatternTarget): boolean {
  const pattern = id.split("pattern:")[1];
  const canvas = canvases;
  if (pattern) {
    offer.withdraw();
    withCatalogs(["stencils"], import("../../patterns/insert")).then(
      (m) => canvas === canvases && m.insertPattern(editor, pattern, to),
      () => canvas === canvases && offer.make(() => addPattern(editor, id, to)),
    );
  }
  return !!pattern;
}
