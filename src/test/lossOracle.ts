import type { DiagramFile } from "../model/types";
import type { EdgeSimProps, MessageTrace } from "../sim/types";

/** A journey longer than this is cut short, and says nothing about what was lost. */
export const wholeJourneys = (traces: readonly MessageTrace[]) => traces.every((t) => t.steps.length < 600);

/**
 * What each node lost, decided from the recorded journeys alone: a dropped request is not lost when a caller above
 * it that has a fallback for that request went on to finish its own work. Independent of the engine's covers. Counts
 * journeys' drops, so at a scale that splits dots only the names of the nodes that lost something are comparable.
 */
export function lossesFromTraces(diagram: DiagramFile, traces: readonly MessageTrace[]): Record<string, number> {
  const edges = new Map(diagram.edges.map((e) => [e.id, e]));
  const lost: Record<string, number> = {};
  if (!wholeJourneys(traces)) throw new Error("The oracle needs whole journeys");
  for (const { steps } of traces) {
    /** Finished at `node` by then: its caller, if any, has its answer, and what follows is nobody's wait. */
    const done = (id: number, node: string, before: number) =>
      steps.some((s, i) => i < before && s.kind === "done" && s.id === id && s.node === node);
    const spared = (id: number, at: string, before: number): boolean => {
      const made = steps.findIndex((s) => s.kind === "copy" && s.id === id);
      if (made < 0 || done(id, at, before)) return false;
      const { parent, node } = steps[made];
      if (done(parent!, node!, made)) return false;
      const sent = steps.find((s, i) => i > made && s.kind === "send" && s.id === id && s.node === node);
      // A cut connection drops the request before it is sent.
      const edge = sent
        ? edges.get(sent.edge!)
        : diagram.edges.find((e) => e.kind === "sync" && e.from === node && e.to === at);
      if (edge?.kind !== "sync" || edge.to !== at) return false;
      if ((edge.props?.caller as EdgeSimProps["caller"])?.fallback) {
        const end = steps.find(
          (s, i) => i > made && s.id === parent && s.node === node && (s.kind === "done" || s.kind === "fail"),
        );
        if (end?.kind === "done") return true;
      }
      return spared(parent!, node!, made);
    };
    steps.forEach((step, i) => {
      if (step.kind === "drop" && !spared(step.id, step.node!, i)) lost[step.node!] = (lost[step.node!] ?? 0) + 1;
    });
  }
  return lost;
}
