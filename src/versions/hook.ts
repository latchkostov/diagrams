import type { DiagramFile } from "../model/types";

// All of the version history (docs/research/version-history.md) that is always loaded: a save says which diagram it is
// about to overwrite. Until ./recorder.ts is here, what was stored waits in memory.

/** What is stored for a diagram now: its edits (0), its document as opened (1), its entry in Your diagrams (2). */
export type Stored = (part: 0 | 1 | 2) => string | null;

export interface Save {
  slug: string;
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
};

export const loadRecorder = () => void import("./recorder").catch(() => {});
