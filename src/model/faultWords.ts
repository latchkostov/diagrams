import { getLocale, t } from "../i18n/core";
import type { DiagramFile } from "./types";
import { faultTarget, type DrillPreset, type Fault } from "./faults";
import { boundaryOutage } from "./faultRuntime";

export function drillName(preset: DrillPreset): string {
  switch (preset) {
    case "zone-outage":
      return t("fault.zoneOutage");
    case "region-connectivity":
      return t("fault.regionConnectivity");
    case "dependency-outage":
      return t("fault.dependencyOutage");
    case "slow-dependency":
      return t("fault.slowDependency");
    case "error-spike":
      return t("fault.errorSpike");
    case "cold-cache":
      return t("cache.coldCache");
    case "deployment":
      return t("chrome.deployment");
  }
}

/** Shared marker words for playback, headless runs and the authored timeline. */
export function faultLabel(fault: Fault, preset?: DrillPreset, diagram?: DiagramFile): string {
  const action = preset
    ? drillName(preset)
    : fault.kind === "boundary" || fault.kind === "node"
      ? fault.down
        ? t("fault.takeDown")
        : t("fault.restore")
      : fault.kind === "link"
        ? fault.cut
          ? t("fault.cut")
          : t("fault.reconnect")
        : fault.kind === "slow"
          ? t("fault.slow")
          : fault.kind === "purge"
            ? fault.reason === "deploy"
              ? t("chrome.deployment")
              : t("cache.purge")
            : fault.kind === "deploy"
              ? fault.strategy === "undo"
                ? t("fault.rollBack")
                : t("chrome.deployment")
              : t("fault.fail");
  return t("fault.marker", { action, target: faultTargetLabel(fault, diagram) || faultTarget(fault) });
}

export function faultTargetLabel(fault: Fault, diagram?: DiagramFile, ids = true): string | undefined {
  const id = faultTarget(fault);
  return fault.kind === "boundary"
    ? diagram?.groups?.find((g) => g.id === id)?.label
    : fault.kind === "link"
      ? (() => {
          const edge = diagram?.edges.find((e) => e.id === id);
          return (
            edge &&
            (edge.label ||
              `${diagram?.nodes.find((n) => n.id === edge.from)?.label || (ids ? edge.from : t("fault.unnamedTarget"))} → ${diagram?.nodes.find((n) => n.id === edge.to)?.label || (ids ? edge.to : t("fault.unnamedTarget"))}`)
          );
        })()
      : diagram?.nodes.find((n) => n.id === id)?.label;
}

export function boundaryRestoreHint(diagram: DiagramFile, node: string, faults?: readonly Fault[]): string | undefined {
  const outage = boundaryOutage(diagram, node, faults);
  return outage ? t("fault.restoreBoundaryFirst", { boundary: outage.label || outage.id }) : undefined;
}

const faultLabels = new WeakMap<readonly Fault[], { locale: string; labels: ReadonlyMap<string, string> }>();
const NO_FAULTS: readonly Fault[] = [];

export function nodeFaultLabels(faults: readonly Fault[] = NO_FAULTS): ReadonlyMap<string, string> {
  const locale = getLocale();
  const cached = faultLabels.get(faults);
  if (cached?.locale === locale) return cached.labels;
  const parts = new Map<string, string[]>();
  for (const fault of faults) {
    if (fault.kind !== "slow" && fault.kind !== "fail") continue;
    const label =
      fault.kind === "slow"
        ? fault.factor !== 1
          ? t("fault.slowerBadge", { factor: fault.factor })
          : ""
        : fault.rate !== 0
          ? t("fault.failureBadge", { rate: fault.rate * 100 })
          : "";
    if (!label) continue;
    const values = parts.get(fault.node) ?? [];
    values.push(label);
    parts.set(fault.node, values);
  }
  const labels = new Map([...parts].map(([node, values]) => [node, values.join(" · ")]));
  faultLabels.set(faults, { locale, labels });
  return labels;
}

export function nodeFaultLabel(node: string, faults?: readonly Fault[]): string {
  return nodeFaultLabels(faults).get(node) ?? "";
}
