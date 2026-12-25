// @vitest-environment happy-dom
import { ReactFlowProvider } from "@xyflow/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { autoscalingFixture } from "../lab/autoscalingFixture";
import { LiveView, type LiveViewProps } from "./LiveView";

const preloadRuns = vi.hoisted(() => vi.fn<(props: LiveViewProps) => Promise<void>>(async () => {}));
vi.mock("./LiveSession", () => ({ liveWhenReady: async () => () => null, preloadRuns }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("a read-only view whose diagram is a new object on every render still gets its idle moment, once", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.useFakeTimers();
  const root = createRoot(document.createElement("div"));
  let diagram = autoscalingFixture();
  const render = () =>
    act(() =>
      root.render(
        <ReactFlowProvider>
          <LiveView readOnly initial={{}} presenting={false} diagram={diagram} />
        </ReactFlowProvider>,
      ),
    );
  // Rendered again every half second, sooner than the view counts as idle.
  for (let i = 0; i < 10; i++) {
    diagram = autoscalingFixture();
    await render();
    await act(() => vi.advanceTimersByTimeAsync(500));
  }
  vi.useRealTimers();
  await vi.waitFor(() => expect(preloadRuns).toHaveBeenCalled());
  expect(preloadRuns).toHaveBeenCalledTimes(1);
  await act(() => root.unmount());
});
