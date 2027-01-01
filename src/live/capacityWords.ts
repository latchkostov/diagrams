import { t } from "../i18n/core";
import { formatList } from "../i18n/list";
import { brokerSpec } from "../model/brokers";
import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, Simulation } from "../model/types";
import { compileTopology } from "../sim/topology";
import { resolveMultiplier } from "../sim/units";
import { stencilRole } from "../stencils/roles";
import type { FixChange } from "./capacityModel";
import { formatCount } from "./format";
import { baseProps, type LiveInputs } from "./playbackInputs";

// The capacity surfaces' shared words. Apart from the model (capacityModel.ts), which the inspector loads too.

/** "Payments 2 → 5 replicas". */
export const changeWords = (c: FixChange): string => {
  const name = c.label;
  if (c.key === "size") return t("capacityView.size", { name, size: c.to, model: c.model });
  const values = { name, from: c.from, to: c.to };
  if (c.key === "gbps") return t("capacityView.gbps", values);
  return c.key === "partitions" ? t("capacityView.partitions", values) : t("capacityView.replicas", values);
};

/** "orders", "orders and payments", "orders and 2 more". */
export function brokerList(names: readonly string[]): string {
  const [first = "", second] = names;
  if (second === undefined) return first;
  return names.length === 2
    ? formatList([first, second])
    : t("capacityView.namesMore", { name: first, count: names.length - 1 });
}

/**
 * Where a down consumer's messages are: "Messages wait in orders until it's back (49 so far)". The live callout and
 * the capacity callout say the same, the live one with the count it sees.
 */
export function waitDetail(brokers: readonly string[], count?: number): string {
  const list = brokerList(brokers);
  return count !== undefined && count > 0
    ? t("capacityView.waitBackCount", { brokers: list, messages: formatCount(count) })
    : t("capacityView.waitBack", { brokers: list });
}

/**
 * Why raising a topic's partitions changes nothing, by topic id, for the notes under Partitions in the Inputs panel:
 * only topics raised past their saved value, and only where that can't help. Partitions cap how many consumers in
 * one group work in parallel; they don't speed up publishing. One topology and one node index for every row (none
 * at all while nothing is raised), so a panel of hundreds of topics stays linear.
 */
export function partitionsNotes(d: DiagramFile, sim: Simulation | null, inputs: LiveInputs): Map<string, string> {
  const notes = new Map<string, string>();
  const raised = d.nodes.filter(
    (n) =>
      brokerSpec(n.stencil, stencilRole(n.stencil), d.planning)?.partitioned &&
      baseProps(d, n, sim, inputs.props[n.id]).partitions > baseProps(d, n, sim).partitions,
  );
  if (!raised.length) return notes;
  const groupsOf = compileTopology(d).groups;
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const capacity = inputs.capacity ?? resolveMultiplier(sim?.multipliers?.capacity);
  const replicas = (id: string) => {
    const member = byId.get(id)!;
    if (stencilRole(member.stencil) !== "processor") return Infinity;
    return Math.max(1, Math.round(baseProps(d, member, sim, inputs.props[id]).replicas * capacity));
  };
  for (const node of raised) {
    const groups = groupsOf.get(node.id) ?? [];
    if (!groups.length) {
      notes.set(
        node.id,
        revisionAtLeast(d.planning?.revision, "p2") ? t("broker.noReader") : t("capacityView.partitionsUnread"),
      );
      continue;
    }
    const { partitions: now, hotKeyShare } = baseProps(d, node, sim, inputs.props[node.id]);
    // They take the other messages away from the busiest one, never the key's own.
    if (hotKeyShare) {
      notes.set(node.id, t("capacityView.partitionsHotKey"));
      continue;
    }
    const most = Math.max(...groups.map((g) => g.members.reduce((sum, id) => sum + replicas(id), 0)));
    if (!(most < now)) continue;
    notes.set(
      node.id,
      revisionAtLeast(d.planning?.revision, "p2")
        ? t("broker.assignmentNote")
        : groups.length > 1
          ? t("capacityView.partitionsLargest", { count: most })
          : t("capacityView.partitionsGroup", { count: most }),
    );
  }
  return notes;
}
