import fs from "node:fs";
import { catalogFile } from "../src/i18n/bucketManifest.ts";
import path from "node:path";
import { gzipSync } from "node:zlib";

// The complete-language limit applies across the core and every optional surface combined. Raised on 2026-12-24, as
// about 2,600 more messages per language were translated on purpose: from 97,500 B for the editor's text, then from
// 132,500 B for the Live view, traces, Checks and cost hints (Russian then measured 155,341 B). Raised again on
// 2026-12-25 from 158,000 B after translating the remaining ~960 tutorial strings per language (1,609 tutorial messages
// in all, loaded only with the tutorials). The largest language, Greek, then measured 203,484 B, plus about 1.5%. No
// session downloads it all: each surface fetches its own part. Raised on 2027-01-01 from 207,000 B, as about 1,950
// messages per language for the features since 2026-12-24 were translated. The largest, Russian, then measured
// 273,657 B, plus about 1.5%. The core download stays under its own limit.
export const LOCALE_BUDGET = 278_000;
// A separate limit keeps the initial translation download small as optional surfaces grow.
export const CORE_LOCALE_BUDGET = 38_000;

export function checkCoreLocaleSizes(sizes) {
  const core = sizes.filter(({ file }) => /-core-/.test(file));
  for (const { file, gzip } of core) {
    if (gzip > CORE_LOCALE_BUDGET)
      throw new Error(`core locale budget: ${file}: ${gzip} B gzip exceeds ${CORE_LOCALE_BUDGET} B`);
  }
  return core.reduce((max, size) => (!max || size.gzip > max.gzip ? size : max), undefined);
}

export function localeSizes(outDir) {
  const codes = fs
    .readdirSync("src/i18n/locales")
    .filter((f) => f.endsWith(".json") && !f.endsWith(".meta.json"))
    .map((f) => f.slice(0, -5));
  return fs
    .readdirSync(path.join(outDir, "assets"))
    .filter((f) => codes.some((code) => f.startsWith(`${code}-`)) && f.endsWith(".js"))
    .map((file) => ({ file, gzip: gzipSync(fs.readFileSync(path.join(outDir, "assets", file)), { level: 9 }).length }));
}

export function checkLocaleSizes(sizes) {
  // English-only self-hosted copies emit no locale catalogs.
  if (!sizes.length) return;
  checkCoreLocaleSizes(sizes);
  const totals = new Map();
  for (const { file, gzip } of sizes) {
    const code = catalogFile.exec(file)?.[1] ?? file;
    totals.set(code, (totals.get(code) ?? 0) + gzip);
  }
  const combined = [...totals].map(([file, gzip]) => ({ file, gzip }));
  for (const { file, gzip } of combined) {
    if (gzip > LOCALE_BUDGET) throw new Error(`locale budget: ${file}: ${gzip} B gzip exceeds ${LOCALE_BUDGET} B`);
  }
  return combined.reduce((max, size) => (size.gzip > max.gzip ? size : max));
}
