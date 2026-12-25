import { useSyncExternalStore } from "react";
import { planningHost } from "../../live/planningHost";
import { runOwner } from "../../editor/runOwner";
import type { EditorApi } from "../../editor/types";

const noSubscribe = () => () => {};
const noState = () => null;
/** Queue edits use the running setup; priority belongs to the base connection, not simulation overrides. */
export function useSimulationSetting(editor: EditorApi, kind: "node" | "edge", id: string, key: "queue" | "priority") {
  const live = useSyncExternalStore(planningHost.subscribe, planningHost.get);
  useSyncExternalStore(live?.controller.subscribe ?? noSubscribe, live?.controller.getState ?? noState);
  const diagram = editor.getDiagram();
  const base = (kind === "node" ? editor.getNode(id) : editor.getEdge(id))?.props?.[key];
  const { saved, running, editable } = runOwner(live, diagram.simulations);
  const override = kind === "node" ? running?.setup?.props?.[id] : undefined;
  return {
    value: override && key in override ? override[key as keyof typeof override] : base,
    base,
    overridden: !!override && key in override,
    editable,
    set(value: unknown) {
      if (!editable) return;
      if (saved && kind === "node") {
        const next = {
          ...saved,
          setup: {
            ...saved.setup,
            props: { ...saved.setup?.props, [id]: { ...saved.setup?.props?.[id], [key]: value } },
          },
        };
        editor.updateMeta({ simulations: diagram.simulations!.map((s) => (s.id === saved.id ? next : s)) });
        live?.controller.editBase(next);
      } else if (kind === "node") editor.setNodeProps(id, { [key]: value });
      else editor.setEdgeProps(id, { [key]: value });
    },
  };
}
