import { estimateCardSize } from "../canvas/nodes/size";
import { allOrders, fewestCrossings } from "../editor/fewestCrossings";
import { layeredLayout } from "../editor/layout";
import type { Order } from "../editor/layerOrder";
import { canNest, nestedLayout, SHAPES, type Shape } from "../editor/nestedLayout";
import { isObstacle } from "../canvas/annotations";
import type { DiagramFile } from "../model/types";
import { laysOutAll, placeNew, type Arrange, type PlaceMode } from "./place";

/**
 * `placeNew`, where a whole new layout is the one whose lines cross least (docs/research/fewer-crossings.md). The
 * skill's scripts use `placeNew` itself: the router that judges the layouts doesn't fit in their download.
 */
export function placeWhole(
  diagram: DiagramFile,
  newIds: readonly string[],
  mode: PlaceMode = "auto",
  touchedGroups: readonly string[] = [],
  keepOutside: readonly string[] = [],
  units: readonly (readonly string[])[] = [],
): DiagramFile {
  const place = (arrange?: Arrange) => placeNew(diagram, newIds, mode, touchedGroups, keepOutside, units, arrange);
  if (!laysOutAll(diagram, new Set(newIds), mode)) return place();
  const { edges, direction } = diagram;
  const sized = (nodes: DiagramFile["nodes"]) => nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) }));
  const flat = (order: Order) => () => place((nodes) => layeredLayout({ nodes, edges, direction, order }));
  // Each boundary laid out on its own keeps what belongs together close.
  const nested = (order: Order, shape: Shape) => () =>
    place((nodes) => nestedLayout({ ...diagram, nodes: sized(nodes) }, order, shape));
  const orders = allOrders(edges.length);
  const others = canNest(diagram) ? SHAPES.flatMap((s) => orders.map((o) => nested(o, s))) : [];
  return fewestCrossings([() => place(), ...orders.map(flat), ...others], (d) => ({
    ...d,
    nodes: [...sized(d.nodes), ...(d.annotations ?? []).filter((a) => isObstacle(a.kind))],
  }))!;
}
