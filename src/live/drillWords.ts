import { t } from "../i18n";
import { formatNumber } from "../i18n/number";
import { faultLabel } from "../model/faultWords";
import type { DiagramFile } from "../model/types";
import type { DrillWindow } from "../sim/drillReport";
import { isolate } from "./bidi";

const seconds = (ms: number) => isolate(formatNumber(ms / 1000, { maximumFractionDigits: 1 }));
const ms = (value: number) => isolate(formatNumber(value, { maximumFractionDigits: 0 }));

/** One line per measure of a fault window, in words. */
export function drillWindowWords(window: DrillWindow, diagram: DiagramFile) {
  const { deploy } = window;
  const label = (id: string) => diagram.nodes.find((n) => n.id === id)?.label || id;
  const name = () => faultLabel(window.fault, window.drill, diagram);
  return {
    title:
      window.endMs === undefined
        ? deploy
          ? t("fault.reportDeployHeld", { fault: name(), at: seconds(window.startMs) })
          : t("fault.reportHeld", { fault: name(), at: seconds(window.startMs) })
        : t("fault.reportWindow", {
            fault: name(),
            at: seconds(window.startMs),
            duration: seconds(window.endMs - window.startMs),
          }),
    lost: deploy ? undefined : t("fault.reportLost", { count: Math.round(window.lost) }),
    callers: window.callers.length
      ? t("fault.reportCallers", { names: window.callers.map((id) => isolate(label(id))).join(", ") })
      : t("fault.reportNoCallers"),
    fallback:
      window.fallback &&
      t("fault.reportFallback", {
        names: window.fallback
          .map((f) => t("fault.reportFallbackCaller", { name: isolate(label(f.node)), count: Math.round(f.requests) }))
          .join("; "),
      }),
    latency:
      window.p95Before === undefined || window.p95During === undefined
        ? undefined
        : t("fault.reportLatency", { before: ms(window.p95Before), during: ms(window.p95During) }),
    recovery:
      window.endMs === undefined
        ? // The title says it, and a deployment's own story tells the rest.
          deploy
          ? undefined
          : t("fault.reportNotRestored")
        : // Nothing was lost, so nothing stopped being lost.
          !Math.round(window.lost) || (deploy && window.recoveredMs !== null && (window.recoveredMs ?? 0) < 50)
          ? undefined
          : window.recoveredMs === null
            ? t("fault.reportStillLosing")
            : window.recoveredMs === undefined
              ? undefined
              : window.recoveredMs < 50
                ? t("fault.reportRecoveredAtRestore")
                : t("fault.reportRecovered", { seconds: seconds(window.recoveredMs) }),
  };
}
