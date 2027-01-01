import { safeStorage } from "../lib/storage";
import { asksNotToTrack } from "./rules";

// What this browser remembers about visitor counts, in one key: nothing until the line has been shown, then "told", or
// an "off" once the person turned them off. Read from storage each time, so another tab's choice holds here too.

const KEY = "diagrams.visits.v1";
const PROBE = "diagrams.visits.probe";
/** Turned off in File ▸ Privacy by somebody who never saw the line: on again, the line comes first. */
const OFF_UNTOLD = "off-untold";

/** Turned off on this page: holds here even when the browser won't keep it. */
let offHere = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

const stored = (): "told" | "off" | null => {
  const value = safeStorage.getItem(KEY);
  return value === "told" ? "told" : value === "off" || value === OFF_UNTOLD ? "off" : null;
};

/** Storage that is blocked, full or read-only can't keep a choice. Tried with the longest one there is. */
const canStore = (): boolean =>
  safeStorage.setItem(PROBE, OFF_UNTOLD) && safeStorage.getItem(PROBE) === OFF_UNTOLD && safeStorage.removeItem(PROBE);

export interface VisitState {
  /** "ask": the line has to be shown first. Only "told" is ever counted. */
  state: "told" | "ask" | "off";
  /** Off whatever the person chose: the browser asks sites not to track, or it can't keep a choice. */
  because?: "signal" | "storage";
}

/**
 * The one answer to "may this visit be counted?". The mount, the count, the counting page and the switch in File ▸
 * Privacy all ask it, so what is counted and what the switch shows can't differ.
 */
export function visitState(): VisitState {
  if (asksNotToTrack()) return { state: "off", because: "signal" };
  // First, as somebody told earlier couldn't turn it off any more: nothing is counted then.
  if (!canStore()) return { state: "off", because: "storage" };
  if (visitChoice.isOff()) return { state: "off" };
  return { state: stored() === "told" ? "told" : "ask" };
}

export const visitChoice = {
  /** Turned off, here or in another tab: cheap enough to ask on every render. visitState() decides. */
  isOff: (): boolean => offHere || stored() === "off",
  subscribe(listener: () => void): () => void {
    const fromOtherTab = (e: StorageEvent) => (e.key === KEY || e.key === null) && listener();
    listeners.add(listener);
    window.addEventListener("storage", fromOtherTab);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", fromOtherTab);
    };
  },
  /** The line has been on screen. A choice to turn counts off, in another tab say, stands. */
  tell(): void {
    if (stored() === null) safeStorage.setItem(KEY, "told");
  },
  /** `told`: whether the person has read the line. A "told" that can't be replaced is at least forgotten. */
  turnOff(told = stored() === "told"): void {
    offHere = true;
    if (!safeStorage.setItem(KEY, told ? "off" : OFF_UNTOLD)) safeStorage.removeItem(KEY);
    changed();
  },
  /** Counts again only for somebody who was told; for anybody else the line shows first. */
  turnOn(): void {
    offHere = false;
    if (safeStorage.getItem(KEY) === "off") safeStorage.setItem(KEY, "told");
    else if (stored() === "off") safeStorage.removeItem(KEY);
    changed();
  },
};
