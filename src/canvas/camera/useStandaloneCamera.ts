import { useCallback, useEffect, useState } from "react";
import { useReactFlow, useStoreApi, type OnMoveStart } from "@xyflow/react";
import { motionMs } from "../../lib/motion";
import { createCameraOwnership } from "../cameraOwnership";
import type { DiagramFlowEdge, FlowNode } from "../types";
import { createCameraController, type CameraPort } from "./controller";
import { fitNodesViewport, liveFitViewport, noteFitViewport, zoomAboutCentre } from "./geometry";
import { cameraJournal } from "./journal";
import { canvasMove, paneSample } from "./useCameraCore";

/**
 * A camera for a React Flow that isn't the canvas (the Lab's live stages): the same controller, with Live's
 * geometry and none of the canvas's (no Inspector, menus, selection reveals or overlay-aware fits). React Flow's
 * own `fitView` prop opens it. Provide it through CameraContext and pass `onMoveStart` to React Flow.
 *
 * `room`: this view has buttons of its own (the version comparison), so fits, go-to and zoom steps work too, that
 * many px clear of the pane's edges. A connection's go-to shows both its ends.
 */
export function useStandaloneCamera(room?: number) {
  const { setViewport } = useReactFlow<FlowNode, DiagramFlowEdge>();
  const store = useStoreApi<FlowNode, DiagramFlowEdge>();
  const [controller] = useState(() => {
    const transform = () => {
      const [x, y, zoom] = store.getState().transform;
      return { x, y, zoom };
    };
    const show = (ids: ReadonlySet<string> | null, maxZoom: number) =>
      room === undefined
        ? null
        : fitNodesViewport(store.getState(), ids, { top: room, right: room, bottom: room, left: room }, maxZoom);
    const port: CameraPort = {
      viewport: transform,
      move(target, o) {
        // From one change to the next at the same zoom: a straight pan. Dipping out and back in on the way restyles
        // every card in every frame, which three hundred of them feel.
        const pan = room !== undefined && Math.abs(target.zoom - transform().zoom) < 0.001;
        return canvasMove(store, setViewport, target, pan ? { ...o, linear: true } : o);
      },
      fitTarget: () => show(null, 1.25),
      revealTarget: () => null,
      centerTarget: () => null,
      goToTarget(base, id) {
        // Only things are gone to here, never a bare place.
        if (typeof id !== "string") return null;
        const edge = store.getState().edgeLookup.get(id);
        // Never closer than it was, beyond a readable size; as far out as a big boundary needs.
        return show(new Set(edge ? [edge.source, edge.target] : [id]), Math.min(1.25, Math.max(base.zoom, 0.9)));
      },
      zoomTarget(base, zoom) {
        const { domNode, minZoom, maxZoom } = store.getState();
        return domNode && room !== undefined
          ? zoomAboutCentre(domNode, base, Math.min(maxZoom, Math.max(minZoom, zoom)))
          : null;
      },
      liveFitTarget: (room) => liveFitViewport(store.getState(), room),
      noteFitTarget: (focus, room) => noteFitViewport(store.getState(), focus, room),
      paneSample: () => {
        const s = store.getState();
        const el = s.domNode;
        return el ? paneSample(s, el, () => true) : null;
      },
      selectionMeasured: () => true,
      hasSelection: () => false,
      afterMeasured: (run) => void run(),
      interruptMeasured() {},
      cancelBootstrapFit() {},
      publish(phase) {
        const el = store.getState().domNode;
        if (el) el.dataset.cameraState = phase;
      },
      fitted() {},
    };
    return createCameraController(
      port,
      {
        frame(run) {
          const id = requestAnimationFrame(run);
          return () => cancelAnimationFrame(id);
        },
      },
      createCameraOwnership(),
      { motion: motionMs, journal: cameraJournal },
    );
  });
  useEffect(() => controller.connect(), [controller]);
  const onMoveStart: OnMoveStart = useCallback((e) => controller.moveStarted(!!e), [controller]);
  return { controller, onMoveStart };
}
