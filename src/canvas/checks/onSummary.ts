import type { Finding } from "../../checks/types";
import type { LiveSummary } from "../summary/live";
import { findingOrder } from "./findingOrder";

/** While boundaries are collapsed: each finding on what is drawn for its elements, and what each of those stands for. */
export function onSummary(byElement: ReadonlyMap<string, Finding[]>, drawnFor: LiveSummary["drawnFor"]) {
  const byDrawn = new Map<string, Finding[]>();
  const inside = new Map<string, Set<string>>();
  for (const [id, findings] of byElement) {
    const at = drawnFor(id);
    byDrawn.set(at, [...new Set([...(byDrawn.get(at) ?? []), ...findings])]);
    if (at !== id) inside.set(at, (inside.get(at) ?? new Set()).add(id));
  }
  for (const at of inside.keys()) byDrawn.set(at, findingOrder(byDrawn.get(at)!));
  return { byDrawn, inside };
}
