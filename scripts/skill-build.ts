// Puts the agent skill together and looks after its committed copy (docs/PARALLEL-WORK.md § Skill release).
//
// People edit the sources (src/ai/skill/files/, and the app code the generated files come from). The published
// folders, skills/livediagrams-full/ and skills/livediagrams/, are snapshots: marketplace installs run straight from
// git, so they stay committed, but only `pnpm skill:release` writes them, always as a whole, and skills/released.json
// records which commit they were made from and every file's hash. So a snapshot may be old, never half new: a script
// in it always runs with the validator, the injection, the viewer and the docs it was released with.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildViewerTemplate } from "./interactive-viewer";
import { generateSkillFiles } from "./skill-gen";
import { generateLiteFiles, LITE_DIR } from "./skill-lite";
import { releasedFiles, SKILL_DIR, SKILL_SOURCE, type ReleaseFile } from "./skill-viewer";

export const RELEASE_RECORD = "skills/released.json";

export interface ReleaseRecord {
  /** The commit of origin/master the snapshot was made on top of. */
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
