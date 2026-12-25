declare const __MESSAGE_LUCK__: boolean | undefined;

/**
 * Whether this build's engine can take its decisions from each message's own luck (EngineOptions.luck). Only the worker
 * of What breaks first does, so every other browser bundle leaves the code out (vite.config.ts).
 */
export const LUCK = typeof __MESSAGE_LUCK__ !== "boolean" || __MESSAGE_LUCK__;
