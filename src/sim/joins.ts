declare const __RUN_JOINS__: boolean | undefined;

/**
 * Whether this build's engine can take what is added to a diagram into a run that goes on (SimEngine.extend). The
 * viewers can't: nothing adds to the diagram they show, so the skill and the exported pages leave the code out
 * (scripts/viewer-bundle.ts, scripts/interactive-viewer.ts).
 */
export const JOINS = typeof __RUN_JOINS__ !== "boolean" || __RUN_JOINS__;
