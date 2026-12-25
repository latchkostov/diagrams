import { fromFlow, toFlow } from "../canvas/convert";
import type { EditorRoom, RoomPeer, RoomPresence, RoomStepMeta, RoomCommitResult, RoomRefusal } from "../editor/room";
import { COLLAB_LIMITS } from "./limits";
import { PRESENCE_COLOURS } from "./presence";
import { selectionAfterRedo, selectionAfterUndo, selectionOf, snapshotDiagram } from "../editor/historySelection";
import type { CanvasSnapshot } from "../editor/useHistory";
import type { CanvasPrivacyState } from "../lib/localOnly";
import { EditorBinding } from "./binding";
import type { CollabSession } from "./session";

const STEP = Symbol("editor-step");
/** A local step's identity, for an Undo notification: kept by the step Undo or Redo makes of it. */
const ENTRY = Symbol("editor-entry");
interface LocalStep extends RoomStepMeta {
  capture?: string;
}

/** Real editor adapter; the Lab owns the session lifetime, independently of a mounted canvas. */
export class CollaborativeEditorRoom implements EditorRoom {
  private binding?: EditorBinding;
  private committed?: CanvasSnapshot;
  private port?: Parameters<EditorRoom["connect"]>[0];
  private stepping = false;
  private stepped?: CanvasSnapshot;
  refusal?: RoomRefusal;
  refusalOccurrence = 0;
  private detached = false;
  private listeners = new Set<() => void>();

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private report(reason: RoomRefusal | undefined, occurrence = false) {
    this.port?.refused?.(reason);
    if (reason === this.refusal && !occurrence) return;
    this.refusalOccurrence++;
    this.refusal = reason;
    for (const fn of this.listeners) fn();
  }

  constructor(
    readonly session: CollabSession,
    private readonly privacy: () => CanvasPrivacyState,
    readonly observe?: EditorRoom["observe"],
  ) {}

  get alias() {
    return this.session.me.alias;
  }
  get canEdit() {
    return this.session.canEdit;
  }

  /** Presence for the canvas: peers' selections and pointers, and this person's (session.ts bounds and paces them). */
  readonly presence: RoomPresence = {
    subscribe: (fn) => this.session.onChange(fn),
    revision: () => this.session.presenceRevision,
    peers: (): RoomPeer[] => {
      const now = this.session.now();
      return this.session.peers().map((p) => ({
        sender: p.sender,
        alias: p.alias,
        colour: PRESENCE_COLOURS[p.colour],
        selection: p.selection ?? [],
        cursor: p.cursor,
        cursorHideIn: p.cursor && p.status !== "away" ? COLLAB_LIMITS.cursorIdleMs - (now - (p.cursorAt ?? now)) : 0,
      }));
    },
    setSelection: (ids) => this.session.setSelection(ids),
    setCursor: (at) => this.session.setCursor(at),
  };

  connect(port: Parameters<EditorRoom["connect"]>[0]): () => void {
    this.port = port;
    if (this.detached) {
      port.detached?.();
      return () => {
        if (this.port === port) this.port = undefined;
      };
    }
    const binding = new EditorBinding(
      this.session,
      {
        getDiagram: () => {
          const s = this.committed ?? port.getSnapshot();
          return snapshotDiagram(s);
        },
        applyDiagram: (next) => {
          const snapshot = toFlow(next);
          if (this.stepping) this.stepped = snapshot;
          else port.receive(snapshot);
        },
        normalize: (next) => {
          const s = toFlow(next);
          return fromFlow(s.meta, s.nodes, s.edges);
        },
        flushPending: () => port.flushPending(),
      },
      () => port.getPrivacy?.(this.committed ?? port.getSnapshot()) ?? this.privacy(),
    );
    this.binding = binding;
    return () => {
      // Detach only: React StrictMode may mount the editor again on this same session.
      binding.detach();
      if (this.binding === binding) {
        this.binding = undefined;
        this.port = undefined;
      }
    };
  }

  commit(next: CanvasSnapshot, merge?: string, meta?: RoomStepMeta): RoomCommitResult {
    const previous = this.session.doc.undoManager.undoStack.at(-1);
    this.committed = next;
    try {
      const applied = this.binding?.localChanged({ merge });
      const reason = this.binding?.refused;
      if (reason) {
        this.report(reason, reason !== "private");
        if (reason === "private") this.detachHistory();
        return { status: "refused", reason };
      }
      if (applied) this.report(undefined);
      const top = this.session.doc.undoManager.undoStack.at(-1);
      const old = top?.meta.get(STEP) as LocalStep | undefined;
      if (top && meta && (top !== previous || (merge !== undefined && old?.capture === merge)))
        top.meta.set(STEP, {
          ...meta,
          start: old && old.capture === merge ? old.start : meta.start,
          capture: merge,
        } satisfies LocalStep);
      return { status: applied ? "applied" : "unchanged" };
    } finally {
      this.committed = undefined;
    }
  }

  undo() {
    this.step("undo");
  }
  redo() {
    this.step("redo");
  }
  private step(direction: "undo" | "redo") {
    const port = this.port;
    if (!port || !this.binding) return;
    const manager = this.session.doc.undoManager;
    const item = (direction === "undo" ? manager.undoStack : manager.redoStack).at(-1);
    const meta = item?.meta.get(STEP) as LocalStep | undefined;
    const before = port.getSnapshot();
    this.stepping = true;
    this.stepped = undefined;
    let changed: boolean;
    try {
      changed = this.binding[direction]();
    } finally {
      this.stepping = false;
    }
    if (!changed) return;
    const inverse = (direction === "undo" ? manager.redoStack : manager.undoStack).at(-1);
    if (inverse && meta) inverse.meta.set(STEP, meta);
    if (inverse && item?.meta.has(ENTRY)) inverse.meta.set(ENTRY, item.meta.get(ENTRY));
    const projected = this.session.doc.project();
    const next = this.stepped ?? (projected.diagram ? toFlow(projected.diagram) : undefined);
    if (!next) return;
    const current = selectionOf(before);
    const selection =
      direction === "undo"
        ? selectionAfterUndo(before, next, current, meta?.start)
        : selectionAfterRedo(before, next, current, meta?.start);
    port.receive(next, { direction, selection });
  }
  top(): string | undefined {
    return (this.session.doc.undoManager.undoStack.at(-1)?.meta.get(STEP) as LocalStep | undefined)?.mergeKey;
  }
  /**
   * The local undo-stack item Undo would reverse. Peers' edits never enter this stack, and a merged local edit
   * extends the same item, so neither changes what an Undo notification is bound to.
   */
  undoEntryId(): object | undefined {
    const item = this.session.doc.undoManager.undoStack.at(-1);
    if (!item) return undefined;
    if (!item.meta.has(ENTRY)) item.meta.set(ENTRY, {});
    return item.meta.get(ENTRY) as object;
  }
  flushRemote() {
    if (!this.checkPrivacy()) return;
    this.binding?.flushRemote();
  }
  private detachHistory() {
    if (this.detached) return;
    this.detached = true;
    this.port?.detached?.();
  }
  checkPrivacy() {
    if (!this.binding) return true;
    const allowed = this.binding.checkPrivacy();
    if (!allowed && this.binding.refused) {
      this.report(this.binding.refused);
      if (this.binding.refused === "private") this.detachHistory();
    }
    return allowed;
  }
  get canUndo() {
    return this.session.doc.undoManager.canUndo();
  }
  get canRedo() {
    return this.session.doc.undoManager.canRedo();
  }
  newId(base: string) {
    return this.session.newId(base);
  }
}
