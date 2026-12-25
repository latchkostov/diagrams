import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { useReactFlow } from "@xyflow/react";
import type { EditorApi } from "../editor/types";
import { paletteHost, publish, type CanvasHost } from "./host";
import { placeNextTo, type Box } from "../canvas/placement";
import { addPattern } from "../canvas/placement/addPattern";

// The canvas half of the palette host. Kept apart from ./host so the palette itself never pulls in
// React Flow: only the canvas (which already has it) imports this file.

export { placeNextTo };

/** Called by the canvas (inside its ReactFlowProvider) to publish itself to the palette. */
export function useCanvasHost(
  editor: EditorApi,
  opts: {
    live: boolean;
    presenting?: boolean;
    canUndo?: boolean;
    canRedo?: boolean;
    enabled: boolean;
    localOnly?: boolean;
    private?: boolean;
    onDevice?: boolean;
    /** Stable (a callback keyed on the diagram): it's a dependency of the published host. */
    allowOnDevice?: (on: boolean) => void;
    documentId?: string;
    revision?: unknown;
    /**
     * The canvas camera's go-to: the node centred at a readable zoom (the view is the user's after it). `opened` just
     * now, it's gone to once it's measured.
     */
    goTo?: (id: string, opened: boolean) => void;
    /**
     * The canvas's focus controller: focus goes to the node the palette went to (now), or added (once it's drawn:
     * React Flow shows a card once it's measured, and a hidden one can't take focus).
     */
    focus?: (id: string, placed: boolean) => void;
    openPicker?: CanvasHost["openPicker"];
    /** Stable: opens the collapsed boundaries these are in, drawn when it returns. True when there were any. */
    uncover?: (ids: readonly string[]) => boolean;
  },
) {
  const instanceId = useId();
  const rf = useReactFlow();
  const rfRef = useRef(rf);
  useLayoutEffect(() => {
    rfRef.current = rf;
  });
  const {
    live,
    presenting,
    canUndo,
    canRedo,
    enabled,
    localOnly,
    private: isPrivate,
    onDevice,
    allowOnDevice,
    documentId,
    revision,
    goTo,
    focus,
    openPicker,
    uncover,
  } = opts;
  useEffect(() => {
    if (!enabled) return;
    const boxOf = (id: string): Box | null => {
      const n = rfRef.current.getNode(id);
      if (!n) return null;
      return {
        x: n.position.x,
        y: n.position.y,
        width: n.measured?.width ?? n.width ?? 180,
        height: n.measured?.height ?? n.height ?? 64,
      };
    };
    const off = publish("canvas", {
      editor,
      instanceId,
      live,
      presenting,
      canUndo,
      canRedo,
      localOnly,
      private: isPrivate,
      onDevice,
      allowOnDevice,
      documentId,
      openPicker,
      focusPlaced: (id) => focus?.(id, true),
      revealNode(id) {
        const opened = !!uncover?.([id]);
        if (boxOf(id)) goTo?.(id, opened);
      },
      focusNode(id) {
        const opened = !!uncover?.([id]);
        const box = boxOf(id);
        editor.select({ nodeIds: [id] });
        if (!box) return;
        goTo?.(id, opened);
        focus?.(id, opened);
      },
      // With one node selected the stencil goes after it, connected (the rail does the same). Keyboard first:
      // the new node takes focus once drawn, so Enter names it and Alt+arrow grows the flow from it.
      addStencil: (stencilId) => {
        if (addPattern(editor, stencilId)) return null;
        const id = editor.addStencil(stencilId);
        if (id) focus?.(id, true);
        return id;
      },
    });
    paletteHost.activateRun();
    return off;
  }, [
    editor,
    instanceId,
    live,
    presenting,
    canUndo,
    canRedo,
    enabled,
    localOnly,
    isPrivate,
    onDevice,
    allowOnDevice,
    documentId,
    revision,
    goTo,
    focus,
    openPicker,
    uncover,
  ]);
}
