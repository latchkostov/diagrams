import type { NodeTypes } from "@xyflow/react";
import { AnnotationNode } from "./AnnotationNode";
import { DiagramNode } from "./DiagramNode";
import { GroupNode } from "./GroupNode";
import { SummaryCardRenderer } from "../summary/useSummary";

/** Every node renderer a diagram needs: components, boundaries, annotations, and the card of a collapsed boundary. */
export const canvasNodeTypes: NodeTypes = {
  diagram: DiagramNode,
  boundary: GroupNode,
  annotation: AnnotationNode,
  card: SummaryCardRenderer,
};
