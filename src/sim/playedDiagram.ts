import type { DiagramFile } from "../model/types";
import type { VerificationContext } from "./replayControls";

/**
 * The diagram of a run that is played again: what it started with, and what joined it on the way (src/sim/additions.ts).
 * Whoever looks up a component or connection of such a run reads it here. Its engine starts with `origin.diagram`
 * alone, and takes what joined at its moment (createHeadlessRun, replayLive).
 */
export function playedDiagram({ origin: { diagram }, controls }: Pick<VerificationContext, "origin" | "controls">) {
  return controls.reduce<DiagramFile>(
    (d, { op }) =>
      op.kind === "extend" ? { ...d, nodes: [...d.nodes, ...op.nodes], edges: [...d.edges, ...op.edges] } : d,
    diagram,
  );
}

/**
 * Whether the run was without this component or connection when it started. A change is tried in the simulation the run
 * starts with, which doesn't reach what joins later: nobody can say that it helped there, or that it didn't.
 */
export const joinedLater = ({ origin: { diagram }, controls }: VerificationContext, id: string): boolean =>
  controls.some(({ op }) => op.kind === "extend") && ![...diagram.nodes, ...diagram.edges].some((x) => x.id === id);
