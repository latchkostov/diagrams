import { t } from "../i18n";
import { formatDuration, formatNumber } from "../i18n/format";
import { isolate } from "../live/bidi";
import { faultLabel } from "../model/faultWords";
import type { DiagramFile, TimelineAction } from "../model/types";
import { getStencil } from "../stencils/registry";
import { cleanText } from "../report/clean";
import type { LoadPlan, Note, Unseen } from "./plan";

// What the plan's notes say, in the dialog and in the script's comments. `diagram` has the names a timeline step lacks.

const nodeName = (diagram: DiagramFile, id: string) => {
  const node = diagram.nodes.find((n) => n.id === id);
  return isolate(cleanText(node ? node.label || getStencil(node.stencil).label : id));
};

function stepWords(action: TimelineAction, diagram: DiagramFile): string {
  if (action.do === "fault") return isolate(cleanText(faultLabel(action.fault, action.drill, diagram)));
  if (action.do === "status")
    return action.status === "up"
      ? t("loadTest.step.up", { node: nodeName(diagram, action.node) })
      : action.status === "down"
        ? t("loadTest.step.down", { node: nodeName(diagram, action.node) })
        : t("loadTest.step.paused", { node: nodeName(diagram, action.node) });
  return t("loadTest.step.props", { node: "node" in action ? nodeName(diagram, action.node) : "" });
}

export function noteWords(note: Note, diagram: DiagramFile): string {
  switch (note.kind) {
    case "startsInside":
      return t("loadTest.note.startsInside", { node: isolate(note.node) });
    case "noConnection":
      return t("loadTest.note.noConnection", { node: isolate(note.node) });
    case "message":
      return t("loadTest.note.message", { from: isolate(note.from), to: isolate(note.to) });
    case "store":
      return t("loadTest.note.store", { from: isolate(note.from), to: isolate(note.to) });
    case "denied":
      return t("loadTest.note.denied", { from: isolate(note.from), to: isolate(note.to) });
    case "retries":
      return t("loadTest.note.retries", { from: isolate(note.from), to: isolate(note.to) });
    case "step":
      return t("loadTest.note.step", { time: formatDuration(note.atMs), what: stepWords(note.action, diagram) });
    case "request":
      return t("loadTest.note.request", { from: isolate(note.from), to: isolate(note.to) });
    case "field":
      return t("loadTest.note.field", { from: isolate(note.from), to: isolate(note.to), name: isolate(note.name) });
    case "tooFew":
      return t("loadTest.note.tooFew", { from: isolate(note.from), to: isolate(note.to) });
    case "tooMany":
      return t("loadTest.note.tooMany", { from: isolate(note.from), to: isolate(note.to) });
    case "unreadable":
      return t("loadTest.note.unreadable");
    case "noAddress":
      return t("loadTest.note.noAddress", { to: isolate(note.to) });
    case "parameter":
      return t("loadTest.note.parameter", { count: note.count });
    case "body":
      return t("loadTest.note.body", { count: note.count });
    case "host":
      return t("loadTest.note.host", { host: isolate(note.host), to: isolate(note.to) });
    case "outside":
      return t("loadTest.note.outside", { to: isolate(note.to) });
    case "highRate":
      return t("loadTest.note.highRate", { rate: rateWords(note.rate) });
    case "manyUsers":
      return t("loadTest.note.manyUsers");
    case "burst":
      return t("loadTest.note.burst");
  }
}

export function unseenWords(why: Unseen): string {
  switch (why) {
    case "inside":
      return t("loadTest.unseen.inside");
    case "others":
      return t("loadTest.unseen.others");
    case "partly":
      return t("loadTest.unseen.partly");
    case "unclear":
      return t("loadTest.unseen.unclear");
    case "notSent":
      return t("loadTest.unseen.notSent");
    case "moment":
      return t("loadTest.unseen.moment");
    case "changing":
      return t("loadTest.unseen.changing");
  }
}

/** "312/s". */
export const rateWords = (rate: number) =>
  t("cache.perSecond", { rate: formatNumber(rate, { maximumFractionDigits: rate < 10 ? 1 : 0 }) });

/** "About 1,200 requests in 2 min, at most 40/s". */
export const sizeWords = (plan: LoadPlan) =>
  t("loadTest.size", {
    count: plan.count,
    time: formatDuration(plan.endMs),
    rate: rateWords(plan.peak),
  });
