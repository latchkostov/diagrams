import { t } from "../i18n";
import { formatNumber } from "../i18n/number";
import { ownFailures } from "../model/deploy";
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
          ? t("fault.reportDeployHeld", {
              fault: name(),
              at: seconds(window.startMs),
              state: deploy.outMs !== undefined ? "stayed" : deploy.noticedMs !== undefined ? "undoing" : "out",
            })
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

/**
 * The run's headline when a deployment is what failed: what became of it, and how many requests failed, where. `most`:
 * what the run lost at its worst place; more than twice as much says something else failed too. Requests count once,
 * at the component, never again for each caller that waited for them.
 */
export function deployResult(windows: readonly DrillWindow[] = [], most: number, diagram: DiagramFile) {
  let found: { window: DrillWindow; at: string; count: number; own: boolean } | undefined;
  for (const window of windows) {
    const { fault, deploy } = window;
    if (fault.kind !== "deploy" || !deploy || deploy.replaced) continue;
    const failed = ownFailures(fault, deploy);
    let at = fault.node;
    let count = failed;
    // Callers can give up on a slow version before it fails anything. What else they lost isn't its doing.
    if ((fault.factor ?? 1) > 1)
      for (const { node, gaveUp = 0 } of deploy.elsewhere ?? [])
        if (gaveUp > failed && failed + gaveUp > count) {
          at = node;
          count = failed + gaveUp;
        }
    if (count < Math.max(1, most / 2)) {
      // It cost nothing, and nor did anything else: that it was rolled back is still what happened.
      if (!deploy.cause || most >= 1) continue;
      count = 0;
    }
    const own = failed >= 0.5;
    if (!found || (own === found.own ? count > found.count : own)) found = { window, at, count, own };
  }
  if (!found || found.window.fault.kind !== "deploy") return;
  const { fault, startMs, deploy } = found.window;
  const { undoneMs, outMs, noticedMs, cause } = deploy!;
  const params = {
    count: Math.round(found.count),
    name: isolate(diagram.nodes.find((n) => n.id === found.at)?.label || found.at),
    seconds: seconds((undoneMs ?? outMs ?? startMs) - startMs),
  };
  if (undoneMs !== undefined)
    return cause === "slow"
      ? t("liveView.deploySlow", params)
      : cause
        ? t("liveView.deployStuck", params)
        : t("fault.deployUndone", params);
  if (outMs !== undefined)
    return fault.rate || (fault.factor ?? 1) > 1 ? t("fault.deployStayed", params) : t("fault.deployOut", params);
  return noticedMs === undefined ? t("fault.deployUnfinished", params) : t("fault.deployUndoing", params);
}
