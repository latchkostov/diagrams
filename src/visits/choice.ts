import { safeStorage } from "../lib/storage";

// What this browser remembers about visitor counts, in one key: nothing until the line has been shown, then "told", or
// an "off" once the person turned them off. Read from storage each time, so another tab's choice holds here too.

const KEY = "diagrams.visits.v1";
const PROBE = "diagrams.visits.probe";
/** Turned off in File ▸ Privacy by somebody who never saw the line: on again, the line comes first. */
const OFF_UNTOLD = "off-untold";

export const visitChoice = {
  get: (): "told" | "off" | null => {
    const value = safeStorage.getItem(KEY);
    return value === "told" ? "told" : value === "off" || value === OFF_UNTOLD ? "off" : null;
  },
  /** The line has been on screen. A choice to turn counts off, in another tab say, stands. */
  tell: (): void => void (visitChoice.get() === null && safeStorage.setItem(KEY, "told")),
  /** `told`: whether the person has read the line. */
  turnOff: (told = visitChoice.get() === "told"): void => void safeStorage.setItem(KEY, told ? "off" : OFF_UNTOLD),
  /** Counts again only for somebody who was told; for anybody else the line shows first, on the next visit. */
  turnOn: (): void => {
    if (safeStorage.getItem(KEY) === "off") safeStorage.setItem(KEY, "told");
    else if (visitChoice.get() === "off") safeStorage.removeItem(KEY);
  },
  /** Without storage a choice can't last, so nothing is asked and nothing is counted. */
  canRemember: (): boolean => safeStorage.setItem(PROBE, "1") && safeStorage.removeItem(PROBE),
};
