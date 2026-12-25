import { useSyncExternalStore } from "react";

// What's open of the diagram's review comments, as one tiny store: the canvas right-click, M, Ctrl+K, the rail and the
// markers all open them, and the canvas shows them (./CommentsHost.tsx). What draws them is a chunk of its own.

/** Where a conversation is or would start: on a thing (its element id), an existing thread, or a place on the canvas. */
export type CommentSpot = { target: string } | { thread: string } | { x: number; y: number };

interface State {
  /** Comments can be written here: editing, not live view, presenting or a read-only view. */
  on: boolean;
  /** Threads with something to read, and those still open. */
  total: number;
  unresolved: number;
  open?: CommentSpot;
  /** The list of comments: all of them, or only these threads. */
  list: boolean | readonly string[];
}

const closed = { open: undefined, list: false };
let state: State = { on: false, total: 0, unresolved: 0, ...closed };
let here: () => { x: number; y: number } = () => ({ x: 0, y: 0 });
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const commentsPanel = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  /** Opens a conversation; without a spot, a new one at the pointer (else the middle of the view). */
  show(open: CommentSpot = here()) {
    if (state.on) set({ open });
  },
  /** What M and Ctrl+K comment on: the one selected thing, else a place. */
  showFor(s: { nodeIds: readonly string[]; groupIds: readonly string[]; edgeIds: readonly string[] }) {
    const ids = [...s.nodeIds, ...s.groupIds, ...s.edgeIds];
    commentsPanel.show(ids.length === 1 ? { target: ids[0] } : undefined);
  },
  /** The list of all threads, or of `only` these. */
  showList(only?: readonly string[]) {
    if (state.on) set({ list: only ?? true });
  },
  closeThread: () => set({ open: undefined }),
  closeList: () => set({ list: false }),
  /** The canvas says what there is. Where comments don't apply, what's open closes. */
  sync(on: boolean, total = 0, unresolved = 0) {
    if (state.on !== on || state.total !== total || state.unresolved !== unresolved)
      set({ on, total, unresolved, ...(on ? {} : closed) });
  },
  setHere: (at: typeof here) => void (here = at),
};
export const useCommentsPanel = () =>
  useSyncExternalStore(commentsPanel.subscribe, commentsPanel.get, commentsPanel.get);
