import { t } from "../i18n";
import type { TimelineMarker } from "../sim/types";

/**
 * A run marker's words. The run writes a step's in English; a fault's are the reader's already, and notes and traffic
 * names the author's. `name` finds a node's name; the id stands for one that's gone. Where traffic starts and ends isn't
 * drawn (`placeMarkers`).
 */
export function markerWords({ kind, label }: TimelineMarker, name?: (id: string) => string | undefined): string {
  if (kind === "note" || kind === "fault" || kind === "traffic" || !label.startsWith(`${kind}: `)) return label;
  const id = label.slice(kind.length + 2);
  return t("planning.markerStep", { kind, node: name?.(id) || id });
}
