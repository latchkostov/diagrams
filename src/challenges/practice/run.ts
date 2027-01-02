import { emptyInputs, freePlayScale } from "../../live/playbackInputs";
import { DEFAULT_SEED } from "../../live/storm";
import { canProbeEdge, canProbeNode } from "../../model/outageEligibility";
import type { Fault } from "../../model/faults";
import type { DiagramFile, Simulation } from "../../model/types";
import { sourceTraffic } from "../../sim/capacityInputs";
import { stencilRole } from "../../stencils/roles";
import { FAULT_AT, OPENS_AT } from "../incident";
import type { Trouble } from "../types";

// Practise an outage on your own diagram (docs/research/practise-your-own.md): what is played.

/** A component down, a component five times as slow, or a cut connection. */
export type PracticeFault = Extract<Fault, { kind: "node" | "slow" | "link" }>;

/** How long it goes on. Then the same begins again, so everything there is to see was checked (./choose.ts). */
export const LASTS = 120_000;
/** When the numbers are looked at: a person may at any time, from the moment they come in to the end. */
export const LOOKS: readonly number[] = Array.from(
  { length: (LASTS - OPENS_AT) / 3_000 + 1 },
  (_, i) => OPENS_AT + i * 3_000,
).filter((at) => at < LASTS);

/** As Live plays the diagram by itself, with a fault in it. The title is never shown. */
export const practiceRun = (diagram: DiagramFile, fault?: PracticeFault): Simulation => ({
  id: "practice",
  title: "",
  seed: DEFAULT_SEED,
  scale: freePlayScale(diagram, emptyInputs()),
  durationMs: LASTS,
  traffic: sourceTraffic(diagram).map((p) => ({
    ...p,
    shape: p.shape.kind === "constant" ? { ...p.shape, durationMs: LASTS } : p.shape,
  })),
  timeline: fault ? [{ atMs: FAULT_AT, action: { do: "fault", fault } }] : [],
});

/** Every fault there could be, whether or not anybody would notice. */
export function allFaults({ nodes, edges }: DiagramFile): PracticeFault[] {
  const stencil = new Map(nodes.map((n) => [n.id, n.stencil]));
  return [
    ...nodes
      .filter((n) => canProbeNode(n.stencil))
      .flatMap(({ id }): PracticeFault[] => [
        { kind: "node", node: id, down: true },
        { kind: "slow", node: id, factor: 5 },
      ]),
    ...edges
      .filter((e) => canProbeEdge(e, stencil.get(e.to)))
      .map(({ id }): PracticeFault => ({ kind: "link", edge: id, cut: true })),
  ];
}

/**
 * The component at the far end of a cut connection, when the engine would count what never reached it as its failures
 * (../sealed.ts). A practice doesn't.
 */
export function sparedBy({ nodes, edges }: DiagramFile, fault?: PracticeFault): string | undefined {
  if (fault?.kind !== "link") return undefined;
  const to = edges.find((e) => e.id === fault.edge)?.to;
  const stencil = nodes.find((n) => n.id === to)?.stencil;
  return stencil !== undefined && stencilRole(stencil) === "processor" ? to : undefined;
}

/** What a person answers: where it is, and what's wrong there. Nothing gets through what is down, or cut. */
export const causeOf = (fault: PracticeFault): { at: string; trouble: Trouble } =>
  fault.kind === "link"
    ? { at: fault.edge, trouble: "cut" }
    : { at: fault.node, trouble: fault.kind === "slow" ? "slow" : "cut" };
export const sameCause = (a: PracticeFault, b: PracticeFault): boolean => {
  const [x, y] = [causeOf(a), causeOf(b)];
  return x.at === y.at && x.trouble === y.trouble;
};
