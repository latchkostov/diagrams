import { useLayoutEffect, type RefObject } from "react";
import { Background, BackgroundVariant, type ReactFlowState } from "@xyflow/react";
import { useGraphStore } from "../../canvas/useGraphStore";

/** Read-only viewer keeps ZoomVar and DotGrid while excluding editing zoom controls and the minimap. */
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

export function DotGrid() {
  const fine = useGraphStore((s: ReactFlowState) => s.transform[2] >= 1);
  return <Background variant={BackgroundVariant.Dots} gap={fine ? 10 : 20} size={1.3} color="var(--dot)" />;
}

export const CanvasControls = () => null;
export const CanvasMinimap = () => null;
