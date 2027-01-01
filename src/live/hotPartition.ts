import { t } from "../i18n";
import { brokerSpec } from "../model/brokers";
import type { DiagramFile } from "../model/types";
import { stencilRole } from "../stencils/roles";
import { isolate } from "./bidi";
import type { LiveController } from "./controller";
import { formatCount } from "./format";

/**
 * Where a topic's messages wait, when one key gets more than the others: "Partition 1: 1,191 waiting. The other 5: 0."
 * Only what is counted now, not why it waits or what would help. With several consumer groups it is about the one with
 * the most waiting, and names it. Nothing for a topic without a key, or that nobody reads.
 */
export function hotPartitionText(
  controller: Pick<LiveController, "partitionLag">,
  { nodes, planning }: DiagramFile,
  id: string,
  groups?: ReadonlyMap<string, string>,
): string | undefined {
  const lag = controller.partitionLag(id);
  if (!lag) return undefined;
  const stencil = nodes.find((n) => n.id === id)?.stencil ?? "";
  const text = t("hover.partitionLag", {
    unit: brokerSpec(stencil, stencilRole(stencil), planning)?.assignment ?? "",
    number: lag.partition,
    count: formatCount(lag.waiting),
    others: lag.partitions - 1,
    rest: formatCount(lag.others),
  });
  return groups && groups.size > 1 ? `${isolate(groups.get(lag.group) ?? lag.group)} · ${text}` : text;
}
