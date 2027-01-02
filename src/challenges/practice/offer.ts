import type { DiagramFile } from "../../model/types";
import { stencilRole } from "../../stencils/roles";
import type { Picture, Tried } from "./choose";
import { causeOf, sameCause, type PracticeFault } from "./run";
import { practiceSuspects } from "./suspects";

/** A fault a practice may pick, with what it did to the numbers. */
export interface Offer {
  fault: PracticeFault;
  before: Picture;
  after: Picture;
}

/** As somebody reads it in a list. */
const read = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The ids of everything that is called like something else to look at: an answer with that name could mean either. */
export function sharedNames(diagram: DiagramFile): ReadonlySet<string> {
  const { components, connections } = practiceSuspects(diagram);
  const ids = new Map<string, string[]>();
  for (const { id, name } of [...components, ...connections]) ids.set(read(name), [...(ids.get(read(name)) ?? []), id]);
  return new Set([...ids.values()].filter((same) => same.length > 1).flat());
}

/** Those that fit, that no other fault can be taken for, and whose place has a name of its own. */
export const offersIn = (diagram: DiagramFile, all: readonly Tried[], shared = sharedNames(diagram)): Offer[] =>
  all.flatMap(({ fault, fits }) =>
    fits &&
    !shared.has(causeOf(fault).at) &&
    !all.some((other) => other.fault !== fault && other.leaves.some((f) => sameCause(f, fault)))
      ? [{ fault, ...fits }]
      : [],
  );

/** One number of a component that is clearly another than without the fault. */
export interface Change {
  id: string;
  key: "rate" | "failed" | "time" | "line";
  before: number;
  after: number;
  source: boolean;
}

/**
 * The components whose numbers the fault clearly changed, by the engine's own count of both runs at the same moment:
 * half or less handled, a tenth more failed, twice as slow, or a line that grew. The first of these, one per component.
 */
export function changesIn(diagram: DiagramFile, { before, after }: Offer): Change[] {
  return diagram.nodes.flatMap(({ id, stencil }): Change[] => {
    const [was, is] = [before[id], after[id]];
    if (!was || !is) return [];
    const change = (key: Change["key"]): Change[] => [
      { id, key, before: was[key] ?? 0, after: is[key] ?? 0, source: stencilRole(stencil) === "source" },
    ];
    const more = (key: string) => (is[key] ?? 0) - (was[key] ?? 0);
    if (was.rate && is.rate <= was.rate / 2) return change("rate");
    if (more("failed") >= Math.max(1, was.rate)) return change("failed");
    if (was.time && is.time >= 2 * was.time) return change("time");
    if (more("line") >= Math.max(10, was.line)) return change("line");
    return [];
  });
}
