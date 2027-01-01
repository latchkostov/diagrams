// What the Inputs panel, its fixes and Save do with the inputs. A run doesn't need it: playback's part is ./playbackInputs.ts.
import type { DiagramFile, Simulation } from "../model/types";
import type { CapacityFix } from "./capacityModel";
import { replicaRange } from "../model/resourceRuntime";
import { withSizing } from "../sim/capacityInputs";
import { autoScale } from "../sim/scale";
import { type LiveInputs, effectiveSimulation, roleOf, baseProps, freePlayProps } from "./playbackInputs";

export function hasInputs(i: LiveInputs): boolean {
  return (
    i.traffic !== undefined ||
    i.capacity !== undefined ||
    i.scale !== undefined ||
    Object.values(i.props).some((p) => Object.keys(p).length > 0) ||
    Object.keys(i.rates).length > 0
  );
}

/** Applies a fix to saved setup props (simulation) — returns a new simulation. */
export function withFix(sim: Simulation, fix: CapacityFix): Simulation {
  return withSizing(sim, fix.changes);
}

/** Drops the overrides a fix replaces, so the fix shows through. */
export function inputsWithoutFix(inputs: LiveInputs, fix: CapacityFix): LiveInputs {
  let props = inputs.props;
  for (const c of fix.changes) props = withoutProp(props, c.nodeId, c.key);
  return { ...inputs, props };
}

/** Removes one override (and the node's entry once it's empty). */
export function withoutProp(
  props: Record<string, Record<string, unknown>>,
  id: string,
  key: string,
): Record<string, Record<string, unknown>> {
  if (!props[id] || !(key in props[id])) return props;
  const own = Object.fromEntries(Object.entries(props[id]).filter(([k]) => k !== key));
  const rest = Object.fromEntries(Object.entries(props).filter(([k]) => k !== id));
  return Object.keys(own).length ? { ...rest, [id]: own } : rest;
}

/** Free play's "Save to diagram": overrides plus Traffic × and Capacity × folded into rates and replicas. */
export function freePlaySaveProps(d: DiagramFile, inputs: LiveInputs): Record<string, Record<string, unknown>> {
  const out = freePlayProps(d, inputs);
  const capacity = inputs.capacity ?? 1;
  if (capacity !== 1)
    for (const n of d.nodes) {
      // Capacity × scales what has capacity in units: a service's replicas and a network device's units.
      const props = baseProps(d, n, null, inputs.props[n.id]);
      if (
        (props.admission && props.admission.fixedSlotsPerReplica === undefined) ||
        (roleOf(n) !== "processor" && !props.device)
      )
        continue;
      if (props.autoscaling?.mode === "on") {
        const autoscaling = structuredClone(props.autoscaling),
          range = replicaRange(autoscaling.controller, capacity);
        Object.assign(autoscaling.controller, {
          minReplicas: range.min,
          maxReplicas: range.max,
          initialReplicas: range.initial,
        });
        out[n.id] = { ...out[n.id], autoscaling };
      } else {
        const replicas = Math.max(1, Math.round(props.replicas * capacity));
        out[n.id] = { ...out[n.id], replicas };
      }
    }
  return out;
}

/** Construct the complete prospective document; callers validate it before touching editor state. */
export function capacitySaveCandidate(diagram: DiagramFile, base: Simulation | null, inputs: LiveInputs) {
  if (base) {
    const effective = effectiveSimulation(base, inputs);
    const saved = { ...effective, scale: effective.scale ?? autoScale(effective, diagram) };
    const simulations = [...(diagram.simulations ?? [])];
    const index = simulations.findIndex((s) => s.id === saved.id);
    if (index < 0) simulations.push(saved);
    else simulations[index] = saved;
    return { diagram: { ...diagram, simulations }, saved, patches: {} };
  }
  const patches = freePlaySaveProps(diagram, inputs);
  return {
    diagram: {
      ...diagram,
      nodes: diagram.nodes.map((n) => (patches[n.id] ? { ...n, props: { ...n.props, ...patches[n.id] } } : n)),
    },
    saved: null,
    patches,
  };
}
