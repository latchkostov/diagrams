// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { hpaLesson, resourceLesson } from "../model/autoscalingLessons";
import { AutoscalingFields } from "./AutoscalingFields";

it.each([
  { kind: "utilization", percentOfRequest: 62 },
  { kind: "averageValue", value: 9 },
] as const)("reversing a pending unit change retains the $kind target", (target) => {
  const autoscaling = hpaLesson();
  const metric = autoscaling.controller.settings.metrics[0];
  metric.source = { kind: "pods", metric: "busyThreads" };
  metric.target = target;
  const set = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    flushSync(() =>
      root.render(
        <AutoscalingFields
          stencil="service.dotnet"
          props={{ resources: resourceLesson(), autoscaling }}
          supportsBusyThreads
          set={set}
        >
          <span />
        </AutoscalingFields>,
      ),
    );
    const choose = (unit: string) =>
      container.querySelector<HTMLButtonElement>(`[data-testid="autoscaling-busy-unit-${unit}"]`)!.click();
    const other = target.kind === "utilization" ? "averageValue" : "utilization";
    choose(other);
    choose(target.kind);
    expect(set).toHaveBeenCalledTimes(2);
    expect(set.mock.calls[0][0].autoscaling.controller.settings.metrics[0].target.kind).toBe(other);
    expect(set.mock.calls[1][0].autoscaling.controller.settings.metrics[0].target).toEqual(target);
  } finally {
    root.unmount();
  }
});
