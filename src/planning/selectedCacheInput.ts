import type { DiagramFile } from "../model/types";
import { checkCache, type CacheTable } from "../model/caching";
import { simulationProjection, type SimulationContent } from "../sim/simulationContent";
import type { FlowNode, DiagramFlowEdge } from "../canvas/types";

type CanvasInputs = {
  meta: Pick<DiagramFile, "planning" | "simulations">;
  nodes: FlowNode[];
  edges: DiagramFlowEdge[];
};

/** A reader may expose its immutable analysis inputs without making a saved-file snapshot. */
export type PlanningReader = (() => DiagramFile) & { inputs?: () => SimulationContent | CanvasInputs };

/** Immutable canvas records keep their input tokens across edits. A name edit serializes only its one
 * changed record, never the graph; equal tokens preserve the request identity too. */
export class SelectedCacheInputs {
  private readonly tokens = new WeakMap<object, string>();
  private previous: string[] = [];
  private identity = {};

  private token(record: object, input: () => SimulationContent): string {
    let token = this.tokens.get(record);
    if (token === undefined) {
      token = selectedCacheInput(input());
      this.tokens.set(record, token);
    }
    return token;
  }

  key(source: SimulationContent | CanvasInputs): object {
    const next =
      "meta" in source
        ? [
            this.token(source.meta, () => ({ ...source.meta, nodes: [], edges: [] })),
            ...source.nodes.flatMap((n) =>
              n.type === "diagram"
                ? [
                    this.token(n, () => ({
                      nodes: [{ id: n.id, ...n.data }],
                      edges: [],
                    })),
                  ]
                : [],
            ),
            ...source.edges.map((e) =>
              this.token(e, () => ({
                nodes: [],
                edges: [{ id: e.id, from: e.source, to: e.target, ...e.data }],
              })),
            ),
          ]
        : [selectedCacheInput(source)];
    if (next.length !== this.previous.length || next.some((token, i) => token !== this.previous[i])) {
      this.previous = next;
      this.identity = {};
    }
    return this.identity;
  }
}

/** Keep the engine's input projection, including future properties. Only a cache rule's display name is
 * metadata: do not maintain an allowlist of demand-affecting policy/match/property fields here. */
export function selectedCacheInput(source: SimulationContent | CanvasInputs): string {
  const d =
    "meta" in source
      ? {
          ...source.meta,
          nodes: source.nodes.flatMap((n) => (n.type === "diagram" ? [{ id: n.id, ...n.data }] : [])),
          edges: source.edges.map((e) => ({ id: e.id, from: e.source, to: e.target, ...e.data })),
        }
      : source;
  return JSON.stringify(
    simulationProjection({ ...d, nodes: d.nodes.map((n) => ({ ...n, props: selectedCacheProps(n.props) })) }),
  );
}

/** Only the validated cache table at node.props.cache has display-only rule names. Imported
 * extension properties (including nested properties named cache) remain opaque JSON. */
export function selectedCacheProps(props: Record<string, unknown> | undefined) {
  if (!props?.cache) return props;
  try {
    checkCache(props.cache);
  } catch {
    return props;
  }
  const table = props.cache as CacheTable;
  return { ...props, cache: { ...table, rules: table.rules.map(({ label: _name, ...input }) => input) } };
}
