import { useEffect, useLayoutEffect, useRef } from "react";
import { isEditableTarget, shortcutFor } from "../../editor/shortcuts";
import { handleCanvasTab } from "../../editor/canvasTab";
export { inCanvas } from "../../editor/canvasKeyTarget";
import type { useCanvasShortcuts as useEditingShortcuts } from "../../editor/useCanvasShortcuts";
/** The file retains Live's Tab navigation; authoring and clipboard shortcuts never install. */
export function useCanvasShortcuts(
  _editor: Parameters<typeof useEditingShortcuts>[0],
  opts: Parameters<typeof useEditingShortcuts>[1],
) {
  const optsRef = useRef(opts);
  useLayoutEffect(() => {
    optsRef.current = opts;
  }, [opts]);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || isEditableTarget(e.target)) return;
      if (e.target instanceof Element && e.target.closest("[data-editor-overlay]")) return;
      const id = shortcutFor(e);
      if (id === "select-next" || id === "select-prev") return handleCanvasTab(e, id, optsRef.current);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
