// Puts the agent skill together and looks after its committed copy (docs/PARALLEL-WORK.md § Skill release).
//
// People edit the sources (src/ai/skill/files/, and the app code the generated files come from). The published
// folders, skills/livediagrams-full/ and skills/livediagrams/, are snapshots: marketplace installs run straight from
// git, so they stay committed, but only `pnpm skill:release` writes them, always as a whole, and skills/released.json
// records which commit they were made from and every file's hash. So a snapshot may be old, never half new: a script
// in it always runs with the validator, the injection, the viewer and the docs it was released with.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { buildViewerTemplate } from "./interactive-viewer";
import { generateSkillFiles } from "./skill-gen";
import { generateLiteFiles, LITE_DIR } from "./skill-lite";
import { packageProblems } from "./skill-package";
import { releasedFiles, shippedFile, SKILL_DIR, SKILL_SOURCE, type ReleaseFile } from "./skill-viewer";

export const RELEASE_RECORD = "skills/released.json";

export interface ReleaseRecord {
  /** The commit of origin/master whose sources the snapshot was built from. */
  commit: string;
  /** The day it was made (YYYY-MM-DD). */
  date: string;
  /** Repository path → SHA-256. */
  files: Record<string, string>;
}

/** Every file under `dir`, by path relative to it with forward slashes, sorted. Anything but a regular file throws. */
export function listFiles(dir: string, rel = ""): string[] {
  if (!existsSync(path.join(dir, rel))) return [];
  return readdirSync(path.join(dir, rel), { withFileTypes: true })
    .flatMap((entry) => {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return listFiles(dir, name);
      if (!entry.isFile()) throw new Error(`skill: ${path.join(dir, name)} isn't a regular file.`);
      return [name];
    })
    .sort();
}

/** The full skill folder from the current sources, by path under it. `template`: a viewer already built (or a stub). */
export async function buildSkill(root: string, template?: string): Promise<Record<string, Buffer>> {
  const source = path.join(root, SKILL_SOURCE);
  const files: Record<string, ReleaseFile> = {
    ...Object.fromEntries(
      listFiles(source).flatMap((name) => {
        const data = shippedFile(name, readFileSync(path.join(source, name)));
        return data ? [[name, data]] : [];
      }),
    ),
    ...(await generateSkillFiles(root)),
    ...releasedFiles(root, template ?? (await buildViewerTemplate(root))),
  };
  return Object.fromEntries(
    Object.entries(files)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, data]) => [name, Buffer.from(data)]),
  );
}

/** Both published folders from the current sources, by repository path. */
export async function buildRelease(root: string): Promise<Record<string, Buffer>> {
  const out: Record<string, Buffer> = {};
  for (const [name, data] of Object.entries(await buildSkill(root))) out[`${SKILL_DIR}/${name}`] = data;
  for (const [name, text] of Object.entries(generateLiteFiles(root))) out[`${LITE_DIR}/${name}`] = Buffer.from(text);
  return out;
}

/** Writes a built folder somewhere of its own (the tests run the skill's scripts from it). Returns `dir`. */
export function writeSkill(dir: string, files: Readonly<Record<string, ReleaseFile>>): string {
  for (const [name, data] of Object.entries(files)) {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
  return dir;
}

const sha256 = (data: ReleaseFile) => createHash("sha256").update(data).digest("hex");
export const hashes = (files: Readonly<Record<string, ReleaseFile>>): Record<string, string> =>
  Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((name) => [name, sha256(files[name])]),
  );

/** The published snapshot, by repository path: every file in `skills/` but the record. */
export function readRelease(root: string): Record<string, Buffer> {
  return Object.fromEntries(
    listFiles(path.join(root, "skills"))
      .map((name) => `skills/${name}`)
      .filter((name) => name !== RELEASE_RECORD)
      .map((name) => [name, readFileSync(path.join(root, name))]),
  );
}

export function readRecord(root: string): ReleaseRecord {
  try {
    const record = JSON.parse(readFileSync(path.join(root, RELEASE_RECORD), "utf8")) as ReleaseRecord;
    const { commit, date, files } = record;
    if (/^[0-9a-f]{40}$/.test(commit) && !Number.isNaN(Date.parse(date)) && Object.keys(files).length) return record;
  } catch {
    // Missing or not JSON: the same answer.
  }
  throw new Error(
    `${RELEASE_RECORD} is missing or invalid. Put it back: git restore --source=origin/master -- ${RELEASE_RECORD}`,
  );
}

/** Names that differ between two sets of hashes: changed, added or missing. */
export const differences = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((name) => a[name] !== b[name]).sort();

/** A plugin's version as numbers, or undefined where there is no manifest. One that can't be read stops the release. */
function readVersion(file: string, data: Buffer | undefined): number[] | undefined {
  if (!data) return;
  const { version } = JSON.parse(data.toString()) as { version?: unknown };
  const match = typeof version === "string" && /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match)
    throw new Error(`${file}: its version must be three numbers, like 1.2.0, not ${JSON.stringify(version)}.`);
  return match.slice(1).map(Number);
}

/**
 * A build with the version each plugin gets if it is released over `published`. Installs take a new copy only when the
 * version in plugin.json changes, so a plugin whose files changed goes up one minor version and an unchanged one keeps
 * its own. A higher version in the sources wins: that is how to choose one by hand.
 */
export function withVersions(
  published: Readonly<Record<string, Buffer>>,
  fresh: Readonly<Record<string, Buffer>>,
): Record<string, Buffer> {
  const out = { ...fresh };
  for (const dir of [SKILL_DIR, LITE_DIR]) {
    const file = `${dir}/.claude-plugin/plugin.json`;
    const [was, source] = [readVersion(file, published[file]), readVersion(file, fresh[file])];
    if (!was || !source) continue;
    const stamp = (version: number[]) => {
      const text = fresh[file].toString();
      out[file] = Buffer.from(text.replace(/("version"\s*:\s*")[^"]*"/, `$1${version.join(".")}"`));
    };
    stamp(was);
    const own = (files: Readonly<Record<string, Buffer>>) =>
      hashes(Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith(`${dir}/`))));
    const order = source.map((n, i) => n - was[i]).find((n) => n !== 0) ?? 0;
    if (order > 0) stamp(source);
    else if (differences(own(published), own(out)).length) stamp([was[0], was[1] + 1, 0]);
  }
  return out;
}

/** Committed files that aren't the ones released together: a hand edit, a partial refresh or a bad merge. */
export const editedByHand = (root: string): string[] => differences(readRecord(root).files, hashes(readRelease(root)));

/**
 * Makes `skills/` a fresh build of the origin/master commit this branch is based on. Returns the names that changed.
 *
 * `build` gets that commit's files in a folder of their own, so nothing uncommitted, untracked or ignored can get in.
 * The new snapshot is put together beside them and swapped in whole. `skills/` must be committed exactly as it was
 * released: then nothing in it can be lost, and a release that was killed is undone with `git restore skills`.
 * `first`: there is no snapshot record yet. `rename`: for the test of a failed swap.
 */
export async function release(
  root: string,
  build: (source: string) => Promise<Record<string, Buffer>>,
  { first = false, rename = renameSync } = {},
): Promise<string[]> {
  const git = (args: string[], cwd = root, env: NodeJS.ProcessEnv = {}) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...env } });
    if (r.status !== 0) throw new Error(r.stderr || `git ${args[0]} failed`);
    return r.stdout.trimEnd();
  };
  const refuseToErase = () => {
    const own = git(["status", "--porcelain", "--ignored", "--untracked-files=all", "--", "skills"]);
    if (own)
      throw new Error(
        `A release replaces skills/, and these aren't committed:\n${own}\nMove them away or undo them first.`,
      );
    if (first && existsSync(path.join(root, RELEASE_RECORD)))
      throw new Error(`${RELEASE_RECORD} exists: leave out --first.`);
    const edited = first ? [] : editedByHand(root);
    if (edited.length)
      throw new Error(
        `These aren't as they were released, and a release would undo that:\n${edited.join("\n")}\nMake the change in ${SKILL_SOURCE}/, and put the folder back: git restore --source=origin/master --staged --worktree -- skills`,
      );
  };
  refuseToErase();
  const commit = git(["merge-base", "HEAD", "origin/master"]);
  // In the repository, so that the swap is a rename.
  const temp = mkdtempSync(path.join(root, ".skill-release-"));
  try {
    const source = path.join(temp, "source");
    mkdirSync(source);
    const env = {
      GIT_DIR: git(["rev-parse", "--absolute-git-dir"]),
      GIT_WORK_TREE: source,
      GIT_INDEX_FILE: path.join(temp, "index"),
    };
    git(["read-tree", commit], source, env);
    git(["-c", "core.autocrlf=false", "checkout-index", "--all"], source, env);

    // The build reads packages from its own root. Removing `temp` removes the link, not what it points to.
    symlinkSync(path.join(root, "node_modules"), path.join(source, "node_modules"), "junction");
    const published = readRelease(root);
    const fresh = withVersions(published, await build(source));
    const problems = packageProblems(fresh);
    if (problems.length) throw new Error(`This build would not install or read correctly:\n${problems.join("\n")}`);
    const files = hashes(fresh);
    const changed = differences(hashes(published), files);
    if (!changed.length && !first) return [];
    const record: ReleaseRecord = { commit, date: new Date().toISOString().slice(0, 10), files };
    writeSkill(path.join(temp, "new"), { ...fresh, [RELEASE_RECORD]: `${JSON.stringify(record, null, 2)}\n` });

    refuseToErase();
    const [folder, old] = [path.join(root, "skills"), path.join(temp, "old")];
    rename(folder, old);
    try {
      rename(path.join(temp, "new", "skills"), folder);
    } catch (error) {
      renameSync(old, folder);
      throw error;
    }
    return changed;
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
