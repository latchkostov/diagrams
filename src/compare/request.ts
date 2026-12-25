import type { DiagramFile } from "../model/types";

// How the rest of the app asks for a comparison without loading any of it (the AI panel's "See what changed").

/** One side of a comparison: a diagram, and what to call it ("Orders (as last saved)"). */
export interface Version {
  diagram: DiagramFile;
  name: string;
}
export interface VersionPair {
  older: Version;
  newer: Version;
}

export const COMPARE_REQUEST = "diagrams:compare";

/** Opens the comparison of these two versions over whatever is on screen (useInterop.tsx listens). */
export const requestCompare = (pair: VersionPair) =>
  window.dispatchEvent(new CustomEvent<VersionPair>(COMPARE_REQUEST, { detail: pair }));
