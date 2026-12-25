import { frameView } from "../frameView";
import { useSyncExternalStore, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Background, BackgroundVariant, MiniMap, useStore, type ReactFlowState } from "@xyflow/react";
import { useGraphStore } from "../useGraphStore";
import { useCameraController } from "../camera/useCameraCore";
import { Icon } from "../../components/Icon";
import type { EditorApi } from "../../editor/types";
import { formatCombo, shortcutKeys } from "../../editor/shortcuts";
import { getStencil } from "../../stencils/registry";
import { t as tr, useLocale } from "../../i18n";
import { platform, toolbarViewMenu, type CanvasMenus, type MenuState } from "../menus/useCanvasMenus";
import { resolveAnnotationColor } from "../annotations";
import { resolveGroupTone } from "../groupTones";
import {
  isSummaryCard,
  type AnnotationFlowNode,
  type DiagramFlowNode,
  type FlowNode,
  type GroupFlowNode,
} from "../types";

/** The minimap draws every node again when one of these changes identity (see SNAP_GRID). */
const MINIMAP_STYLE = { width: 168, height: 112 };
const minimapColor = (n: FlowNode, stroke = false): string => {
  if (isSummaryCard(n)) return resolveGroupTone((n as GroupFlowNode).data.tone);
  if (n.type === "boundary") return stroke ? resolveGroupTone((n as GroupFlowNode).data.tone) : "transparent";
  if (n.type === "annotation") {
    const { kind, color } = (n as AnnotationFlowNode).data;
    return (kind === "note") !== stroke ? resolveAnnotationColor(color, kind).hex : "transparent";
  }
  return stroke ? "transparent" : getStencil((n as DiagramFlowNode).data.stencil).accent;
};
const minimapStroke = (n: FlowNode) => minimapColor(n, true);

const selectionSummaryCache = new WeakMap<readonly unknown[], { selected: number; selectedDiagram: boolean }>();
function selectionSummary(nodes: readonly { selected?: boolean; type?: string }[]) {
  let cached = selectionSummaryCache.get(nodes);
  if (!cached) {
    let selected = 0;
    let selectedDiagram = false;
    for (const n of nodes) {
      if (n.selected) {
        selected++;
        if (n.type === "diagram") selectedDiagram = true;
      }
    }
    cached = { selected, selectedDiagram };
    selectionSummaryCache.set(nodes, cached);
  }
  return cached;
}

function anyDiagramOffscreen(s: ReactFlowState) {
  const [tx, ty, zoom] = s.transform;
  for (const n of s.nodeLookup.values()) {
    if (n.type !== "diagram" || n.hidden) continue;
    const x = n.internals.positionAbsolute.x * zoom + tx;
    const y = n.internals.positionAbsolute.y * zoom + ty;
    if (
      x < 0 ||
      x + (n.measured.width ?? 0) * zoom > s.width ||
      y < 0 ||
      y + (n.measured.height ?? 0) * zoom > s.height
    )
      return true;
  }
  return false;
}

/**
 * The view's zoom as a CSS variable on the canvas (`--rf-zoom`), for sizes that must hold on screen at
 * any zoom. Drawing styles retain their rounded-down step; gesture targets use
 * the exact scale. This component alone subscribes; panning never changes the scale.
 */
export function ZoomVar({ host }: { host: RefObject<HTMLElement | null> }) {
  const zoom = useGraphStore((s: ReactFlowState) => Math.max(0.02, s.transform[2]));
  useLayoutEffect(() => {
    const root = host.current;
    if (!root || root.dataset.identityZoom) return;
    root.style.setProperty("--rf-zoom", String(Math.floor(zoom * 50 + 1e-6) / 50));
    root.style.setProperty("--rf-zoom-exact", String(zoom));
  }, [host, zoom]);
  return null;
}

/**
 * The dot grid: a dot every 10 px from 100% zoom up and every 20 px below, so the dots and the snap agree
 * where they can be told apart. Re-renders only when the zoom crosses 100%.
 */
export function DotGrid() {
  const fine = useGraphStore((s: ReactFlowState) => s.transform[2] >= 1);
  return <Background variant={BackgroundVariant.Dots} gap={fine ? 10 : 20} size={1.3} color="var(--dot)" />;
}

export function CanvasControls({
  editor,
  fit,
  zoomedByButton,
  menus,
  menu,
  history,
}: {
  editor: EditorApi;
  fit: () => void;
  zoomedByButton: () => void;
  menus: CanvasMenus;
  menu: MenuState | null;
  history?: { canUndo: boolean; canRedo: boolean };
}) {
  useLocale();
  const camera = useCameraController();
  const view = useSyncExternalStore(camera?.subscribe ?? (() => () => {}), () => camera?.state.view ?? "overview");
  const displayedView = useStore((s) => {
    const { selected, selectedDiagram } = selectionSummary(s.nodes);
    return frameView(
      view,
      selected,
      view === "overview" && selected === 1 && selectedDiagram && anyDiagramOffscreen(s),
    );
  });
  const zoom = useGraphStore((s) => s.transform[2]);
  const [collapsed, setCollapsed] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const menuOpen = menu?.menuId === menuId;
  const openViewMenu = (via: "pointer" | "keyboard") => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    menus.openMenu(
      "context",
      { ...toolbarViewMenu(editor), x: r.left, y: r.top - 8, above: true, triggerRef, menuId },
      { via, platform: platform(), invoker: triggerRef.current },
    );
  };

  const collapseLabel = collapsed ? tr("chrome.showZoomControls") : tr("chrome.hideZoomControls");
  const viewMenuLabel = tr("view.menu");
  const zoomStep = (direction: -1 | 1) => () => {
    zoomedByButton();
    camera?.dispatch({ type: "zoom.step", direction });
  };

  return (
    <div
      className={`workbench-view-controls react-flow__panel react-flow__controls${collapsed ? " is-collapsed" : ""}`}
      data-testid="canvas-controls"
    >
      {!collapsed && (
        <>
          {/* Only the Lab omits the app bezel, which owns Undo and Redo. */}
          {(import.meta.env.DEV || import.meta.env.VITE_E2E === "1") && history && (
            <div className="bezel-history">
              <button
                type="button"
                data-testid="undo-button"
                disabled={!history.canUndo}
                title={tr("canvas.undoValue", { combo: formatCombo(shortcutKeys("undo")) })}
                aria-label={tr("ai.undo")}
                onClick={editor.undo}
              >
                <Icon name="undo" size={16} />
              </button>
              <button
                type="button"
                data-testid="redo-button"
                disabled={!history.canRedo}
                title={tr("canvas.redoValue", { combo: formatCombo(shortcutKeys("redo")) })}
                aria-label={tr("shortcuts.redo")}
                onClick={editor.redo}
              >
                <Icon name="redo" size={16} />
              </button>
            </div>
          )}
          <button
            type="button"
            data-testid="fit-view-button"
            aria-pressed={displayedView === "overview"}
            title={tr("chrome.fitViewValue", { combo: formatCombo(shortcutKeys("fit-view")) })}
            onClick={fit}
          >
            <span data-testid="view-overview">{tr("camera.overview")}</span>
          </button>
          <button
            type="button"
            data-testid="view-focus"
            aria-pressed={displayedView === "focus"}
            onClick={() => camera?.dispatch({ type: "view.requested", view: "focus" })}
          >
            {tr("camera.focus")}
          </button>
          <button type="button" data-testid="zoom-out-button" aria-label={tr("chrome.zoomOut")} onClick={zoomStep(-1)}>
            −
          </button>
          <button
            type="button"
            data-testid="zoom-100"
            title={tr("shortcuts.zoom100")}
            onClick={() => camera?.dispatch({ type: "zoom100" })}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" data-testid="zoom-in-button" aria-label={tr("chrome.zoomIn")} onClick={zoomStep(1)}>
            +
          </button>
          <button
            ref={triggerRef}
            type="button"
            data-testid="view-tools-menu-button"
            aria-label={viewMenuLabel}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            onClick={(e) =>
              menuOpen ? menus.closeMenu("toggle") : openViewMenu(e.detail === 0 ? "keyboard" : "pointer")
            }
          >
            <Icon name="chevron-down" size={12} />
          </button>
        </>
      )}
      <button
        type="button"
        className="react-flow__controls-button"
        data-testid="collapse-toolbar-button"
        title={collapseLabel}
        aria-label={collapseLabel}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((v) => !v)}
      >
        <span className="zoom-controls-chevron" data-testid="zoom-controls-chevron">
          <Icon name={collapsed ? "chevrons-left" : "chevrons-right"} size={12} />
        </span>
      </button>
    </div>
  );
}

export function CanvasMinimap() {
  return (
    <MiniMap
      position="bottom-right"
      style={MINIMAP_STYLE}
      pannable
      zoomable
      nodeBorderRadius={6}
      nodeStrokeWidth={2}
      nodeColor={minimapColor}
      nodeStrokeColor={minimapStroke}
    />
  );
}
