import { loadFailed } from "../lib/lazyLoad";

/** Runs one of ./simulationEdits.ts, once that's here. */
export function simulationEdit(run: (edits: typeof import("./simulationEdits")) => unknown): void {
  import("./simulationEdits").then(run).catch(() => loadFailed(() => simulationEdit(run), undefined, true));
}
