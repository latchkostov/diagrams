// Whether a change is documentation alone, so that CI needs no browser test for it. Anything in doubt is not.
//   node scripts/ci/docs-only.mjs <base commit>     prints "true" or "false" for the change from there to HEAD
import { execFileSync } from "node:child_process";
import console from "node:console";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * `docs/` without `docs/tutorials/` (browser tests upload its samples), and Markdown in the root. Markdown elsewhere can
 * ship: `skills/` is in the product, and so may be anything under `src/`.
 */
const DOCS = /^(?:docs\/(?!tutorials\/).+|[^/]+\.md)$/;

export const docsOnly = (files) => files.length > 0 && files.every((file) => DOCS.test(file));

/** Both names of a renamed file count: moving code into docs/ removes it from the app. */
export const changedFiles = (base, cwd = process.cwd()) =>
  execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"], { cwd, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = changedFiles(process.argv[2]);
  console.error(`${files.length} changed files:\n${files.join("\n")}`);
  console.log(docsOnly(files));
}
