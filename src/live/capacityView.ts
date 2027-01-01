// On-demand capacity analysis. Playback inputs stay in capacityModel.
import { revisionAtLeast } from "../model/revisions";
import type { DiagramFile, DiagramNode, SimRole, Simulation } from "../model/types";
import { SIM_LIMITS } from "../interop/native";
import { t } from "../i18n/core";
import { assignmentLabel } from "../stencils/brokerVocabulary";
import { stencilRole } from "../stencils/roles";
import { MAY_LAG, type NodeCapacity } from "../sim/capacity";
import { analyzePlanningCapacity, sizingFix } from "../sim/capacityPlanning";
import { compileTopology } from "../sim/topology";
import { brokerFeeds } from "../sim/brokerFeeds";
import { formatRate } from "./format";
import {
  rank,
  baseProps,
  usedPercent,
  heatLevel,
  hasEstimate,
  isModeled,
  type CapacityView,
  type FixChange,
  type HeatLevel,
  type NodeHeat,
  type RunStatus,
} from "./capacityModel";
import { brokerList, changeWords, waitDetail } from "./capacityWords";
const BROKERS: ReadonlySet<SimRole> = new Set(["topic", "stream", "queue"]);
const keeps = (role: SimRole) => role === "topic" || role === "stream";
const roleOf = (n: DiagramNode): SimRole => stencilRole(n.stencil);

function nodeText(n: NodeCapacity, status?: NodeHeat["status"], noReader = false, waitsIn?: string[]): string {
  if (!(n.offered > 0)) return "";
  const rate = formatRate(n.offered);
  if (status === "down")
    return waitsIn
      ? t("capacityView.downWaiting", { rate, brokers: brokerList(waitsIn) })
      : t("capacityView.downFailing", { rate });
  if (status === "paused") return t("capacityView.pausedWaiting", { rate });
  if (noReader) return keeps(n.role) ? t("capacityView.unreadKept", { rate }) : t("capacityView.noConsumer", { rate });
  if (n.capacity === Infinity) return n.managed ? t("admission.unknown") : t("capacityView.noLimit", { rate });
  if (n.managed && !n.queued && !Number.isFinite(n.utilization)) return t("admission.zeroCapacity", { rate });
  if (!Number.isFinite(n.utilization)) return t("capacityView.noCapacity", { rate });
  return t("capacityView.usage", {
    percent: usedPercent(n),
    rate,
    capacity: (n.mayLag ? "~" : "") + formatRate(n.capacity),
  });
}

/** What the sums know about a hot key's reader, and what can help. They don't know what is enough. */
function hotKeyWords({ hotRead, mayLag }: NodeCapacity, nodes: Record<string, NodeCapacity>): string {
  const facts = hotRead && {
    topic: nodes[hotRead.topic].label,
    gets: formatRate(hotRead.gets),
    takes: formatRate(hotRead.takes),
  };
  return [
    facts && t("capacityView.hotRead", facts),
    mayLag && t("capacityView.sharedThreads"),
    hotRead?.keyFull
      ? t("capacityView.keyFull")
      : mayLag
        ? t("capacityView.hotKeyHelpShared")
        : t("capacityView.hotKeyHelp"),
  ]
    .filter(Boolean)
    .join(" ");
}

// Planning (gateways and stores unlimited) and the fix's sizing are shared with the capacity check.

/** Nodes ranked busiest first (modeled roles with traffic only). */
export function rankedNodes(d: DiagramFile, nodes: Record<string, NodeHeat>): NodeHeat[] {
  const order = new Map(d.nodes.map((n, i) => [n.id, i]));
  return Object.values(nodes)
    .filter((n) => n.modeled && n.offered > 0 && n.capacity !== Infinity)
    .sort(rank(order));
}

/**
 * The one-click fix: raise replicas on every service at ≥ 90% so it lands around 55%, and raise a
 * topic's partitions when its consumer group needs more of them (including idle replicas on the
 * top bottleneck). Values are base props (before Capacity ×), ready to save. The sizing is shared with
 * the capacity check (src/sim/capacityPlanning.ts).
 */
export function computeFix(
  d: DiagramFile,
  sim: Simulation,
  nodes: Record<string, NodeHeat>,
  top?: NodeHeat,
  status?: RunStatus,
) {
  const busy = top && (top.level === "warn" || top.level === "hot" || top.level === "over");
  const sized = sizingFix(d, sim, rankedNodes(d, nodes), {
    idle: busy && top.idleReplicas > 0 ? top.id : undefined,
    status,
    maxCount: SIM_LIMITS.count,
  });
  if (!sized) return null;
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const changes: FixChange[] = sized.map((c) => ({ ...c, label: byId.get(c.nodeId)!.label }));
  const phrase = (c: FixChange) =>
    c.key === "partitions" && revisionAtLeast(d.planning?.revision, "p2")
      ? t("broker.fix", {
          name: c.label,
          kind: assignmentLabel(baseProps(d, byId.get(c.nodeId)!, sim).broker),
          count: c.to,
        })
      : changeWords(c);
  const label =
    changes.length <= 2
      ? changes.map(phrase).join(", ")
      : t("capacityView.fixMore", {
          first: phrase(changes[0]),
          second: phrase(changes[1]),
          count: changes.length - 2,
        });
  return { changes, label };
}

/** Down or paused, as the run (then the simulation's setup, then the diagram) has it. */
function nodeStatus(n: DiagramNode, sim: Simulation, status?: RunStatus): NodeHeat["status"] {
  const s = status?.[n.id] ?? sim.setup?.status?.[n.id] ?? n.props?.status;
  return s === "down" || s === "paused" ? s : undefined;
}

const states = (out: readonly NodeHeat[]) => new Set(out.map((n) => n.status));

/** "Payments is down", "Payments and 1 more are down", "… are down or paused". */
function outageHeadline(out: NodeHeat[]): string {
  const state = states(out).size > 1 ? "mixed" : out[0].status!;
  const name = out[0].label;
  return out.length > 1
    ? t("capacityView.outages", { state, name, count: out.length - 1 })
    : t("capacityView.outage", { state, name });
}

/**
 * Planning analysis for the heat map, the bottleneck callout and the panel rows. Cheap and pure.
 * `status` is the run's node statuses right now (chaos on the timeline, Kill / Pause), so the callout
 * reports an outage instead of a plan that assumes everything is up.
 */
export function capacityView(
  d: DiagramFile,
  sim: Simulation,
  status?: RunStatus,
  readyReplicas?: Readonly<Record<string, number>>,
): CapacityView {
  const analysis = analyzePlanningCapacity(d, sim, { status, readyReplicas });
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const compiled = compileTopology(d);
  const routes = compiled.outgoing;
  const nodes: Record<string, NodeHeat> = {};
  /** The brokers feeding a node, when every flow into it comes from one (dead-letter routes and deny rules aside). */
  // Where a down node's messages are, as playback delivers them (brokerFeeds, shared with the live callout).
  const feeds = brokerFeeds(compiled, (id) => (byId.has(id) ? roleOf(byId.get(id)!) : undefined));
  const fedByBrokers = (id: string): string[] | undefined =>
    feeds.get(id)?.map((b) => byId.get(b)?.label || b) ?? undefined;
  for (const [id, n] of Object.entries(analysis.nodes)) {
    // A network device is a gateway with a real ceiling (its datasheet's throughput).
    const modeled = isModeled(n.role) || !!n.device || !!n.managed;
    const st = byId.has(id) ? nodeStatus(byId.get(id)!, sim, status) : undefined;
    // A broker with no route out: nothing consumes it (dead-letter routes don't read it either).
    const noReader = BROKERS.has(n.role) && !routes.get(id)?.length;
    // Unlimited brokers (only unthrottled consumers) never limit anything: no colour. A node that's
    // down or paused is out of capacity whatever its role.
    const limited = (modeled && n.capacity !== Infinity) || (!!st && n.role !== "none");
    const level = limited ? heatLevel(n.utilization, n.offered) : "idle";
    const waitsIn = st ? fedByBrokers(id) : undefined;
    nodes[id] = {
      ...n,
      modeled,
      ...(st ? { status: st } : {}),
      ...(waitsIn ? { waitsIn } : {}),
      ...(noReader ? { noReader } : {}),
      // A topic nobody reads isn't overloaded: it keeps what's published. Amber, never pulsing red.
      level: noReader && !st && keeps(n.role) && level === "over" ? "warn" : level,
      text: nodeText(n, st, noReader, waitsIn),
    };
  }
  const ranked = rankedNodes(d, nodes);
  const top = ranked[0];
  const busiest = ranked.find(hasEstimate);
  const fix = computeFix(d, sim, nodes, top, status);
  // Nearly full is where it may fall behind already. When it's surely over, or something else is, that comes first.
  const near = ranked.find((n) => n.mayLag === n.id || (n.mayLag && n.utilization >= MAY_LAG));
  const lags = near && (near === top || top.level === "ok" || top.level === "warn") && !(near.utilization > 1);
  const over = ranked.filter((n) => n.level === "over" || n.level === "hot");
  // Outages lead: a down service isn't a sizing problem, and "Healthy" would be wrong.
  const out = d.nodes
    .map((n) => nodes[n.id])
    .filter((n): n is NodeHeat => !!n?.status && n.role !== "none" && n.role !== "source");
  let headline: string, detail: string;
  // What a queue or log feeds waits for room (p4-w3); what's pushed is refused.
  const refuses = !!top?.managed && !top.queued;
  let addConsumer: string | undefined;
  if (out.length) {
    headline = outageHeadline(out);
    const first = out[0];
    // A consumer behind a broker doesn't lose its messages while it's down: they wait in the broker.
    const waiting = out.every((n) => n.waitsIn);
    const many = out.length > 1;
    detail =
      first.status === "down"
        ? waiting
          ? many
            ? t("capacityView.waitAllBack", { brokers: brokerList([...new Set(out.flatMap((n) => n.waitsIn!))]) })
            : waitDetail(first.waitsIn!)
          : many
            ? t("capacityView.failAllBack")
            : t("capacityView.failBack")
        : many
          ? t("capacityView.pausedQueues")
          : t("capacityView.pausedQueue");
    if (states(out).size > 1) detail = waiting ? t("capacityView.mixedWait") : t("capacityView.mixedFail");
    if (busiest && (busiest.level === "over" || busiest.level === "hot")) {
      const values = { name: busiest.label, text: busiest.text };
      detail += ` ${busiest.level === "over" ? t("capacityView.alsoOver", values) : t("capacityView.alsoNear", values)}`;
    }
  } else if (!top) {
    const unknown = Object.values(nodes).some((n) => n.managed && n.offered > 0 && n.capacity === Infinity);
    headline = unknown ? t("admission.unknownShort") : t("capacityView.noTraffic");
    detail = unknown ? t("admission.unknown") : t("capacityView.noTrafficDetail");
  } else if (top.noReader) {
    // Not "can't keep up": nothing reads it. Partitions only cap the consumers in a group, so they can't help.
    headline = t("capacityView.nobodyReads", { name: top.label });
    detail = keeps(top.role)
      ? revisionAtLeast(d.planning?.revision, "p2")
        ? t("broker.noReader")
        : t("capacityView.keepsUnread")
      : t("capacityView.waitsUnread");
    addConsumer = top.id;
  } else if (!Number.isFinite(top.utilization)) {
    headline = refuses
      ? t("admission.zeroHeadline", { label: top.label })
      : t("capacityView.stuck", { name: top.label });
    detail = refuses ? t("admission.zeroDetail") : t("capacityView.stuckDetail");
  } else if (lags) {
    headline = t("capacityView.mayLag", { name: nodes[near.mayLag!].label });
    detail = nodes[near.mayLag!].text;
  } else if (top.idleReplicas > 0 && top.level !== "ok") {
    headline = t("capacityView.idle", { name: top.label, idle: top.idleReplicas, total: top.replicas });
    detail = top.assignment
      ? `${t("broker.assigned", { active: top.activeReplicas, configured: top.replicas })} · ${assignmentLabel(top.assignment)}. ${top.text}`
      : t("capacityView.idleDetail", { text: top.text });
  } else if (top.level === "over" || top.level === "hot") {
    const values = { name: top.label, count: over.length - 1 };
    headline =
      over.length > 1
        ? top.level === "over"
          ? t("capacityView.overMore", values)
          : t("capacityView.nearMore", values)
        : top.level === "over"
          ? t("capacityView.over", { name: top.label })
          : t("capacityView.near", { name: top.label });
    detail =
      top.managed && !top.hotRead?.keyFull
        ? `${top.text}. ${refuses ? t("admission.reduce") : t("admission.increase")}`
        : top.text;
  } else if (top.level === "warn") {
    headline = t("capacityView.busy", { name: top.label });
    detail = t("capacityView.busyDetail", { text: top.text });
  } else {
    headline = t("capacityView.healthy");
    detail = t("capacityView.busiest", { name: top.label, text: top.text });
  }
  const held = lags ? near : top;
  if (!out.length && held && Number.isFinite(held.utilization)) {
    const over = !fix && (held.level === "over" || held.level === "hot");
    if (held.mayLag || held.hotRead?.keyFull || (held.hotRead && over))
      detail = `${detail.replace(/\.$/, "")}. ${hotKeyWords(held, nodes)}`;
  }
  if (!analysis.converged) detail += ` ${t("capacityView.unsettled")}`;
  const tone: HeatLevel = out.length ? "over" : lags && top.level === "ok" ? "warn" : (top?.level ?? "idle");
  const lead = out.length ? out[0] : top;
  return {
    nodes,
    top: lead,
    busiest,
    tone,
    headline,
    detail,
    fix,
    ...(addConsumer ? { addConsumer } : {}),
    converged: analysis.converged,
  };
}
