import { useSyncExternalStore } from "react";
import type { OutageKind } from "./outagePlan";

// What breaks first on the canvas, while the ranking shows: what the open list has on each component, boundary or
// connection. The Checks card says it (src/checks/ui/WhatBreaks.tsx), the canvas draws it (src/canvas/checks/
// OutageMarkers.tsx). Gone with the card, so nothing here outlives the list that explains it.

/** One outage of the open list. */
export interface OutageMark {
  id: string;
  /** Its place in the list. */
  number: number;
  /** As the row says it: "93%", "under 1%". Empty without a percentage. */
  share: string;
  /** How bad, 1 to 4: how much the canvas shades it. */
  level: 1 | 2 | 3 | 4;
}

export interface OutageMarks {
  kind: OutageKind;
  /** Worst first. */
  marks: readonly OutageMark[];
  /** The one whose row is open. */
  open: string | null;
  /** Selected on the canvas: its row opens. */
  pick(id: string): void;
}

let shown: OutageMarks | null = null;
const listeners = new Set<() => void>();

export function showOutageMarks(marks: OutageMarks | null) {
  if (marks === shown) return;
  shown = marks;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const get = () => shown;
export const useOutageMarks = () => useSyncExternalStore(subscribe, get, get);

/** Quarters of the traffic. An outage without a share, or under 1%, still did harm. */
export const outageLevel = (share: number | null): OutageMark["level"] =>
  (Math.min(3, Math.floor((share ?? 0) / 25)) + 1) as OutageMark["level"];
