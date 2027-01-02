import { useCallback, useMemo, useRef, type ReactNode } from "react";
import { ConnectionMode, ReactFlow, ReactFlowProvider, type EdgeTypes } from "@xyflow/react";
import { CameraContext } from "../../canvas/camera";
import { useStandaloneCamera } from "../../canvas/camera/useStandaloneCamera";
import { CanvasFitContext } from "../../canvas/canvasFit";
import { DotGrid, ZoomVar } from "../../canvas/chrome/CanvasControls";
import { toFlow } from "../../canvas/convert";
import { DiagramContext, type DiagramUi } from "../../canvas/DiagramContext";
import { EdgeMarkers, FlowEdge } from "../../canvas/edges/FlowEdge";
import { canvasNodeTypes } from "../../canvas/nodes/nodeTypes";
import type { DiagramFlowEdge, FlowNode } from "../../canvas/types";
import { useCaptionContrast } from "../../canvas/useCaptionContrast";
import { useSettings } from "../../harness/settings";
import { t } from "../../i18n";
import type { DiagramFile } from "../../model/types";

const edgeTypes: EdgeTypes = { flow: FlowEdge };
const taken = () => {};
/** Room around a fit, in px. */
const ROOM = 48;
const FIT = { padding: `${ROOM}px`, maxZoom: 1.25 } as const;

/**
 * The diagram to look at, drawn by the canvas's own renderers over the canvas that's being edited. Not a second
 * CanvasView: that one tells the palette, Checks and the docks that it's the canvas, and this one tells nobody.
 */
export function PractiseStage({ diagram, children }: { diagram: DiagramFile; children: ReactNode }) {
  return (
    <ReactFlowProvider>
      <Stage diagram={diagram}>{children}</Stage>
    </ReactFlowProvider>
  );
}

function Stage({ diagram, children }: { diagram: DiagramFile; children: ReactNode }) {
  const { theme } = useSettings();
  const flow = useMemo(() => toFlow(diagram), [diagram]);
  const ui = useMemo<DiagramUi>(
    () => ({
      theme,
      direction: flow.meta.direction ?? "LR",
      canvasColor: flow.meta.color,
      // Hides every affordance a card has: handles, "+" and hints.
      presenting: true,
      allDependencies: true,
      editing: null,
      setEditing: () => {},
      openEdgeMenu: () => {},
    }),
    [theme, flow],
  );
  const wrapper = useRef<HTMLDivElement>(null);
  useCaptionContrast(wrapper, flow.nodes, theme, flow.meta.color);
  const { controller, onMoveStart } = useStandaloneCamera(ROOM);
  const fit = useCallback(() => controller.dispatch({ type: "fit", reason: "command" }), [controller]);
  return (
    <DiagramContext.Provider value={ui}>
      <CameraContext.Provider value={controller}>
        <CanvasFitContext.Provider value={fit}>
          <div
            className="canvas-wrap practise-canvas"
            data-testid="practise-canvas"
            role="group"
            aria-label={t("challenge.onCall.canvas")}
            ref={wrapper}
          >
            <EdgeMarkers />
            <ReactFlow<FlowNode, DiagramFlowEdge>
              defaultNodes={flow.nodes}
              defaultEdges={flow.edges}
              onMoveStart={onMoveStart}
              nodeTypes={canvasNodeTypes}
              edgeTypes={edgeTypes}
              colorMode={theme}
              fitView
              fitViewOptions={FIT}
              minZoom={0.05}
              maxZoom={2.5}
              nodesDraggable={false}
              nodesConnectable={false}
              nodesFocusable={false}
              edgesFocusable={false}
              elementsSelectable={false}
              // Or a component takes no clicks: what is clicked is looked at (../OnCallLive.tsx).
              onNodeClick={taken}
              elevateNodesOnSelect={false}
              zoomOnDoubleClick={false}
              deleteKeyCode={null}
              disableKeyboardA11y
              connectionMode={ConnectionMode.Loose}
              attributionPosition="bottom-center"
            >
              <ZoomVar host={wrapper} />
              <DotGrid />
            </ReactFlow>
            {children}
          </div>
        </CanvasFitContext.Provider>
      </CameraContext.Provider>
    </DiagramContext.Provider>
  );
}
