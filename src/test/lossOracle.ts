import type { DiagramFile } from "../model/types";
import type { EdgeSimProps, MessageTrace } from "../sim/types";

/**
 * What each node lost, decided from the recorded journeys alone: a dropped request is not lost when a caller above
 * it that has a fallback for that request went on to finish its own work. Independent of the engine's covers.
 */
export function lossesFromTraces(diagram: DiagramFile, traces: readonly MessageTrace[]): Record<string, number> {
  const edges = new Map(diagram.edges.map((e) => [e.id, e]));
  const lost: Record<string, number> = {};
  for (const { steps } of traces) {
    if (steps.length >= 600) throw new Error("The oracle needs whole journeys");
    const spared = (id: number, at: string): boolean => {
      const made = steps.findIndex((s) => s.kind === "copy" && s.id === id);
      if (made < 0) return false;
      const { parent, node } = steps[made];
      const sent = steps.find((s, i) => i > made && s.kind === "send" && s.id === id && s.node === node);
      const edge = edges.get(sent?.edge ?? "");
      // Handed on without waiting since: nobody above waits for it.
      if (edge?.kind !== "sync" || edge.to !== at) return false;
      if ((edge.props?.caller as EdgeSimProps["caller"])?.fallback) {
        const end = steps.find(
          (s, i) => i > made && s.id === parent && s.node === node && (s.kind === "done" || s.kind === "fail"),
        );
        if (end?.kind === "done") return true;
      }
      return spared(parent!, node!);
    };
    for (const step of steps)
      if (step.kind === "drop" && !spared(step.id, step.node!)) lost[step.node!] = (lost[step.node!] ?? 0) + 1;
  }
  return lost;
}
