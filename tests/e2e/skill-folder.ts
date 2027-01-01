import { join } from "node:path";
import { E2E_PROFILES } from "../../scripts/e2e-profiles.mjs";

/**
 * The agent skill as this build publishes it at /skill/ (every E2E target builds it). Not the committed
 * skills/livediagrams-full/, a release snapshot that may be older than the code under test.
 */
export const SKILL_FOLDER = join(process.cwd(), E2E_PROFILES.e2e.outDir, "skill");
