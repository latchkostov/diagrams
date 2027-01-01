import type { DiagramFile } from "../../model/types";
import { t } from "../../i18n";
import { isolate } from "../bidi";

/**
 * What to call a component in an answer: with the boundary it's in when it can't be seen (`cardOf`: the collapsed
 * boundary that stands for it on the canvas), or when another component has the same name.
 */
export function componentNames(diagram: DiagramFile, cardOf: (id: string) => string | undefined) {
  const label = (id: string, text: string) => text.trim() || id;
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  const groups = new Map(diagram.groups?.map((g) => [g.id, g.label.trim()]));
  const times = new Map<string, number>();
  for (const n of diagram.nodes) times.set(label(n.id, n.label), (times.get(label(n.id, n.label)) ?? 0) + 1);
  return (id: string): string => {
    const node = nodes.get(id);
    const name = label(id, node?.label ?? "");
    const at = cardOf(id) ?? (times.get(name)! > 1 ? node?.group : undefined);
    const boundary = at && groups.get(at);
    return boundary ? t("tryTraffic.inBoundary", { name: isolate(name), boundary: isolate(boundary) }) : name;
  };
}
