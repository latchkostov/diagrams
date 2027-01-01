import { useStore, useStoreApi, useNodesInitialized, ViewportPortal } from "@xyflow/react";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useCameraController } from "../canvas/camera";
import { useCanvasFit } from "../canvas/canvasFit";
import { useAllRoutes, useRoutingOptions } from "../canvas/edges/useEdgeRoute";
import { InteractionContext } from "../canvas/interaction/context";
import type { DiagramFlowEdge, FlowNode } from "../canvas/types";
import { Icon } from "../components/Icon";
import { useSettings } from "../harness/settings";
import { t, useLocale } from "../i18n";
import { useReducedMotion } from "../lib/useReducedMotion";
import { LiveContext, useLiveState, type LiveUi } from "../live/context";
import type { LiveController } from "../live/controller";
import { LiveIcon } from "../live/icons";
import { NodeBadges } from "../live/NodeBadges";
import { useFrameLoop } from "../live/session/useFrameLoop";
import type { Investigation } from "./investigation";
import "../styles/live.css";

// The running system of an incident, inside the read-only canvas: Live's own dots, lines and badges, and nothing that
// looks for causes (Live's callouts, Checks, the simulation and its timeline). Numbers are in the panel.

const nothing = () => {};
const ABSENT = { current: null };
const ZOOM_STEP = 1.2;

/** What Live's badges ask of a session, where nothing can be edited or chosen. */
const liveUi = (controller: LiveController): LiveUi => ({
  controller,
  presenting: false,
  canEdit: false,
  diagram: () => controller.currentDiagram,
  simulations: [],
  draft: null,
  selectSimulation: nothing,
  openPanel: nothing,
  closePanel: nothing,
  panelOpen: false,
  capacityOpen: false,
  openCapacity: nothing,
  events: { open: false, nodeId: null },
  showEvents: nothing,
  notice: null,
  exit: null,
  openRecord: nothing,
  startTrace: nothing,
  slowmo: undefined as never,
  action: () => undefined,
});

export function OnCallLive({
  controller,
  investigation,
  tools,
}: {
  controller: LiveController;
  investigation: Investigation;
  /** Where the buttons go: the row above the canvas. */
  tools: HTMLElement | null;
}) {
  const mounted = useStore((s) => s.domNode !== null);
  const measured = useNodesInitialized();
  return (
    <>
      {tools && createPortal(<Tools controller={controller} />, tools)}
      {/* No card on hover: what you look at is in the panel, and it's what you're asked about. */}
      <InteractionContext.Provider value={null}>
        {mounted && measured && <Running controller={controller} />}
      </InteractionContext.Provider>
      <Picking investigation={investigation} />
    </>
  );
}

function Running({ controller }: { controller: LiveController }) {
  useLocale();
  const store = useStoreApi<FlowNode, DiagramFlowEdge>();
  const state = useLiveState(controller);
  const { theme } = useSettings();
  const { setCanvas, setOverlay, rendererKind, loop } = useFrameLoop({
    controller,
    store,
    theme,
    presenting: false,
    reducedMotion: useReducedMotion(),
    slowRef: ABSENT,
    spotlightRef: ABSENT,
  });
  const ui = useMemo(() => liveUi(controller), [controller]);
  return (
    <LiveContext.Provider value={ui}>
      {loop}
      <ViewportPortal>
        <canvas
          key={`base-${rendererKind}`}
          ref={setCanvas}
          className="lv-canvas"
          data-testid="live-canvas"
          aria-hidden
        />
        <canvas
          key={`over-${rendererKind}`}
          ref={setOverlay}
          className="lv-canvas lv-canvas-over"
          data-testid="live-canvas-over"
          aria-hidden
        />
        <NodeBadges state={state} presenting={false} />
      </ViewportPortal>
    </LiveContext.Provider>
  );
}

/**
 * The connection whose line is here. A canvas that's only read has lines that take no clicks, and if they did, a drag
 * from one wouldn't move the view. The line itself first, and then as far around it as the editor allows.
 */
function lineAt(frame: HTMLElement, { clientX, clientY }: MouseEvent): string | undefined {
  for (const line of [".fe-halo", ".react-flow__edge-interaction"])
    for (const path of frame.querySelectorAll<SVGPathElement>(`.react-flow__edge ${line}`)) {
      const toPath = path.getScreenCTM()?.inverse();
      if (toPath && path.isPointInStroke(new DOMPoint(clientX, clientY).matrixTransform(toPath)))
        return path.closest<SVGElement>(".react-flow__edge")?.dataset.id;
    }
}

/** Choosing a component or connection by clicking it, and a ring around the one that's chosen. */
function Picking({ investigation }: { investigation: Investigation }) {
  const domNode = useStore((s) => s.domNode);
  const { looking } = useSyncExternalStore(investigation.subscribe, investigation.getSnapshot);
  useEffect(() => {
    // Above the canvas: a click on a dot never gets further than that.
    const frame = domNode?.parentElement;
    if (!frame) return;
    let down: { x: number; y: number } | null = null;
    const press = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
    };
    const pick = (e: MouseEvent) => {
      // The end of a drag moved the view.
      if (e.button !== 0 || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      if (!(e.target instanceof Element)) return;
      const at = e.target.closest<HTMLElement>("[data-call-edge], .react-flow__node-diagram[data-id]")?.dataset;
      const id = at?.callEdge ?? at?.id ?? (e.target.closest(".react-flow__pane") && lineAt(frame, e));
      if (id) investigation.look(id);
    };
    frame.addEventListener("pointerdown", press, true);
    frame.addEventListener("click", pick, true);
    return () => {
      frame.removeEventListener("pointerdown", press, true);
      frame.removeEventListener("click", pick, true);
    };
  }, [domNode, investigation]);
  const routes = useAllRoutes(useRoutingOptions());
  const node = useStore((s) => (looking ? s.nodeLookup.get(looking) : undefined));
  const path = looking ? routes.get(looking)?.path : undefined;
  const at = node?.internals.positionAbsolute;
  return (
    <ViewportPortal>
      {node && at && (
        <div
          className="on-call-ring"
          data-testid="on-call-ring"
          data-at={looking}
          aria-hidden
          style={{
            transform: `translate(${at.x - 7}px, ${at.y - 7}px)`,
            width: (node.measured.width ?? 0) + 14,
            height: (node.measured.height ?? 0) + 14,
          }}
        />
      )}
      {path && (
        <svg className="on-call-line" data-testid="on-call-ring" data-at={looking} aria-hidden>
          <path d={path} />
        </svg>
      )}
    </ViewportPortal>
  );
}

function Tools({ controller }: { controller: LiveController }) {
  const { playing } = useLiveState(controller);
  const camera = useCameraController();
  const fit = useCanvasFit();
  const play = playing ? t("liveView.pause") : t("liveView.play");
  return (
    <>
      <button
        className="btn icon-only"
        aria-label={play}
        title={play}
        data-testid="on-call-play"
        onClick={() => controller.setPlaying(!playing)}
      >
        <LiveIcon name={playing ? "pause" : "play"} size={14} />
      </button>
      <button
        className="btn icon-only"
        aria-label={t("chrome.zoomOut")}
        title={t("chrome.zoomOut")}
        data-testid="on-call-zoom-out"
        onClick={() => camera?.zoomByHand((k) => k / ZOOM_STEP, 150)}
      >
        <LiveIcon name="minus" size={14} />
      </button>
      <button
        className="btn icon-only"
        aria-label={t("chrome.zoomIn")}
        title={t("chrome.zoomIn")}
        data-testid="on-call-zoom-in"
        onClick={() => camera?.zoomByHand((k) => k * ZOOM_STEP, 150)}
      >
        <LiveIcon name="plus" size={14} />
      </button>
      <button
        className="btn icon-only"
        aria-label={t("menu.fitView")}
        title={t("menu.fitView")}
        data-testid="on-call-fit"
        onClick={fit}
      >
        <Icon name="fit" size={14} />
      </button>
    </>
  );
}
