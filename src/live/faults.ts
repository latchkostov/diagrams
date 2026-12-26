import { timelineConfigurations } from "../model/timelineConfiguration";
import type { DiagramFile, Simulation, TimelineStep } from "../model/types";
import { type DrillPreset, type Fault } from "../model/faults";
import { faultTopology, MAX_FAULT_WORK } from "../model/faultRuntime";
import { stencilRole } from "../stencils/roles";
import { deployTargets, newDeployment } from "../model/deploy";
import { baseStencilId } from "../stencils/vendorParents";
import { SIM_LIMITS } from "../model/simLimits";
import { cacheEnabled, type CacheTable } from "../model/caching";

export { drillName } from "../model/faultWords";

const targetCache = new WeakMap<DiagramFile, Map<Fault["kind"], { id: string; label: string }[]>>();
const setups = new WeakMap<DiagramFile, WeakMap<object, DiagramFile>>();
export function faultDiagram(diagram: DiagramFile, simulation: Simulation): DiagramFile {
  const props = simulation.setup?.props;
  if (!props) return diagram;
  const cache = setups.get(diagram) ?? new WeakMap<object, DiagramFile>();
  setups.set(diagram, cache);
  let effective = cache.get(props);
  if (!effective) {
    effective = {
      ...diagram,
      nodes: diagram.nodes.map((n) => (props[n.id] ? { ...n, props: { ...n.props, ...props[n.id] } } : n)),
    };
    cache.set(props, effective);
  }
  return effective;
}
export interface PurgeConfiguration {
  targets: { id: string; label: string }[];
  table?: CacheTable;
}
export function faultStepCaches(diagram: DiagramFile, simulation: Simulation): Map<number, PurgeConfiguration> {
  const result = new Map<number, PurgeConfiguration>();
  let work = diagram.nodes.length + (simulation.timeline?.length ?? 0);
  // Only the editor retains target lists, one per Fault step: any step's Kind can change to Purge, so
  // each needs the purge targets in effect at that point. Admit their worst-case size before the walk.
  for (const { action } of simulation.timeline ?? []) if (action.do === "fault") work += diagram.nodes.length;
  if (work > MAX_FAULT_WORK) return result;
  let revision = -1;
  let targets: PurgeConfiguration["targets"] = [];
  for (const [fault, caches, index, current] of timelineConfigurations(diagram, simulation)) {
    if (revision !== current) {
      targets = diagram.nodes.filter((n) =>
        cacheEnabled(diagram.planning, n.stencil, stencilRole(n.stencil), caches.get(n.id)),
      );
      revision = current;
    }
    result.set(index, {
      targets,
      table: fault.kind === "purge" ? caches.get(fault.node) : undefined,
    });
  }
  return result;
}
export function faultTargets(diagram: DiagramFile, kind: Fault["kind"]): { id: string; label: string }[] {
  let cache = targetCache.get(diagram);
  if (!cache) targetCache.set(diagram, (cache = new Map()));
  const cached = cache.get(kind);
  if (cached) return cached;
  const targets = buildTargets(diagram, kind);
  cache.set(kind, targets);
  return targets;
}
function buildTargets(diagram: DiagramFile, kind: Fault["kind"]): { id: string; label: string }[] {
  if (kind === "purge")
    return diagram.nodes.filter((n) =>
      cacheEnabled(diagram.planning, n.stencil, stencilRole(n.stencil), n.props?.cache),
    );
  if (kind === "boundary") return diagram.groups ?? [];
  if (kind === "deploy") return deployTargets(diagram.nodes);
  if (kind === "link") {
    const { nodes, links } = faultTopology(diagram);
    return [...links.values()].map((e) => ({
      id: e.id,
      label: e.label || `${nodes.get(e.from)?.label ?? e.from} → ${nodes.get(e.to)?.label ?? e.to}`,
    }));
  }
  return diagram.nodes;
}

/** The flows from one boundary to another: what lost connectivity between regions means. */
function crossing(diagram: DiagramFile) {
  const { nodes, links } = faultTopology(diagram);
  const groups = new Set(diagram.groups?.map((g) => g.id));
  const group = (id: string) => nodes.get(id)?.group;
  return faultTargets(diagram, "link").filter(({ id }) => {
    const { from, to } = links.get(id)!;
    return group(from) !== group(to) && groups.has(group(from)!) && groups.has(group(to)!);
  });
}

export function defaultFault(kind: Fault["kind"], diagram: DiagramFile): Fault {
  const target = faultTargets(diagram, kind);
  if (kind === "boundary") return { kind, boundary: target[0]?.id ?? "", down: true };
  if (kind === "link") return { kind, edge: (crossing(diagram)[0] ?? target[0])?.id ?? "", cut: true };
  if (kind === "purge") return { kind, node: target[0]?.id ?? "", mode: "hard" };
  const roles = new Map(diagram.nodes.map((node) => [node.id, stencilRole(node.stencil)]));
  const node =
    target.find((n) => roles.get(n.id) === "processor")?.id ??
    target.find((n) => roles.get(n.id) === "gateway" || roles.get(n.id) === "store")?.id ??
    target[0]?.id ??
    "";
  if (kind === "node") return { kind, node: dependencyTargets(diagram)[0]?.id ?? node, down: true };
  if (kind === "deploy") {
    // The drill is about more than one instance, so a component that has them comes first.
    const to = diagram.nodes.find((n) => target.includes(n) && Number(n.props?.replicas) > 1);
    const first = to ?? diagram.nodes.find((n) => target.includes(n));
    return newDeployment(first?.id ?? "", first?.stencil);
  }
  if (kind === "slow") return { kind, node, factor: 5 };
  return { kind, node, rate: 0.5 };
}

/**
 * Model APIs count as outside dependencies (the same set src/stencils/edgeKind.ts treats as one); vendor models
 * (Bedrock, Gemini, Mistral) alias to generic.llm.
 */
const MODEL_APIS = new Set(["openai", "anthropic.claude", "generic.llm", "generic.ml-model"]);
const dependencyCache = new WeakMap<DiagramFile, { id: string; label: string }[]>();

/**
 * What a dependency outage can take down: data stores, outside dependencies and model APIs, the ones something
 * calls first (a request), then the ones something sends to, then the rest in diagram order.
 */
export function dependencyTargets(diagram: DiagramFile): { id: string; label: string }[] {
  const cached = dependencyCache.get(diagram);
  if (cached) return cached;
  const incoming = new Map<string, number>();
  for (const e of diagram.edges) {
    if (e.relation && e.relation !== "flow") continue;
    incoming.set(e.to, Math.max(incoming.get(e.to) ?? 0, e.kind === "sync" ? 2 : 1));
  }
  const targets = diagram.nodes
    .map((n, index) => ({ n, index, rank: incoming.get(n.id) ?? 0 }))
    .filter(({ n }) => {
      const role = stencilRole(n.stencil);
      return role === "store" || role === "sink" || MODEL_APIS.has(baseStencilId(n.stencil));
    })
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .map(({ n }) => n);
  dependencyCache.set(diagram, targets);
  return targets;
}

/** Targets a drill preset can use. */
export function drillTargets(preset: DrillPreset, diagram: DiagramFile): { id: string; label: string }[] {
  return preset === "dependency-outage"
    ? dependencyTargets(diagram)
    : preset === "region-connectivity"
      ? crossing(diagram)
      : faultTargets(diagram, drillKind(preset));
}

/** How long a dependency outage lasts before its restore step. */
export const DEPENDENCY_OUTAGE_MS = 10_000;

/**
 * The timeline steps a preset adds at `atMs`. A dependency outage is a window: the outage, then a restore
 * 10 s later; the other presets add one step, restored by another the author adds.
 */
export function drillSteps(preset: DrillPreset, diagram: DiagramFile, atMs: number): TimelineStep[] {
  const fault = drillFault(preset, diagram);
  const steps: TimelineStep[] = [{ atMs, action: { do: "fault", fault, drill: preset } }];
  if (preset === "dependency-outage" && fault.kind === "node")
    steps.push({
      // Never past the longest run: a late outage is restored at the limit instead.
      atMs: Math.max(atMs, Math.min(atMs + DEPENDENCY_OUTAGE_MS, SIM_LIMITS.timeMs)),
      action: { do: "fault", fault: { ...fault, down: false } },
    });
  return steps;
}

export function drillFault(preset: DrillPreset, diagram: DiagramFile): Fault {
  if (preset === "dependency-outage")
    return { kind: "node", node: dependencyTargets(diagram)[0]?.id ?? "", down: true };
  return defaultFault(drillKind(preset), diagram);
}

export function drillKind(preset: DrillPreset): Fault["kind"] {
  if (preset === "cold-cache") return "purge";
  if (preset === "dependency-outage") return "node";
  if (preset === "deployment") return "deploy";
  return preset === "zone-outage"
    ? "boundary"
    : preset === "region-connectivity"
      ? "link"
      : preset === "slow-dependency"
        ? "slow"
        : "fail";
}
