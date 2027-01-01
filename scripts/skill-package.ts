// What an installed plugin folder needs, whichever build it comes from: `pnpm skill:release` refuses to publish a build
// that lacks it, and the tests hold the committed folders and a fresh build to the same rules.

import path from "node:path";
import { LITE_DIR } from "./skill-lite";
import { SKILL_DIR, type ReleaseFile } from "./skill-viewer";

/** Local budget for the whole lite submission, independent of the directory's per-file limit. */
const LITE_LIMIT = 48 * 1024;
const PACKAGE_MANAGER_FILE =
  /^(package\.json|pnpm-workspace\.yaml|.*lock.*|\.npmrc|\.yarnrc.*|bower\.json|deno\.jsonc?|bunfig\.toml|composer\.json)$/i;

/** What is wrong with both plugin folders, by repository path; empty when they install and every link resolves. */
export function packageProblems(files: Readonly<Record<string, ReleaseFile>>): string[] {
  const problems: string[] = [];
  const has = (file: string) => Object.hasOwn(files, file);
  const text = (file: string) => (has(file) ? files[file].toString() : "");
  const need = (ok: unknown, problem: string) => {
    if (!ok) problems.push(problem);
  };

  /** Where a manifest's path leads; nothing for one that isn't a relative string. */
  const at = (dir: string, entry: unknown) =>
    typeof entry === "string" && !path.posix.isAbsolute(entry) ? path.posix.join(dir, entry) : "";

  for (const [dir, licence] of [
    [SKILL_DIR, "LICENSE"],
    [LITE_DIR, "LICENSE.md"],
  ]) {
    const manifestFile = `${dir}/.claude-plugin/plugin.json`;
    let manifest: { name?: unknown; skills?: unknown; icon?: unknown } = {};
    try {
      manifest = Object(JSON.parse(text(manifestFile))) as typeof manifest;
    } catch {
      problems.push(`${manifestFile}: missing, or not JSON`);
    }
    need(manifest.name === path.posix.basename(dir), `${manifestFile}: its name isn't the folder's`);
    const skills = Array.isArray(manifest.skills) ? (manifest.skills as unknown[]) : [];
    need(skills.length, `${manifestFile}: no skills`);
    for (const entry of skills) {
      const file = path.posix.join(at(dir, entry), "SKILL.md");
      need(
        file.startsWith(`${dir}/`) && /^---\r?\nname: livediagrams\r?\ndescription: [^\r\n]+/.test(text(file)),
        `${manifestFile}: no skill at ${JSON.stringify(entry)}`,
      );
    }
    if (manifest.icon !== undefined) {
      const icon = at(dir, manifest.icon);
      need(icon.startsWith(`${dir}/`) && has(icon), `${manifestFile}: no icon at ${JSON.stringify(manifest.icon)}`);
    }
    for (const name of ["README.md", licence]) need(text(`${dir}/${name}`).trim(), `${dir}/${name}: missing or empty`);
  }

  for (const file of Object.keys(files).filter((name) => name.endsWith(".md"))) {
    const dir = file.startsWith(`${LITE_DIR}/`) ? LITE_DIR : SKILL_DIR;
    // Inline, [text](file.md "Title"), and by reference, [id]: file.md.
    for (const [, inline, reference] of text(file).matchAll(/\]\(\s*<?([^\s)>]+)|^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/gm)) {
      const href = (inline ?? reference).replace(/#.*/, "");
      if (!href || /^[a-z][a-z\d+.-]*:/i.test(href)) continue;
      const target = path.posix.join(path.posix.dirname(file), href);
      need(target.startsWith(`${dir}/`) && has(target), `${file}: broken link to ${href}`);
    }
  }

  // The lite folder is text an agent reads: no scripts, commands, links or install files.
  const lite = Object.keys(files).filter((name) => name.startsWith(`${LITE_DIR}/`));
  for (const file of lite) {
    const json = file === `${LITE_DIR}/.claude-plugin/plugin.json`;
    need(json || file.endsWith(".md"), `${file}: the lite folder holds only Markdown and its manifest`);
    need(!PACKAGE_MANAGER_FILE.test(path.posix.basename(file)), `${file}: a package manager's file`);
    need(!text(file).startsWith("#!"), `${file}: a script`);
    const outside = /scripts\/|\.mjs\b|\/plugin\b|\bpnpm\b|https?:\/\//.exec(json ? "" : text(file))?.[0];
    need(!outside, `${file}: mentions ${outside}`);
  }
  const size = lite.reduce((sum, file) => sum + Buffer.byteLength(files[file]), 0);
  need(size < LITE_LIMIT, `${LITE_DIR}: ${size} bytes, over ${LITE_LIMIT}`);
  return problems;
}
