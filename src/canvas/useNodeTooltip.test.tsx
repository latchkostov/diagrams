// @vitest-environment happy-dom
import { act, useRef, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { NODE_TIP_ID, useNodeTipKeyboard, useNodeTooltip, useTipDescribes } from "./useNodeTooltip";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps only the active focus tip through keyboard reveals and never restores a dismissed one", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const data = { nodeId: "a", label: "A", stencil: "generic.service" };
  let api!: ReturnType<typeof useNodeTooltip>;
  function Harness() {
    const wrapper = useRef<HTMLDivElement>(null);
    const pointer = useRef({ x: 10.5, y: 20.75 });
    api = useNodeTooltip(true, pointer);
    useNodeTipKeyboard(wrapper, () => data, api.show, api.hide);
    const tip = useSyncExternalStore(api.tips.subscribe, api.tips.get);
    useTipDescribes(wrapper, tip?.nodeId);
    return (
      <div ref={wrapper}>
        <button className="react-flow__node react-flow__node-diagram" data-id="a" aria-describedby="existing" />
      </div>
    );
  }
  try {
    await act(() => root.render(<Harness />));
    const card = host.querySelector("button")!;
    const described = () => card.getAttribute("aria-describedby");
    await act(() => card.focus());
    const opened = api.tips.get();
    expect(opened?.anchor).toBe(card);
    expect(api.resting({ clientX: 10, clientY: 20 })).toBe(true);
    expect(api.resting({ clientX: 11, clientY: 20 })).toBe(false);
    expect(api.resting({ clientX: 10, clientY: 20 })).toBe(false);
    await act(() => {
      api.show(card, data);
      api.dismissOnMove("automatic");
      vi.runAllTimers();
      api.dismissOnMove("automatic");
    });
    expect(api.tips.get()).toBe(opened);
    expect(described()).toBe(`existing ${NODE_TIP_ID}`);
    await act(() => api.dismissOnMove("manual"));
    expect(described()).toBe("existing");
    await act(() => {
      card.blur();
      card.focus();
    });
    expect(described()).toBe(`existing ${NODE_TIP_ID}`);
    await act(() => api.dismissOnMove("tick"));
    expect(api.tips.get()).toBeNull();
    expect(described()).toBe("existing");
    await act(() => {
      card.blur();
      card.focus();
    });
    expect(described()).toBe(`existing ${NODE_TIP_ID}`);
    await act(() => card.blur());
    expect(described()).toBe("existing");
    await act(() => card.focus());
    await act(() => {
      card.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      card.blur();
      card.focus();
      api.dismissOnMove("automatic");
    });
    expect(api.tips.get()).toBeNull();
    expect(described()).toBe("existing");

    // Later wheel ticks must leave a newly armed hover timer alone.
    // Even on a still-focused node, a delayed hover tip does not follow keyboard motion.
    await act(() => {
      api.show(card, data);
      api.dismissOnMove("tick");
      api.dismissOnMove("tick");
      vi.runAllTimers();
    });
    expect(api.tips.get()?.anchor).toBe(card);
    await act(() => api.dismissOnMove("automatic"));
    expect(api.tips.get()).toBeNull();
    expect(described()).toBe("existing");
  } finally {
    await act(() => root.unmount());
    host.remove();
  }
});
