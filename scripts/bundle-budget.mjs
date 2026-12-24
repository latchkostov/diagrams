// Fails if the startup JavaScript (the entry and what the built index.html preloads), a locale or the platform
// viewer grows past its gzip budget. Run after a build: `pnpm size` (or `node scripts/bundle-budget.mjs <outDir>`).
// Limits stay fixed; low headroom schedules a dedicated trim PR (docs/QUALITY.md).
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import console from "node:console";
import zlib from "node:zlib";
import {
  checkLocaleSizes,
  checkCoreLocaleSizes,
  CORE_LOCALE_BUDGET,
  localeSizes,
  LOCALE_BUDGET,
} from "./locale-budget.mjs";
import { checkStartupSizes, STARTUP_BUDGET, startupSizes } from "./startup-budget.mjs";

const outDir = process.argv[2] ?? "dist";
const htmlPath = path.join(outDir, "index.html");
if (!fs.existsSync(htmlPath)) {
  console.error(`bundle-budget: ${htmlPath} not found; run a build first.`);
  process.exit(1);
}
const kB = (n) => `${(n / 1000).toFixed(1)} kB`;
const startup = startupSizes(outDir);
const startupGzip = checkStartupSizes(startup);
console.log(
  `bundle-budget: startup ok. ${kB(startupGzip)} gzip in ${startup.length} files; budget ${kB(STARTUP_BUDGET)} (${((startupGzip / STARTUP_BUDGET) * 100).toFixed(0)}%).`,
);
const sizes = localeSizes(outDir);
const core = checkCoreLocaleSizes(sizes);
if (core)
  console.log(
    `bundle-budget: core locales ok. Largest ${core.file}: ${core.gzip} B gzip; budget ${CORE_LOCALE_BUDGET} B.`,
  );
const locale = checkLocaleSizes(sizes);
console.log(
  locale
    ? `bundle-budget: locales ok. Largest ${locale.file}: ${locale.gzip} B gzip; budget ${LOCALE_BUDGET} B.`
    : "bundle-budget: no locale catalogs emitted.",
);

// The platform viewer is deliberately independent of the app entry. Count every JS/CSS/font asset once.
// 698.1 kB measured with the full stencil icon catalog and both fonts, plus about 15%.
const VIEWER_BUDGET = 805_000;
const viewerDir = "dist-viewer";
const manifest = JSON.parse(fs.readFileSync(path.join(viewerDir, "manifest.json"), "utf8"));
const viewerGzip = manifest.files
  .filter((name) => /\.(js|css|woff2)$/.test(name))
  .reduce((total, name) => total + zlib.gzipSync(fs.readFileSync(path.join(viewerDir, name)), { level: 9 }).length, 0);
if (viewerGzip > VIEWER_BUDGET) {
  console.error(`bundle-budget: viewer over budget: ${kB(viewerGzip)} gzip; budget ${kB(VIEWER_BUDGET)}.`);
  process.exit(1);
}
console.log(`bundle-budget: viewer ok. ${kB(viewerGzip)} gzip; budget ${kB(VIEWER_BUDGET)}.`);
