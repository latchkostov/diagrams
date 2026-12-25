import { parseDiagram } from "../lib/diagramIO";
import { safeStorage } from "../lib/storage";
import type { DiagramFile } from "../model/types";
import type { Challenge } from "./types";

// What this browser remembers: what you solved, and the attempt you left. Nothing leaves the device. Without storage
// everything works, and is forgotten.

const STORE = "diagrams.challenges.v1";

interface Stored {
  solved?: Record<string, { version: number; at: number; replicas: number }>;
  /** Your diagram for a challenge you haven't finished with. */
  drafts?: Record<string, { version: number; diagram: DiagramFile }>;
}

/** Where to come back to in the list, for as long as the page is open. */
export const lastOpened: { id?: string } = {};

const listeners = new Set<() => void>();
export const challengesSnapshot = () => safeStorage.getItem(STORE) ?? "{}";
export function subscribeChallenges(listener: () => void): () => void {
  listeners.add(listener);
  const changed = (event: StorageEvent) => {
    if (event.key === STORE || event.key === null) listener();
  };
  window.addEventListener("storage", changed);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", changed);
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function read(raw = challengesSnapshot()): Stored {
  try {
    const { solved, drafts } = JSON.parse(raw) as Record<string, unknown>;
    return { solved: isRecord(solved) ? solved : {}, drafts: isRecord(drafts) ? drafts : {} } as Stored;
  } catch {
    return {};
  }
}

function write(edit: (stored: Stored) => Stored) {
  safeStorage.setItem(STORE, JSON.stringify(edit(read())));
  listeners.forEach((listener) => listener());
}

/** Something to forget: Reset progress says so. */
export const challengesKept = (): boolean => {
  const { solved, drafts } = read();
  return Object.keys({ ...solved, ...drafts }).length > 0;
};

/** Forgets what was solved and every attempt. What it returns brings them back, next to anything kept since. */
export function forgetChallenges(): () => void {
  const before = read();
  write(() => ({}));
  return () =>
    write((now) => ({
      solved: { ...before.solved, ...now.solved },
      drafts: { ...before.drafts, ...now.drafts },
    }));
}

/** Solving an older version counts: the lesson is the same. */
export const solvedChallenges = (raw?: string): ReadonlySet<string> => new Set(Object.keys(read(raw).solved ?? {}));

export function recordSolved({ id, version }: Challenge, replicas: number): void {
  write((s) => ({ ...s, solved: { ...s.solved, [id]: { version, at: Date.now(), replicas } } }));
}

/** The attempt you left, if it's for this version of the problem and still reads as a diagram. */
export function readDraft({ id, version }: Challenge): DiagramFile | undefined {
  const draft = read().drafts?.[id];
  if (draft?.version !== version) return;
  const parsed = parseDiagram(JSON.stringify(draft.diagram));
  return parsed.ok ? parsed.diagram : undefined;
}

/** Keeps an attempt, or forgets it (null: back at the start). */
export function saveDraft({ id, version }: Challenge, diagram: DiagramFile | null): void {
  if (!diagram && !read().drafts?.[id]) return;
  write((s) => {
    const others = Object.entries(s.drafts ?? {}).filter(([key]) => key !== id);
    return { ...s, drafts: Object.fromEntries(diagram ? [...others, [id, { version, diagram }]] : others) };
  });
}
