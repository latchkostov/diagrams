import type { EditOptions, EditorApi } from "./types";
import type { EdgeSimProps } from "../sim/types";
import type { LiveUi } from "../live/context";
import { planningHost } from "../live/planningHost";
import { callPolicy } from "../sim/callPolicy";
import type { DiagramFile } from "../model/types";

/** All connection controls edit the policy playback sees, with one document-history operation. */
export function effectiveCallerPolicy(
  editor: Pick<EditorApi, "getEdge" | "getNode" | "getDiagram" | "updateMeta" | "setEdgeProps"> &
    Partial<Pick<EditorApi, "getDocumentVersion">>,
  edgeId: string,
  live: {
    controller: Pick<LiveUi["controller"], "getState" | "editBase">;
    slowmo: Pick<LiveUi["slowmo"], "active">;
  } | null = planningHost.get(),
  rendered?: DiagramFile,
) {
  // Controlled canvas props can commit before React Flow's imperative store.
  const edge = rendered ? rendered.edges.find((e) => e.id === edgeId) : editor.getEdge(edgeId);
  if (!edge) return undefined;
  const state = live?.controller.getState();
  const active = state?.running;
  const override = active?.setup?.edges?.[edgeId];
  const caller = { ...(edge.props?.caller as EdgeSimProps["caller"]), ...override?.caller };
  const saved = (rendered ?? editor.getDiagram()).simulations?.find((s) => s.id === state?.simulation?.id);
  const draft = !!state?.simulation && (!saved || JSON.stringify(state.simulation) !== JSON.stringify(saved));
  // An unsaved draft owns its overrides; a base-only edit cannot change that run.
  const editable = !live?.slowmo.active && !draft;
  // Reads describe this render. A second choice before the next render must compare with the
  // last accepted write, even while React Flow still exposes the old edge.
  let current = saved ? (override?.caller ?? {}) : caller;
  return {
    caller,
    diagramCaller: edge.props?.caller as EdgeSimProps["caller"],
    override: override?.caller,
    simulation: saved?.title,
    policy: callPolicy(
      (rendered ? rendered.nodes.find((n) => n.id === edge.from) : editor.getNode(edge.from))?.stencil ?? "",
      caller,
    ),
    editable,
    // A caller may opt into merging split writes; ordinary edits keep their own Undo steps.
    set(patch: EdgeSimProps["caller"], options?: EditOptions) {
      if (!editable) return;
      const before = editor.getDocumentVersion?.();
      const rejected = () => before && editor.getDocumentVersion?.() === before;
      if (saved) {
        const normalized = Object.fromEntries(
          Object.entries({
            ...current,
            ...patch,
            ...(Object.hasOwn(patch ?? {}, "deadlineMs") && patch?.deadlineMs === undefined
              ? { deadlineMs: null }
              : {}),
            ...(Object.hasOwn(patch ?? {}, "breaker") && patch?.breaker === undefined ? { breaker: null } : {}),
            ...(Object.hasOwn(patch ?? {}, "onMiss") && patch?.onMiss === undefined ? { onMiss: null } : {}),
          }).filter(([, v]) => v !== undefined),
        );
        // Reselecting an existing value must not write or disturb the pending Undo step.
        if (JSON.stringify(normalized) === JSON.stringify(current)) return;
        const next = {
          ...saved,
          setup: {
            ...saved.setup,
            edges: {
              ...saved.setup?.edges,
              [edgeId]: { ...saved.setup?.edges?.[edgeId], caller: normalized },
            },
          },
        };
        editor.updateMeta(
          { simulations: editor.getDiagram().simulations!.map((s) => (s.id === saved.id ? next : s)) },
          options,
        );
        if (rejected()) return false;
        current = normalized;
        live?.controller.editBase(next);
      } else {
        const next = { ...current, ...patch };
        if (JSON.stringify(next) === JSON.stringify(current)) return;
        editor.setEdgeProps(edgeId, { caller: next }, options);
        if (rejected()) return false;
        current = next;
      }
    },
  };
}
