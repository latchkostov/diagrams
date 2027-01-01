// A browser shard counts only when its report shows that every planned spec file ran at least one test. Playwright exits
// with 0 when it only lists tests, or when everything in a file is skipped.
//   node scripts/ci/e2e-complete.mjs <build|dev> <tests/e2e/a.spec.ts ...>     reads tests/.output/results.json
import console from "node:console";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const captures = ["tests/e2e/lowzoom-captures.spec.ts"]; // design captures, only with LOWZOOM_CAPTURE_DIR
/** Spec files that skip all their tests on purpose, by target. Any other file that runs nothing fails its shard. */
export const SKIPS_WHOLE = {
  build: captures,
  // These check what only a production build has: its headers, chunks and viewer.
  dev: [...captures, "tests/e2e/csp.spec.ts", "tests/e2e/live-headroom.spec.ts", "tests/e2e/viewer-bundle.spec.ts"],
};

/** The planned files that ran nothing and may not. */
export function notRun(report, planned, target) {
  if (!Object.hasOwn(SKIPS_WHOLE, target)) throw new Error(`Unknown E2E target: ${target}`);
  const ran = new Set();
  const walk = (suite) => {
    for (const spec of suite.specs ?? [])
      if (spec.tests.some((t) => t.results.some((r) => r.status !== "skipped"))) ran.add(`tests/e2e/${spec.file}`);
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites ?? []) walk(suite);
  return planned.filter((file) => !ran.has(file) && !SKIPS_WHOLE[target].includes(file));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [target, ...planned] = process.argv.slice(2);
  if (!planned.length) throw new Error("No planned spec files");
  const missing = notRun(JSON.parse(readFileSync("tests/.output/results.json", "utf8")), planned, target);
  if (missing.length) {
    console.error(`::error::The shard passed, but these planned spec files ran no test: ${missing.join(", ")}`);
    process.exitCode = 1;
  } else console.log(`All ${planned.length} planned spec files are accounted for.`);
}
