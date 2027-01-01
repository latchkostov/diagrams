import process from "node:process";

/** What a function report starts with (plugin.mjs writes it, collect.mjs reads it). Nothing heavy here: every Playwright worker loads it. */
export const MARK = "e2e-map:";
/** Whether this build or test run collects the map. */
export const collecting = () => process.env.E2E_MAP === "1";
