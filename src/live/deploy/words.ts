import { t } from "../../i18n";
import { formatNumber } from "../../i18n/number";
import type { DeployFault } from "../../model/faults";
import type { DiagramFile } from "../../model/types";
import type { DrillWindow } from "../../sim/drillReport";
import { isolate } from "../bidi";

type Strategy = DeployFault["strategy"];

export function strategyName(strategy: Strategy): string {
  switch (strategy) {
    case "rolling":
      return t("deploy.rolling");
    case "canary":
      return t("deploy.canary");
    case "blue-green":
      return t("deploy.blueGreen");
    case "all-at-once":
      return t("deploy.allAtOnce");
    case "undo":
      return t("deploy.undoNow");
  }
}

export function strategyHint(strategy: Strategy, traffic: boolean): string {
  switch (strategy) {
    case "undo":
      return t("deploy.undoHint");
    case "canary":
      return t("deploy.canaryHint");
    case "rolling":
      return traffic ? t("deploy.trafficHint") : t("deploy.rollingHint");
    case "blue-green":
      return traffic ? t("deploy.trafficHint") : t("deploy.blueGreenHint");
    case "all-at-once":
      return traffic ? t("deploy.trafficHint") : t("deploy.allAtOnceHint");
  }
}

export const seconds = (ms: number) => isolate(formatNumber(ms / 1000, { maximumFractionDigits: 1 }));

const milliseconds = (ms: number) => isolate(formatNumber(Math.round(ms)));

/** What became of the new version, one short sentence each. */
export function deployStory({ fault, startMs, endMs, deploy }: DrillWindow, diagram: DiagramFile): string[] {
  if (fault.kind !== "deploy" || !deploy) return [];
  const { served, failed, failedAll, noticedMs, undoneMs, outMs, replaced, cause, slower, unjudged } = deploy;
  const lines = [t("deploy.storyMet", { served: Math.round(served) })];
  if (Math.round(served)) lines.push(t("deploy.storyFailed", { failed: Math.round(failed) }));
  const others = Math.round(failedAll) - Math.round(failed);
  if (others > 0) lines.push(t("deploy.storyOthers", { count: others }));
  for (const { node, lost } of deploy.elsewhere?.slice(0, 3) ?? [])
    lines.push(
      t("deploy.storyElsewhere", {
        count: Math.round(lost),
        name: isolate(diagram.nodes.find((n) => n.id === node)?.label || node),
      }),
    );
  if (noticedMs !== undefined) {
    const after = { seconds: seconds(noticedMs - startMs) };
    lines.push(
      slower
        ? t("deploy.storySlow", { ...after, fresh: milliseconds(slower.fresh), old: milliseconds(slower.old) })
        : cause === "stuck"
          ? t("deploy.storyStuck", after)
          : t("deploy.storyNoticed", after),
    );
  } else if (fault.neverReady && undoneMs === undefined && !replaced) return [...lines, t("deploy.storyNeverReady")];
  else if (Math.round(failed) && undoneMs === undefined)
    lines.push(fault.rollbackAt === undefined ? t("deploy.storyNoLimit") : t("deploy.storyNeverNoticed"));
  if (noticedMs === undefined && fault.rollbackSlower !== undefined) {
    if (unjudged) lines.push(t("deploy.storyUnjudged"));
    else if (outMs !== undefined && undoneMs === undefined && (fault.factor ?? 1) > 1) lines.push(t("deploy.storyNeverSlow"));
  }
  if (undoneMs !== undefined)
    lines.push(
      noticedMs === undefined || undoneMs - noticedMs >= 50
        ? t("deploy.storyUndone", { seconds: seconds(undoneMs - startMs) })
        : t("deploy.storyUndoneAtOnce"),
    );
  else if (outMs !== undefined) lines.push(t("deploy.storyOut", { seconds: seconds(outMs - startMs) }));
  if (replaced) lines.push(t("deploy.storyReplaced", { seconds: seconds(endMs! - startMs) }));
  else if (undoneMs === undefined && outMs === undefined)
    lines.push(noticedMs === undefined ? t("deploy.storyUnfinished") : t("deploy.storyUndoing"));
  return lines;
}
