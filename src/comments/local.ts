import { useSyncExternalStore } from "react";
import { safeStorage } from "../lib/storage";
import { cleanName, COMMENT_LIMITS } from "../model/comments";
import type { CommentSpot } from "../canvas/comments/panel";

// What this device keeps about comments: the name to write under, which messages were written here (so only those can
// be edited and deleted), and what was typed and not sent yet. None of it goes into a file. The name isn't proof of who
// someone is, and "written here" is no protection: the file can be edited by anyone who has it.

const NAME = "diagrams.commentName.v1";
const MINE = "diagrams.myComments.v1";
const MAX_MINE = 5_000;

const listeners = new Set<() => void>();
const changed = () => {
  version++;
  listeners.forEach((l) => l());
};
let version = 0;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** Re-renders when the name or an unsent comment changes. */
export const useLocalComments = () => useSyncExternalStore(subscribe, () => version);

export const commentName = {
  get: () => cleanName(safeStorage.getItem(NAME) ?? "", COMMENT_LIMITS.name),
  set(name: string) {
    safeStorage.setItem(NAME, cleanName(name, COMMENT_LIMITS.name));
    changed();
  },
};

const readMine = (): string[] => {
  try {
    const list: unknown = JSON.parse(safeStorage.getItem(MINE) ?? "[]");
    return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};
export const mine = {
  ids: () => new Set(readMine()),
  add: (id: string) => safeStorage.setItem(MINE, JSON.stringify([...readMine(), id].slice(-MAX_MINE))),
};

/** Something typed and not sent. `spot` is set for a new thread: its marker shows where it waits. */
interface Draft {
  text: string;
  spot?: CommentSpot;
}
const drafts = new Map<string, Draft>();
const at = (documentId: string, key: string) => `${documentId}\n${key}`;
export const draftStore = {
  /** What was typed; undefined when nothing was. */
  get: (documentId: string, key: string) => drafts.get(at(documentId, key))?.text,
  /** `empty`: an emptied text is kept too (while editing, it isn't the same as nothing typed). */
  set(documentId: string, key: string, text: string, spot?: CommentSpot, empty = false) {
    if (text.trim() || empty) drafts.set(at(documentId, key), { text, spot });
    else if (text) drafts.set(at(documentId, key), { text });
    else drafts.delete(at(documentId, key));
    changed();
  },
  drop(documentId: string, key: string) {
    if (drafts.delete(at(documentId, key))) changed();
  },
  /** Where new threads wait in this diagram. */
  waiting: (documentId: string): CommentSpot[] =>
    [...drafts].flatMap(([key, d]) => (d.spot && key.startsWith(`${documentId}\n`) ? [d.spot] : [])),
};

/** The draft typed at `spot`: a reply in a thread, or a new one. All places on the canvas share one: M elsewhere takes it along. */
export const draftKey = (spot: CommentSpot) =>
  "target" in spot ? `on:${spot.target}` : "thread" in spot ? `reply:${spot.thread}` : "place";
