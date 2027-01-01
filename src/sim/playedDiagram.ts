import type { DiagramFile } from "../model/types";
import type { VerificationContext } from "./replayControls";

/**
 * The diagram of a run that is played again: what it started with, and what joined it on the way (src/sim/additions.ts).
 * Whoever looks up a component or connection of such a run reads it here. Its engine starts with `origin.diagram`
 * alone, and takes what joined at its moment (createHeadlessRun, replayLive).
 */
export function playedDiagram({
  origin: { diagram },
  controls,
}: Pick<VerificationContext, "controls"> & { origin: { diagram: DiagramFile } }) {
  return controls.reduce<DiagramFile>(
    (d, { op }) =>
      op.kind === "extend" ? { ...d, nodes: [...d.nodes, ...op.nodes], edges: [...d.edges, ...op.edges] } : d,
    diagram,
  );
}

/** `diagram` as such a run starts: without what joins it on the way. */
export function withoutJoined(diagram: DiagramFile, controls: VerificationContext["controls"]): DiagramFile {
  const joins = controls.flatMap(({ op }) => (op.kind === "extend" ? [op] : []));
  if (!joins.length) return diagram;
  const nodes = new Set(joins.flatMap((op) => op.nodes.map((n) => n.id)));
  const edges = new Set(joins.flatMap((op) => op.edges.map((e) => e.id)));
  return {
    ...diagram,
    nodes: diagram.nodes.filter((n) => !nodes.has(n.id)),
    edges: diagram.edges.filter((e) => !edges.has(e.id)),
  };
}

/**
 * Whether the run was without this component or connection when it started. A change is tried in the simulation the run
 * starts with, which doesn't reach what joins later: nobody can say that it helped there, or that it didn't.
 */
export const joinedLater = ({ origin: { diagram }, controls }: VerificationContext, id: string): boolean =>
  controls.some(({ op }) => op.kind === "extend") && ![...diagram.nodes, ...diagram.edges].some((x) => x.id === id);
