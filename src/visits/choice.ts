import { safeStorage } from "../lib/storage";

// What this browser remembers about visitor counts, in one key: nothing until the notice has been shown, then "told",
// or "off" once the person turned them off. Read from storage each time, so another tab's choice holds here too.

const KEY = "diagrams.visits.v1";
const PROBE = "diagrams.visits.probe";

export const visitChoice = {
  get: (): "told" | "off" | null => {
    const value = safeStorage.getItem(KEY);
    return value === "told" || value === "off" ? value : null;
  },
  /** False when the browser wouldn't keep it. */
  set: (value: "told" | "off"): boolean => safeStorage.setItem(KEY, value),
  /** Without storage a choice can't last, so nothing is asked and nothing is counted. */
  canRemember: (): boolean => safeStorage.setItem(PROBE, "1") && safeStorage.removeItem(PROBE),
};
