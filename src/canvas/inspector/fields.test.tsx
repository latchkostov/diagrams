// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { t } from "../../i18n";
import { Segmented } from "./fields";

it("segments distinguish focus-only moves from pending choices", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  const options = [
    { value: "off", label: t("resilience.off") },
    { value: "on", label: t("resilience.on") },
  ];
  try {
    for (const value of ["off", "on"]) {
      await act(() =>
        root.render(
          <Segmented
            value={value}
            options={options}
            onChange={onChange}
            testId="choice"
            label={t("resilience.breaker")}
          />,
        ),
      );
      const selected = container.querySelector<HTMLButtonElement>(`[data-testid="choice-${value}"]`)!;
      const otherValue = value === "off" ? "on" : "off";
      const other = container.querySelector<HTMLButtonElement>(`[data-testid="choice-${otherValue}"]`)!;
      onChange.mockClear();
      await act(() => selected.click());
      await act(() =>
        selected.dispatchEvent(new KeyboardEvent("keydown", { key: value === "off" ? "Home" : "End", bubbles: true })),
      );
      expect(onChange).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(selected);
      // Focus can move independently of selection, including to a radio outside the Tab order.
      for (const key of [value === "off" ? "Home" : "End", "ArrowRight"]) {
        other.focus();
        await act(() => other.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
        expect(document.activeElement).toBe(selected);
        expect(onChange).not.toHaveBeenCalled();
      }
      // Auto-repeat can wrap back to the checked radio before the owner commits.
      for (const button of [selected, other, selected, other]) {
        expect(document.activeElement).toBe(button);
        await act(() => button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
      }
      expect(onChange.mock.calls).toEqual([[otherValue], [value], [otherValue], [value]]);
      // An unchecked option remains actionable even if its owner declines it without moving focus.
      onChange.mockClear();
      onChange.mockReturnValue(false);
      other.focus();
      await act(() => other.click());
      await act(() => other.click());
      await act(() =>
        other.dispatchEvent(new KeyboardEvent("keydown", { key: value === "off" ? "End" : "Home", bubbles: true })),
      );
      expect(onChange.mock.calls).toEqual([[otherValue], [otherValue], [otherValue]]);
      await act(() => other.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
      expect(document.activeElement).toBe(selected);
      expect(onChange).toHaveBeenCalledTimes(3);
      onChange.mockReset();
      // A pending choice expires when the group loses focus.
      other.focus();
      await act(() => other.click());
      expect(onChange).toHaveBeenLastCalledWith(otherValue);
      other.blur();
      onChange.mockClear();
      other.focus();
      await act(() => other.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
      expect(onChange).not.toHaveBeenCalled();
    }
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("keyboard moves retain the latest intent while controlled props await commit", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  try {
    await act(() =>
      root.render(
        <Segmented
          value="blocking"
          options={[
            { value: "blocking", label: t("threads.holds") },
            { value: "non-blocking", label: t("threads.frees") },
          ]}
          onChange={onChange}
          testId="wait"
          label={t("threads.whileWaiting")}
        />,
      ),
    );
    const holds = container.querySelector<HTMLButtonElement>('[data-testid="wait-blocking"]')!;
    const frees = container.querySelector<HTMLButtonElement>('[data-testid="wait-non-blocking"]')!;
    holds.focus();
    await act(() => holds.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    expect(document.activeElement).toBe(frees);
    // Keep the controlled prop unchanged to represent an owner whose first update is still pending.
    await act(() => frees.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(onChange.mock.calls).toEqual([["non-blocking"], ["blocking"]]);
    expect(document.activeElement).toBe(holds);
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
