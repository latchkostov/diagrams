import { useSyncExternalStore } from "react";

// What's open of the diagram's review comments, as one tiny store: the canvas right-click, M, Ctrl+K, the rail and the
// markers all open them, and the canvas shows them (./CommentsHost.tsx). What draws them is a chunk of its own.

/**
 * Where a conversation is or would start: on a thing (its element id), an existing thread, a place on the canvas, or
 * the diagram as a whole.
 */
export type CommentSpot = { target: string } | { thread: string } | { x: number; y: number } | { whole: true };

/** Something typed and not sent, and where, with the name that thing had. */
export interface Draft {
  text: string;
  spot?: CommentSpot;
  name?: string;
}
/** By document and what it's for (../../comments/local.ts), as long as the page is open. */
export const drafts = new Map<string, Draft>();

interface State {
  /** Comments show here: editing, not live view, presenting or a read-only view. */
  on: boolean;
  /** And can be written: not by a room's view-only guest. */
  write: boolean;
  /** Threads with something to read, and those still open. */
  total: number;
  unresolved: number;
  /** Something typed here waits to be sent. */
  waiting: boolean;
  open?: CommentSpot;
  /** The list of comments: all of them, or only these threads and drafts. */
  list: boolean | readonly string[];
  /** Something of these was asked for, or waits: from then on the canvas has what draws them, while they show here. */
  used: boolean;
}

const closed = { open: undefined, list: false };
let state: State = { on: false, write: false, total: 0, unresolved: 0, waiting: false, used: false, ...closed };
let documentId = "";
let here: () => { x: number; y: number } = () => ({ x: 0, y: 0 });
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  if (Object.entries(patch).every(([k, v]) => state[k as keyof State] === v)) return;
  state = { ...state, ...patch };
  state.used = state.on && (state.used || state.waiting || !!state.open || !!state.list);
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
  sync(on: boolean, id = "", write = false, total = 0, unresolved = 0) {
    documentId = id;
    set({ on, write, total, unresolved, ...(on ? {} : closed) });
    commentsPanel.drafted();
  },
  /** A draft came or went. */
  drafted: () => set({ waiting: [...drafts].some(([key, draft]) => draft.spot && key.startsWith(`${documentId}\n`)) }),
  /** An example became the person's own copy: what they were writing is about that. */
  moveDrafts(from: string, to: string) {
    for (const [key, draft] of drafts)
      if (key.startsWith(`${from}\n`)) {
        drafts.delete(key);
        drafts.set(to + key.slice(from.length), draft);
      }
    commentsPanel.drafted();
  },
  setHere: (at: typeof here) => void (here = at),
};
export const useCommentsPanel = () =>
  useSyncExternalStore(commentsPanel.subscribe, commentsPanel.get, commentsPanel.get);
/** Whether any were asked for. It hardly ever changes, so the whole canvas can follow it. */
export const useCommentsUsed = () => useSyncExternalStore(commentsPanel.subscribe, () => state.used);
