import { Panel } from "@xyflow/react";
import { useStandaloneCamera } from "../canvas/camera/useStandaloneCamera";
import { Icon } from "../components/Icon";

/**
 * Zoom and fit for the Lab's stages, bottom left. React Flow's own `<Controls>` can't be used: the build leaves out the
 * methods it calls (UNUSED_FLOW_COMPONENTS in scripts/react-flow-build.ts). Render it inside `<ReactFlow>`. It moves the
 * view through a camera of its own; a live stage's camera sees the move as somebody else's, as with the minimap.
 */
export function LabControls() {
  const { controller } = useStandaloneCamera(24);
  const zoom = (factor: number) => controller.zoomByHand((now) => now * factor, 150);
  const buttons = [
    { id: "zoom-in", label: "Zoom in", icon: "plus", run: () => zoom(1.25) },
    { id: "zoom-out", label: "Zoom out", icon: null, run: () => zoom(0.8) },
    { id: "fit", label: "Fit view", icon: "fit", run: () => controller.dispatch({ type: "fit", reason: "command" }) },
  ] as const;
  return (
    <Panel position="bottom-left" className="react-flow__controls" data-testid="lab-controls">
      {buttons.map(({ id, label, icon, run }) => (
        <button
          key={id}
          type="button"
          className="react-flow__controls-button"
          onClick={run}
          aria-label={label}
          title={label}
          data-testid={`lab-${id}`}
        >
          {icon ? (
            <Icon name={icon} size={14} />
          ) : (
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M3 8h10" />
            </svg>
          )}
        </button>
      ))}
    </Panel>
  );
}
