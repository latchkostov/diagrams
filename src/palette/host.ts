import { useEffect } from "react";
import type { EditorApi } from "../editor/types";
import type { MenuState } from "../canvas/menus/useCanvasMenus";
import type { LiveState } from "../live/controller";
import type { Simulation } from "../model/types";
import { createRunQueue, type RunRequest } from "../live/runQueue";

/**
 * What the command palette can act on. The palette is mounted by the app, outside the canvas, so
 * the editable canvas and the live view publish themselves here with one hook call each:
 *
 *   useCanvasHost(editor, { live, enabled: !readOnly });   // CanvasView (./canvasHost, needs React Flow)
 *   useLiveHost(toggle, goLive, enabled);                  // LiveView (the Live toggle)
 *   useLiveSessionHost(selectSimulation, enabled, hint, getState, subscribe); // LiveView's running session
 *
 * Each hook unpublishes on unmount, so the palette only offers what is on screen.
 */

export interface CanvasHost {
  canUndo?: boolean;
  canRedo?: boolean;
  editor: EditorApi;
  /** The mounted editor, preserved when its first edit saves an example as an owned copy. */
  instanceId?: string;
  /** Privacy provenance, for the one decision in src/lib/localOnly.ts (never read these directly). */
  localOnly?: boolean;
  private?: boolean;
  onDevice?: boolean;
  /** "Allow the on-device model" for this private diagram. */
  allowOnDevice?(on: boolean): void;
  documentId?: string;
  /** The canvas is in live view. */
  live: boolean;
  /** The canvas is being presented: nothing is edited or added, in live view or not. */
  presenting?: boolean;
  /** Selects a node and centres the viewport on it. */
  focusNode(id: string): void;
  /** Centres the viewport on a node, leaving the selection and focus as they are (a tutorial's Show me). */
  revealNode?(id: string): void;
  focusPlaced?(id: string): void;
  /**
   * Adds a stencil as one undoable edit: at the viewport centre, or, when exactly one node is
   * selected, next to it (downstream) and connected from it. Returns the new node id.
   */
  addStencil(stencilId: string): string | null;
  /** Opens a searchable insertion menu at the canvas centre. */
  openPicker?(menu: Pick<MenuState, "label" | "testId" | "searchable" | "items">): void;
}

export interface LiveHost {
  preload?(): void;
  toggle(): void;
  /** Turns live view on; already on (its session still loading, say), nothing changes. */
  goLive(): void;
}

export interface SessionHost {
  /** Published slow-motion machine state; observers never infer it from DOM or extra flags. */
  slowmo?: Pick<import("../live/slowmo/session").SlowMotion, "getState" | "subscribe" | "end" | "seek">;
  /** Replays a saved simulation, or `draft`, in the running session. */
  run(simulationId: string, draft?: Simulation): void;
  disabledHint?: string;
  /** The palette opens, which may need more of the live view; returns what to call when it closes. */
  prepare?(): () => void;
  /** What's running now (the AI panel's Explain, in live view). */
  state?(): LiveState;
  /** Told when `state()` changes (about 8 times a second while playing): a tutorial step waiting on traffic. */
  subscribe?(listener: () => void): () => void;
}

interface HostState {
  canvas: CanvasHost | null;
  live: LiveHost | null;
  session: SessionHost | null;
  /** A simulation to start as soon as the live session is up. */
  pendingRun: RunRequest | null;
}

let state: HostState = { canvas: null, live: null, session: null, pendingRun: null };
const listeners = new Set<() => void>();
const runQueue = createRunQueue();

function set(patch: Partial<Omit<HostState, "pendingRun">>) {
  state = { ...state, ...patch, pendingRun: runQueue.pending };
  drainRun();
  for (const l of listeners) l();
}

function drainRun() {
  const request = state.pendingRun;
  if (!request || state.canvas?.documentId !== request.documentId || !state.live) return;
  if (!state.session) return;
  const session = state.session;
  runQueue.consume(state.canvas?.documentId);
  state = { ...state, pendingRun: null };
  if (!session.disabledHint) session.run(request.simulationId, request.draft);
}

/** Publishes `value` under `key` and returns the matching unpublish (a no-op if replaced since). */
export function publish<K extends "canvas" | "live" | "session">(key: K, value: NonNullable<HostState[K]>) {
  set({ [key]: value } as Partial<HostState>);
  return () => {
    if (state[key] === value) set({ [key]: null } as Partial<HostState>);
  };
}

export const paletteHost = {
  get: (): HostState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Replays a saved simulation (or `draft`, left out of the document), going live first when needed. False when live view isn't available. */
  runSimulation(id: string, documentId = state.canvas?.documentId, draft?: Simulation): boolean {
    if (state.canvas?.documentId === documentId && state.session?.disabledHint) return false;
    if (!state.live && documentId === undefined) return false;
    runQueue.request({ documentId, simulationId: id, draft });
    set({});
    paletteHost.activateRun();
    return true;
  },
  /** The matching canvas/live owner activates a queued gallery launch after mounting. */
  activateRun() {
    if (state.live) runQueue.activate(state.canvas?.documentId, state.live.goLive);
  },
  cancelRun() {
    runQueue.cancel();
    if (state.pendingRun) set({});
  },
  /** Test seam and HMR safety: forget everything. */
  reset() {
    runQueue.cancel();
    set({ canvas: null, live: null, session: null });
  },
};

/** Called by the live view's toggle owner. */
export function useLiveHost(toggle: () => void, goLive: () => void, enabled: boolean, preload?: () => void) {
  useEffect(() => {
    if (!enabled) return;
    const off = publish("live", { toggle, goLive, preload });
    paletteHost.activateRun();
    return off;
  }, [toggle, goLive, enabled, preload]);
}

/** Called by the running live session; also starts a simulation the palette asked for before going live. */
export function useLiveSessionHost(
  run: SessionHost["run"],
  enabled: boolean,
  disabledHint?: string,
  getState?: () => LiveState,
  subscribe?: (listener: () => void) => () => void,
  slowmo?: SessionHost["slowmo"],
  prepare?: SessionHost["prepare"],
) {
  useEffect(() => {
    if (!enabled) return;
    const off = publish("session", {
      run,
      disabledHint,
      slowmo,
      prepare,
      ...(getState ? { state: getState, subscribe } : {}),
    });
    return off;
  }, [run, enabled, disabledHint, getState, subscribe, slowmo, prepare]);
}
