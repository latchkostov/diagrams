import { faultTarget, isSteps } from "../model/faults";
import { canCutLink } from "../model/faultRuntime";
import { t } from "../i18n";
// Warnings for a simulation against the diagram it runs on. The runner ignores unknown node ids,
// so a renamed node silently breaks a simulation; the authoring panel surfaces it instead.

import type { DiagramFile, Simulation } from "../model/types";
import { LIMITS } from "../interop/native";
import { faultTargets } from "./faults";
import { timelineConfigurations } from "../model/timelineConfiguration";
import { MAX_FAULT_WORK } from "../model/faultRuntime";
import { cacheEnabled } from "../model/caching";
import { stencilRole } from "../stencils/roles";
import { editableProperties } from "./editableProperties";

export interface SimFieldError {
  field: string;
  text: string;
}

/** Authoring diagnostics name the visible control and its units; import validation stays structural. */
export function simulationFieldErrors(sim: Simulation, diagram: DiagramFile): SimFieldError[] {
  const errors: SimFieldError[] = [];
  const add = (field: string, text: string) => errors.push({ field, text });
  const range = (field: string, label: string, value: number | undefined, max: number, integer = false) => {
    if (
      value !== undefined &&
      (!Number.isFinite(value) || value < 0 || value > max || (integer && !Number.isSafeInteger(value)))
    )
      add(
        field,
        integer
          ? t("workspaceValidation.integerRange", { field: label, max })
          : t("workspaceValidation.range", { field: label, max }),
      );
  };
  const time = (field: string, label: string, value?: number) =>
    range(field, label, value === undefined ? undefined : value / 1000, LIMITS.maxSimulationMs / 1000);
  const target = (field: string, label: string, valid: boolean) => {
    if (!valid) add(field, t("workspaceValidation.target", { field: label }));
  };
  const nodes = new Set(diagram.nodes.map((n) => n.id));
  if (!sim.title.trim()) add("sim-panel-title", t("workspaceValidation.title"));
  if (!sim.id) add("sim-panel-id", t("workspaceValidation.id"));
  if (sim.seed !== undefined && !Number.isFinite(sim.seed))
    add("sim-panel-seed", t("workspaceValidation.number", { field: t("simPanel.seed") }));
  time("sim-panel-duration", t("simPanel.stopAfter"), sim.durationMs);
  sim.traffic.forEach((p, i) => {
    const id = `sim-panel-traffic-${i}`;
    const label = (field: string) => t("simPanel.trafficField", { number: i + 1, field });
    target(`${id}-node`, label(t("simPanel.startsAt")), nodes.has(p.node));
    const s = p.shape;
    if (s.kind === "burst") {
      range(`${id}-count`, label(t("messageTypes.messages")), s.count, LIMITS.maxMessageCount, true);
      time(`${id}-at`, label(t("simPanel.at")), s.atMs);
      time(`${id}-spread`, label(t("simPanel.over")), s.spreadMs);
    } else {
      time(`${id}-from`, label(t("simPanel.from")), "fromMs" in s ? s.fromMs : undefined);
      time(
        `${id}-duration`,
        label(s.kind === "spike" ? t("simPanel.total") : t("simPanel.for")),
        "durationMs" in s ? s.durationMs : undefined,
      );
      if (s.kind === "constant") range(`${id}-rate`, label(t("simPanel.rate")), s.ratePerSec, LIMITS.maxRatePerSec);
      if (s.kind === "spike") {
        range(`${id}-base`, label(t("simPanel.base")), s.baseRate, LIMITS.maxRatePerSec);
        range(`${id}-peak`, label(t("simPanel.peak")), s.peakRate, LIMITS.maxRatePerSec);
        time(`${id}-at`, label(t("simPanel.peakAt")), s.atMs);
        time(`${id}-peak-for`, label(t("simPanel.peakFor")), s.peakMs);
      }
      if (s.kind === "ramp") {
        range(`${id}-start-rate`, label(t("simPanel.startRate")), s.startRate, LIMITS.maxRatePerSec);
        s.stages.forEach((stage, j) => {
          time(
            `${id}-stage-${j}-duration`,
            label(t("simPanel.stageSecondsNumber", { number: j + 1 })),
            stage.durationMs,
          );
          range(
            `${id}-stage-${j}-rate`,
            label(t("simPanel.stageRateNumber", { number: j + 1 })),
            stage.targetRate,
            LIMITS.maxRatePerSec,
          );
        });
      }
    }
  });
  // Validation reads only each purge's target, independently of editor list admission.
  const stepCaches = new Map<number, { valid: boolean; table: import("../model/caching").CacheTable | undefined }>();
  if (diagram.nodes.length + (sim.timeline?.length ?? 0) <= MAX_FAULT_WORK) {
    const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
    for (const [fault, caches, index] of timelineConfigurations(diagram, sim)) {
      if (fault.kind !== "purge") continue;
      const node = byId.get(fault.node);
      const table = caches.get(fault.node);
      stepCaches.set(index, {
        valid: !!node && cacheEnabled(diagram.planning, node.stencil, stencilRole(node.stencil), table),
        table,
      });
    }
  }
  sim.timeline?.forEach((step, i) => {
    const id = `sim-panel-step-${i}`;
    const label = (field: string) => t("simPanel.timelineField", { number: i + 1, field });
    time(`${id}-time`, label(t("simPanel.time")), step.atMs);
    const a = step.action;
    if (a.do === "fault") {
      const effective = stepCaches.get(i);
      target(
        `${id}-fault-target`,
        label(t("simPanel.target")),
        // The effective targets are purge targets; every other Fault kind targets the diagram itself.
        a.fault.kind === "purge"
          ? !!effective?.valid
          : faultTargets(diagram, a.fault.kind).some((n) => n.id === faultTarget(a.fault)),
      );
      const fault = a.fault;
      if (fault.kind === "deploy" && fault.steps && !isSteps(fault.steps))
        add(`${id}-deploy-shares`, label(t("deploy.ownProblem")));
      if (fault.kind === "purge" && fault.rule !== undefined) {
        const table = effective?.table;
        if (!(fault.rule === "" ? table?.default : table?.rules.some((r) => r.id === fault.rule)))
          add(
            `${id}-fault-rule`,
            t("cache.missingPurgeRule", { step: i + 1, rule: fault.rule || t("cache.everythingElse") }),
          );
      }
    } else if (a.do !== "note") target(`${id}-node`, label(t("simPanel.targetNode")), nodes.has(a.node));
    if (a.do === "inject")
      range(`${id}-count`, label(t("messageTypes.messages")), a.count, LIMITS.maxMessageCount, true);
    if (a.do === "props") {
      const key = Object.keys(a.props)[0];
      const property = editableProperties.find((property) => property.key === key);
      if (property)
        range(`${id}-value`, label(t("simPanel.propertyName", { key })), Number(a.props[key]), property.maximum);
    }
  });
  sim.expectations?.forEach((e, i) => {
    const label = (field: string) => t("simPanel.expectationField", { number: i + 1, field });
    const id = `sim-panel-expectation-${i}`;
    if ("node" in e.metric) target(`${id}-node`, label(t("simPanel.metricNode")), nodes.has(e.metric.node));
    if (!Number.isFinite(e.value))
      add(`${id}-value`, t("workspaceValidation.number", { field: label(t("simPanel.value")) }));
    if (e.when === "at") time(`${id}-at`, label(t("simPanel.at")), e.atMs);
  });
  return errors;
}

export interface SimWarning {
  /** Where to show it in the panel: "traffic:<id>", "timeline:<index>", "expectation:<id>", "simulation". */
  where: string;
  text: string;
}

export function simulationWarnings(sim: Simulation, diagram: DiagramFile): SimWarning[] {
  const nodes = new Set(diagram.nodes.map((n) => n.id));
  const out: SimWarning[] = [];
  const missing = (where: string, id: string, what: "start" | "focus" | "target" | "metric") => {
    if (!nodes.has(id)) out.push({ where, text: t("simPanel.missingNode", { what, id }) });
  };
  if (!sim.title.trim()) out.push({ where: "simulation", text: t("simPanel.needsTitle") });
  if (!sim.traffic.length && !(sim.timeline ?? []).some((s) => s.action.do === "inject")) {
    out.push({ where: "simulation", text: t("simPanel.nothingSends") });
  }
  for (const p of sim.traffic) {
    missing(`traffic:${p.id}`, p.node, "start");
    const s = p.shape;
    const bad =
      (s.kind === "burst" && !(s.count > 0)) ||
      (s.kind === "constant" && (!(s.ratePerSec > 0) || !(s.durationMs > 0))) ||
      (s.kind === "ramp" && !s.stages.some((st) => st.durationMs > 0)) ||
      (s.kind === "spike" && !(s.durationMs > 0));
    if (bad) out.push({ where: `traffic:${p.id}`, text: t("simPanel.sendsNothing") });
  }
  (sim.timeline ?? []).forEach((step, i) => {
    const a = step.action;
    if (a.do === "note") (a.focus ?? []).forEach((id) => missing(`timeline:${i}`, id, "focus"));
    else if (a.do === "fault") {
      const f = a.fault;
      const valid =
        f.kind === "boundary"
          ? diagram.groups?.some((g) => g.id === f.boundary)
          : f.kind === "link"
            ? canCutLink(diagram, f.edge)
            : nodes.has(f.node);
      if (!valid) out.push({ where: `timeline:${i}`, text: t("fault.chooseTarget", { target: faultTarget(f) }) });
    } else missing(`timeline:${i}`, a.node, "target");
    if (!(step.atMs >= 0)) out.push({ where: `timeline:${i}`, text: t("simPanel.negativeTime") });
  });
  for (const e of sim.expectations ?? []) {
    if ("node" in e.metric) missing(`expectation:${e.id}`, e.metric.node, "metric");
    if (!Number.isFinite(e.value)) out.push({ where: `expectation:${e.id}`, text: t("simPanel.notANumber") });
  }
  const ids = sim.traffic.map((p) => p.id);
  if (new Set(ids).size !== ids.length) out.push({ where: "simulation", text: t("simPanel.sharedId") });
  return out;
}
