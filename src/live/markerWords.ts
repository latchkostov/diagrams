import { t } from "../i18n";
import type { TimelineMarker } from "../sim/types";

/**
 * A run marker's words. The run writes a step's in English; a fault's are the reader's already, and notes and traffic
 * names the author's. Where traffic starts and ends isn't drawn (`placeMarkers`).
 */
export function markerWords({ kind, label }: TimelineMarker): string {
  if (kind === "note" || kind === "fault" || kind === "traffic" || !label.startsWith(`${kind}: `)) return label;
  return t("planning.markerStep", { kind, node: label.slice(kind.length + 2) });
}
