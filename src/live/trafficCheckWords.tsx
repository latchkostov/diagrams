import type { ReactNode } from "react";
import { msg, t } from "../i18n";
import { tRich } from "../i18n/rich";
import { resolveMultiplier } from "../sim/units";
import type { trafficHeadroom, TrafficCaveat, TrafficProbe } from "./trafficHeadroom";

// What Check traffic limits found, in words: the capacity panel and the review report.

export type Workload = Readonly<Parameters<typeof trafficHeadroom>>;
export type Result = Exclude<TrafficProbe, { kind: "checking" }>;

const reasons: Record<TrafficCaveat["reason"], () => string> = {
  budget: msg("capacityPanel.checkBudget"),
  nonconvergent: msg("capacityPanel.checkUnsettled"),
  "no-demand": msg("capacityPanel.checkNoDemand"),
  "no-limit": msg("capacityPanel.checkNoLimit"),
  "unknown-capacity": msg("capacityPanel.checkUnknown"),
  outage: msg("capacityPanel.checkOutage"),
  "no-reader": msg("capacityPanel.checkNoConsumer"),
  "zero-capacity": msg("capacityPanel.checkZero"),
  admission: msg("capacityPanel.checkAdmission"),
  "shared-threads": msg("capacityPanel.checkShared"),
  "route-rejected": msg("capacityPanel.checkRouting"),
};

export function outcome(result: Result, workload: Workload) {
  const start = resolveMultiplier(workload[1].multipliers?.traffic);
  const traffic = result.traffic + "×";
  const current = result.traffic === start;
  if (result.kind === "not-exceeded")
    return current
      ? t("capacityPanel.checkFine", { traffic })
      : t("capacityPanel.checkFineRange", { start: start + "×", traffic });
  if (result.kind === "unavailable") {
    if (result.caveats.some((c) => c.reason === "admission" || c.reason === "zero-capacity"))
      return t("capacityPanel.checkUnable", { traffic });
    return t("capacityPanel.checkInconclusive", { traffic });
  }
  return current ? t("capacityPanel.checkAlready", { traffic }) : t("capacityPanel.checkFirst", { traffic });
}

const bdi = (chunks: ReactNode) => <bdi>{chunks}</bdi>;

export function findings(result: Result, workload: Workload) {
  const lines = [];
  if (result.kind === "exceeded") {
    for (const n of result.limits) {
      const name = n.label || n.nodeId;
      if (n.utilization !== undefined) lines.push(tRich("capacityPanel.checkExceeds", { name, bdi }));
      for (const route of n.routes)
        lines.push(
          tRich("capacityPanel.checkThrottles", {
            name,
            route: route.routeId || t("capacityPanel.checkUnaddressed"),
            bdi,
          }),
        );
    }
  }
  if (result.kind !== "not-exceeded") {
    const labels = new Map(workload[0].nodes.map((n) => [n.id, n.label]));
    for (const c of result.caveats) {
      const name = "nodeId" in c ? labels.get(c.nodeId) || c.nodeId : "";
      lines.push(
        <>
          {name && (
            <>
              <bdi>{name}</bdi> ·{" "}
            </>
          )}
          {reasons[c.reason]()}
        </>,
      );
    }
  }
  return lines;
}
