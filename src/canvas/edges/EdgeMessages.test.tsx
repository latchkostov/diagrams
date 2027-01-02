// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ReactFlowState } from "@xyflow/react";
import { expect, it, vi } from "vitest";
import { suspendFrameCapture } from "../camera/frameCapture";
import { EdgeMessages } from "./EdgeMessages";

const flowStore = vi.hoisted(() => {
  const state: { domNode: HTMLDivElement | null; nodes: unknown[]; edges: unknown[] } = {
    domNode: null,
    nodes: [],
    edges: [],
  };
  return { getState: () => state as unknown as ReactFlowState, subscribe: () => () => {}, state };
});

vi.mock("@xyflow/react", () => ({
  EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => children,
  useStore: (select: (state: ReactFlowState) => unknown) => select(flowStore.getState()),
}));

vi.mock("./useEdgeRoute", () => ({
  useRoutingOptions: () => ({}),
  useEdgeRoute: () => ({
    path: "M0 0L100 0",
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
  }),
}));

vi.mock("./carriedTypes", async () => {
  const { useEffect } = await import("react");
  return {
    MessageTip: ({ onTip }: { onTip: (tip: string | undefined) => void }) => {
      useEffect(() => {
        onTip("Message types: Checkout, BackOffice");
        return () => onTip(undefined);
      }, [onTip]);
      return null;
    },
  };
});

it("removes hover message titles during frame capture and restores them after", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  host.innerHTML =
    '<div class="react-flow"><div class="react-flow__viewport"><svg><g class="react-flow__edge" data-id="leaf-adc"><g class="fe"></g></g></svg><div class="fe-label" data-edge="leaf-adc" title="Existing"></div></div></div>';
  document.body.append(host);
  const flow = host.querySelector<HTMLDivElement>(".react-flow")!;
  const viewport = flow.querySelector<HTMLDivElement>(".react-flow__viewport")!;
  const line = flow.querySelector<SVGGElement>("g.fe")!;
  const label = flow.querySelector<HTMLDivElement>(".fe-label")!;
  flowStore.state.domNode = flow;

  const mount = document.createElement("div");
  viewport.append(mount);
  const root = createRoot(mount);
  try {
    await act(async () => {
      root.render(<EdgeMessages meta={{}} />);
    });
    await act(async () => {
      label.dispatchEvent(new Event("pointerover", { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(line.querySelector(":scope > title")?.textContent).toBe("Message types: Checkout, BackOffice");
    expect(label.getAttribute("title")).toBe("Existing\nMessage types: Checkout, BackOffice");

    // Frame capture suspends outside React (via flushSync), so hover titles must be gone synchronously.
    const release = suspendFrameCapture(viewport);
    expect(line.querySelector(":scope > title")).toBeNull();
    expect(label.getAttribute("title")).toBe("Existing");

    // A pointerover arriving mid-export must not re-inject a hover title before capture ends.
    await act(async () => {
      label.dispatchEvent(new Event("pointerover", { bubbles: true }));
    });
    expect(line.querySelector(":scope > title")).toBeNull();
    expect(label.getAttribute("title")).toBe("Existing");

    await act(async () => {
      release();
    });
    expect(line.querySelector(":scope > title")?.textContent).toBe("Message types: Checkout, BackOffice");
    expect(label.getAttribute("title")).toBe("Existing\nMessage types: Checkout, BackOffice");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    flowStore.state.domNode = null;
    vi.unstubAllGlobals();
  }
});
