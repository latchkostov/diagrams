import { t } from "../i18n";
import { notify } from "../interop/ui/toast";
import { safeStorage } from "../lib/storage";
import type { DiagramFile } from "../model/types";

// All of the version history (docs/research/version-history.md) that is always loaded: a save says which diagram it is
// about to overwrite. Until ./recorder.ts is here, what was stored waits in memory.

/** What is stored for a diagram now: its edits (0), its document as opened (1), its entry in Your diagrams (2). */
export type Stored = (part: 0 | 1 | 2) => string | null;

export interface Save {
  slug: string;
  /** The document this save is of, where it isn't the slug's own yet: an example's first edit goes to its copy. */
  documentId?: string;
  /** What replaces it; null: the edits are dropped. */
  next: DiagramFile | null;
  stored: Stored;
  /** The person chose Clear saved edits. */
  cleared?: boolean;
  /** `stored`, read before the save, when the recorder hears of it only afterwards. */
  was?: (string | null)[];
}

export const saves = {
  early: [] as Save[],
  watch(save: Save) {
    saves.early.push({ ...save, was: ([0, 1, 2] as const).map(save.stored) });
  },
  /** The canvas has written these documents, or found nothing to write: what they were waiting for has passed. */
  flushed(..._documentIds: (string | undefined)[]) {},
  /** Whether this person may only view the diagram, in the room it's open in (src/collab/room): nothing is kept then. */
  viewing: (_slug: string) => false,
};

export const loadRecorder = () => void import("./recorder").catch(forgetting.failed);

/**
 * Deleting a diagram or marking it private deletes its versions, which is the recorder's to do. Until it has, a mark in
 * storage says that there may be some left: the page can close first, or the recorder can't be downloaded.
 */
export const forgetting = {
  MARK: "diagrams.versions-to-forget.v1",
  /** The diagrams this page was asked about. */
  asked: new Set<string>(),
  waiting: false,
  ask(slug: string) {
    forgetting.asked.add(slug);
    forgetting.waiting = true;
    safeStorage.setItem(forgetting.MARK, `${Date.now()}.${Math.random()}`);
  },
  /** Says so, once each time somebody asked for it. */
  failed() {
    if (!forgetting.waiting) return;
    forgetting.waiting = false;
    notify(t("storage.versionsLeft"), { kind: "error", duration: 12_000, patient: true });
  },
  /** At the start of a page: what an earlier one left is finished once there's time, without a word. */
  finish() {
    if (safeStorage.getItem(forgetting.MARK) !== null) setTimeout(loadRecorder, 3000);
  },
};
