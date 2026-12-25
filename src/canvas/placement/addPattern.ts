import type { EditorApi } from "../../editor/types";
import { retryOffer } from "../../lib/lazyLoad";
import type { PatternTarget } from "../../patterns/place";

const offer = retryOffer();
/** Adds `pattern:<id>` (src/patterns), downloaded on first use; false for a stencil. `to`: where it was dropped. */
export function addPattern(editor: EditorApi, id: string, to?: PatternTarget): boolean {
  const pattern = id.split("pattern:")[1];
  if (pattern)
    import("../../patterns/insert").then(
      (m) => m.insertPattern(editor, pattern, to, !!to),
      () => offer.make(() => addPattern(editor, id, to)),
    );
  return !!pattern;
}
