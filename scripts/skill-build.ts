// Puts the agent skill together and looks after its committed copy (docs/PARALLEL-WORK.md § Skill release).
//
// People edit the sources (src/ai/skill/files/, and the app code the generated files come from). The published
// folders, skills/livediagrams-full/ and skills/livediagrams/, are snapshots: marketplace installs run straight from
// git, so they stay committed, but only `pnpm skill:release` writes them, always as a whole, and skills/released.json
// records which commit they were made from and every file's hash. So a snapshot may be old, never half new: a script
// in it always runs with the validator, the injection, the viewer and the docs it was released with.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildViewerTemplate } from "./interactive-viewer";
import { generateSkillFiles } from "./skill-gen";
import { generateLiteFiles, LITE_DIR } from "./skill-lite";
import { packageProblems } from "./skill-package";
import {
  applyRelease,
  isStaged,
  releasedFiles,
  SKILL_DIR,
  SKILL_SOURCE,
  type ReleaseFile,
  type ReleaseFs,
} from "./skill-viewer";

export const RELEASE_RECORD = "skills/released.json";

export interface ReleaseRecord {
  /** The commit of origin/master whose sources the snapshot was built from (releaseCommit). */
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
    ...Object.fromEntries(listFiles(source).map((name) => [name, readFileSync(path.join(source, name))])),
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

/** The committed snapshot, by repository path. */
export function readRelease(root: string): Record<string, Buffer> {
  return Object.fromEntries(
    [SKILL_DIR, LITE_DIR].flatMap((dir) =>
      listFiles(path.join(root, dir)).map((name) => [`${dir}/${name}`, readFileSync(path.join(root, dir, name))]),
    ),
  );
}

export const readRecord = (root: string): ReleaseRecord =>
  JSON.parse(readFileSync(path.join(root, RELEASE_RECORD), "utf8")) as ReleaseRecord;

/** Names that differ between two sets of hashes: changed, added or missing. */
export const differences = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((name) => a[name] !== b[name]).sort();

/** Committed files that aren't the ones released together: a hand edit, a partial refresh or a bad merge. */
export const editedByHand = (root: string): string[] => differences(readRecord(root).files, hashes(readRelease(root)));

/** Everything a release could be built from: all but the snapshot itself and the docs. */
const INPUTS = [".", ":(exclude)skills", ":(exclude)docs"];

/**
 * The commit a release says it was built from, which has to be true: throws unless the working tree is clean and holds
 * exactly the sources of the origin/master commit it is based on. `git`: runs Git in the repository, throws on failure.
 */
export function releaseCommit(git: (...args: string[]) => string): string {
  const dirty = git("status", "--porcelain", "--untracked-files=all", "--", ...INPUTS).trimEnd();
  if (dirty)
    throw new Error(`Commit or remove these changes first; a release is built from committed sources:\n${dirty}`);
  const commit = git("merge-base", "HEAD", "origin/master").trim();
  const own = git("diff", "--name-only", commit, "HEAD", "--", ...INPUTS).trimEnd();
  if (own)
    throw new Error(
      `A release is built from origin/master, and this branch has sources of its own. Merge them first, then release from a new branch:\n${own}`,
    );
  return commit;
}

/**
 * Makes `fresh` the committed snapshot, files and record as one step; the record goes last, so it never vouches for
 * files that aren't there yet. Returns what changed, or undefined if the snapshot is already current. Throws, changing
 * nothing, for a build that wouldn't install and for an edit in `skills/` it would erase.
 */
export function publishRelease(
  root: string,
  fresh: Readonly<Record<string, Buffer>>,
  made: Pick<ReleaseRecord, "commit" | "date">,
  fs?: ReleaseFs,
): string[] | undefined {
  const problems = packageProblems(fresh);
  if (problems.length) throw new Error(`This build would not install or read correctly:\n${problems.join("\n")}`);
  // Copies a killed release left; a listing would take them for published files.
  for (const name of listFiles(path.join(root, "skills")).filter(isStaged)) rmSync(path.join(root, "skills", name));

  const recorded = existsSync(path.join(root, RELEASE_RECORD)) ? readRecord(root).files : undefined;
  const files = hashes(fresh);
  const committed = hashes(readRelease(root));
  const stale = differences(committed, files);
  if (!stale.length && recorded && !differences(recorded, files).length) return undefined;
  // A release killed halfway leaves each file as recorded or as it is now built. Anything else is somebody's edit.
  const edited = recorded ? differences(recorded, committed).filter((name) => committed[name] !== files[name]) : [];
  if (edited.length)
    throw new Error(
      `These files were edited by hand, and a release would erase that:\n${edited.join("\n")}\nMake the change in ${SKILL_SOURCE}/, then put the folder back: git restore --source=origin/master --staged --worktree -- skills/`,
    );

  const changes: Record<string, ReleaseFile | null> = {};
  for (const name of stale) changes[path.join(root, name)] = Object.hasOwn(fresh, name) ? fresh[name] : null;
  changes[path.join(root, RELEASE_RECORD)] = `${JSON.stringify({ ...made, files }, null, 2)}\n`;
  for (const [file, data] of Object.entries(changes)) if (data) mkdirSync(path.dirname(file), { recursive: true });
  applyRelease(changes, fs);
  return stale.map((name) => `${Object.hasOwn(fresh, name) ? "wrote" : "removed"} ${name}`);
}
