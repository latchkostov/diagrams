import { useLocale } from "../../i18n";
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { SlowMotionOptions } from "./controller";
import { createSlowMotionDoor } from "./door";
import type { SlowState } from "./session";

export type SlowMotionView = Omit<ReturnType<typeof createSlowMotionDoor>, "update" | "connect"> & {
  state: SlowState;
  /** The nodes and edges the replay visits (they stay lit; the rest dims). */
  path: { nodes: ReadonlySet<string>; edges: ReadonlySet<string> } | null;
};

/** React renders snapshots and attaches the controller; lifecycle decisions run synchronously in the machine. */
export function useSlowMotion(opts: SlowMotionOptions): SlowMotionView {
  const [view] = useState(() => createSlowMotionDoor(opts));
  useLayoutEffect(() => view.connect(), [view]);
  useLayoutEffect(() => {
    view.update(opts);
  });
  const locale = useLocale();
  useEffect(() => view.session.reword(), [view, locale]);
  const state = useSyncExternalStore(view.session.subscribe, view.session.getState, view.session.getState);
  const script = state.script;
  const path = useMemo(
    () => (script ? { nodes: new Set(script.nodes), edges: new Set(script.edges) } : null),
    [script],
  );
  return { ...view, state, path };
}
