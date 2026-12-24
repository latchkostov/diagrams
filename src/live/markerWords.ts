import { t } from "../i18n";
import type { TimelineMarker } from "../sim/types";

/** A run marker's words. The run writes them in English; notes, faults and profile names are already the reader's. */
export function markerWords({ kind, label }: TimelineMarker): string {
  if (kind === "traffic")
    return label.endsWith(" ends") ? t("planning.trafficEnds", { name: label.slice(0, -" ends".length) }) : label;
  if (kind === "note" || kind === "fault" || !label.startsWith(`${kind}: `)) return label;
  return t("planning.markerStep", { kind, node: label.slice(kind.length + 2) });
}
