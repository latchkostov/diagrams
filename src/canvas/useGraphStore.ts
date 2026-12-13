import { useCallback, useSyncExternalStore } from "react";
import { useStoreApi, type ReactFlowState } from "@xyflow/react";

type Listener = () => void;
type Store = ReturnType<typeof useStoreApi>;

function translationOnly(next: ReactFlowState, prev: ReactFlowState) {
  const [x, y, zoom] = next.transform;
  const [px, py, pz] = prev.transform;
  // React Flow can publish in-place node measurements with set({}). Require actual movement.
  if (zoom !== pz || (x === px && y === py)) return false;
  const keys = Reflect.ownKeys(next) as (keyof ReactFlowState)[];
  if (keys.length !== Reflect.ownKeys(prev).length) return false;
  for (const key of keys) {
    if (key !== "transform" && (!Object.hasOwn(prev, key) || !Object.is(next[key], prev[key]))) return false;
  }
  return true;
}

// useStoreApi wrappers differ across components, but getState belongs to the canvas.
const subscriptions = new WeakMap<Store["getState"], { listeners: Set<Listener>; stop: Listener }>();

function subscribeGraphStore(store: Store, listener: Listener) {
  let shared = subscriptions.get(store.getState);
  if (!shared) {
    const listeners = new Set<Listener>();
    const stop = store.subscribe((next, prev) => {
      if (translationOnly(next, prev)) return;
      for (const notify of listeners) notify();
    });
    shared = { listeners, stop };
    subscriptions.set(store.getState, shared);
  }
  shared.listeners.add(listener);
  return () => {
    shared.listeners.delete(listener);
    if (!shared.listeners.size) {
      shared.stop();
      subscriptions.delete(store.getState);
    }
  };
}

/** For selectors independent of viewport x/y. Return a primitive or a stable reference. */
export function useGraphStore<T>(select: (state: ReactFlowState) => T): T {
  const store = useStoreApi();
  const subscribe = useCallback((listener: Listener) => subscribeGraphStore(store, listener), [store]);
  const snapshot = () => select(store.getState());
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
