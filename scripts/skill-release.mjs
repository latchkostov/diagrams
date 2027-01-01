// The agent skill's committed copy (scripts/skill-build.ts, docs/PARALLEL-WORK.md § Skill release).
//
//   pnpm skill:release             write a fresh build of both plugin folders and their record: one PR of its own
//   pnpm skill:check               say how far the committed copy is behind; fails only if it isn't one whole release
//   pnpm skill:release --out <dir> write a fresh full skill into <dir> (to try it, or for a tool), nothing else
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import console from "node:console";
import { spawnSync } from "node:child_process";
import { runnerImport } from "vite";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const check = args[0] === "--check";
const out = args[0] === "--out" ? args[1] : undefined;
if (args.length !== (out ? 2 : check ? 1 : 0)) {
  console.error("Usage: node scripts/skill-release.mjs [--check | --out <dir>]");
  process.exit(2);
}

const load = async (file) =>
  (await runnerImport(path.join(root, file), { root, configFile: false, logLevel: "error" })).module;
const skill = await load("scripts/skill-build.ts");
const git = (...a) => {
  const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
};

if (out) {
  skill.writeSkill(path.resolve(out), await skill.buildSkill(root));
  console.log(`Fresh skill written to ${path.resolve(out)}`);
  process.exit(0);
}

const { checkRepositoryTextEncoding } = await load("scripts/text-encoding.ts");
checkRepositoryTextEncoding(root);
const recorded = fs.existsSync(path.join(root, skill.RELEASE_RECORD)) ? skill.readRecord(root) : undefined;
const committed = skill.hashes(skill.readRelease(root));
const fresh = await skill.buildRelease(root);
const freshHashes = skill.hashes(fresh);
const stale = skill.differences(committed, freshHashes);

if (check) {
  const edited = recorded ? skill.differences(recorded.files, committed) : Object.keys(committed);
  if (edited.length) {
    console.error(
      `The committed skill isn't one whole release (${edited.join(", ")}). Edit src/ai/skill/files/ instead, and put the folder back: git checkout origin/master -- skills/`,
    );
    process.exit(1);
  }
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(recorded.date)) / 86_400_000));
  const behind = git("rev-list", "--count", `${recorded.commit}..HEAD`);
  const age = `released ${recorded.date} (${days === 1 ? "1 day" : `${days} days`} ago) from ${recorded.commit.slice(0, 8)}${behind ? `, ${behind} commits back` : ""}`;
  if (!stale.length) console.log(`skill: the committed copy matches a fresh build; ${age}.`);
  else {
    const message = `The committed agent skill is behind by ${stale.length} of ${Object.keys(freshHashes).length} files; ${age}. Marketplace users get that copy; the site's /skill/ download is current. Nothing to do in a feature PR: the coordinator runs pnpm skill:release in a PR of its own.`;
    console.log(`${message}\n${stale.map((name) => `  ${name}`).join("\n")}`);
    // A note on the workflow run and a line in its summary, never a failure.
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=Agent skill is behind::${message}`);
    if (process.env.GITHUB_STEP_SUMMARY)
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Agent skill\n\n${message}\n`);
  }
  process.exit(0);
}

if (!stale.length && recorded && !skill.differences(recorded.files, freshHashes).length) {
  console.log("skill:release: the committed copy is already current; nothing to refresh.");
  process.exit(0);
}
const commit = git("merge-base", "HEAD", "origin/master") || git("rev-parse", "HEAD");
const record = { commit, date: new Date().toISOString().slice(0, 10), files: freshHashes };
const writes = Object.fromEntries(
  stale.filter((name) => Object.hasOwn(fresh, name)).map((name) => [path.join(root, name), fresh[name]]),
);
writes[path.join(root, skill.RELEASE_RECORD)] = `${JSON.stringify(record, null, 2)}\n`;
for (const file of Object.keys(writes)) fs.mkdirSync(path.dirname(file), { recursive: true });
// Stage every file first and roll back a failed swap.
const { applyRelease } = await load("scripts/skill-viewer.ts");
applyRelease(writes);
for (const name of stale.filter((file) => !Object.hasOwn(fresh, file))) fs.rmSync(path.join(root, name));
for (const name of stale) console.log(`${Object.hasOwn(fresh, name) ? "wrote" : "removed"} ${name}`);
console.log("Skill released. Commit skills/ on a branch of its own; plugin updates track commits.");
