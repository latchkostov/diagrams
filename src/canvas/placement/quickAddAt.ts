import type { EditorApi, NewNode } from "../../editor/types";
import { quickAddMenu } from "../../editor/builtinActions";
import { getRecentStencils, pushRecentStencil } from "../../lib/recentStencils";
import { t as tr } from "../../i18n";
import type { MenuState } from "../menus/useCanvasMenus";

export type PickNamed = (make: () => NewNode | null, fallback: string) => void;
type ConnectedPlacement = Pick<Parameters<EditorApi["createConnected"]>[0], "from" | "sourceSide" | "toward" | "at">;

/** Grow, drop a wire and double-click share search, recents and immediate naming. Only grow previews a landing. */
export function quickAddAt(
  position: Pick<MenuState, "x" | "y" | "flipX" | "connected">,
  editor: EditorApi,
  pickNamed: PickNamed,
  placement: ConnectedPlacement | { x: number; y: number },
  preview?: Parameters<typeof quickAddMenu>[3],
): MenuState {
  return {
    ...position,
    alignment: "physical-left",
    get label() {
      return "from" in placement ? tr("canvas.addAConnectedNode") : tr("canvas.addANodeText");
    },
    testId: "quick-add",
    get searchable() {
      return tr("canvas.addANode");
    },
    items: () =>
      quickAddMenu(
        (s) => {
          pickNamed(
            () =>
              "from" in placement
                ? editor.createConnected({ ...placement, stencil: s.id })
                : editor.addNamed(s.id, placement),
            s.label,
          );
          pushRecentStencil(s.id);
        },
        getRecentStencils(),
        (sh) => {
          pickNamed(() => {
            if ("from" in placement) return editor.createConnected({ ...placement, shape: sh.id });
            const id = editor.addAnnotation("shape", { at: placement, shape: sh.id });
            return id ? { id, edge: null, merge: `new:${id}`, annotation: true } : null;
          }, sh.label);
        },
        preview,
      ),
  };
}
