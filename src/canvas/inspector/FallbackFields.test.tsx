// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { FallbackFields } from "./FallbackFields";

it("one switch, and the time only while it's on", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const set = vi.fn();
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  try {
    await act(() => root.render(<FallbackFields set={set} origin={<i data-testid="origin" />} />));
    expect(find("inspector-field-fallback-off")?.getAttribute("aria-checked")).toBe("true");
    expect(find("origin")).toBeTruthy();
    expect(find("inspector-field-fallback-latencyMs")).toBeNull();
    await act(() => find("inspector-field-fallback-on")!.click());
    expect(set).toHaveBeenLastCalledWith({});

    await act(() => root.render(<FallbackFields fallback={{ latencyMs: 20 }} set={set} />));
    const time = find("inspector-field-fallback-latencyMs") as HTMLInputElement;
    expect(time.value).toBe("20");
    // Off is stored as null, so a simulation can switch off what the connection has on.
    await act(() => find("inspector-field-fallback-off")!.click());
    expect(set).toHaveBeenLastCalledWith(null);
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
