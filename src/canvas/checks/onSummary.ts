import type { Finding } from "../../checks/types";
import type { Summary } from "../summary/project";
import { findingOrder } from "./findingOrder";

/** While boundaries are collapsed: each finding once on what is drawn for its elements, warnings first. */
export function onSummary(byElement: ReadonlyMap<string, Finding[]>, drawnFor: Summary["drawnFor"]) {
  const byDrawn = new Map<string, Set<Finding>>();
  for (const [id, findings] of byElement) {
    const at = drawnFor(id);
    let own = byDrawn.get(at);
    if (!own) byDrawn.set(at, (own = new Set()));
    for (const f of findings) own.add(f);
  }
  return new Map([...byDrawn].map(([at, own]) => [at, findingOrder([...own])]));
}
