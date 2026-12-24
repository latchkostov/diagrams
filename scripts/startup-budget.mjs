import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

/**
 * Startup JavaScript gzip budget in bytes: the entry and every chunk index.html preloads, which is what a first
 * visit downloads before anything draws. The entry alone says nothing: the bundler moves its code into shared chunks.
 */
export const STARTUP_BUDGET = 177_000;

/** The entry script and the chunks index.html preloads, as paths inside the build, entry first. */
export function startupFiles(html) {
  const matches = (re) => [...html.matchAll(re)].map((m) => m[1].replace(/^\.?\//, ""));
  const entry = matches(/<script\b[^>]*type="module"[^>]*\bsrc="([^"]+)"/g);
  if (entry.length !== 1) throw new Error(`startup budget: ${entry.length} module entry scripts in index.html`);
  return [...new Set([...entry, ...matches(/<link\b[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)])];
}

/** Each startup file of a build with its gzip bytes (level 9), largest first. */
export function startupSizes(outDir) {
  return startupFiles(fs.readFileSync(path.join(outDir, "index.html"), "utf8"))
    .map((file) => ({ file, gzip: gzipSync(fs.readFileSync(path.join(outDir, file)), { level: 9 }).length }))
    .sort((a, b) => b.gzip - a.gzip);
}

/** The total, or an error naming the largest files when it exceeds the budget. */
export function checkStartupSizes(sizes) {
  const total = sizes.reduce((sum, { gzip }) => sum + gzip, 0);
  if (total > STARTUP_BUDGET) {
    const largest = sizes.slice(0, 5).map(({ file, gzip }) => `${file} ${gzip} B`);
    throw new Error(
      `startup budget: ${total} B gzip in ${sizes.length} files exceeds ${STARTUP_BUDGET} B; largest: ${largest.join(", ")}`,
    );
  }
  return total;
}
