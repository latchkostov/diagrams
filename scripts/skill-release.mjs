// The agent skill's committed copy (scripts/skill-build.ts, docs/PARALLEL-WORK.md § Skill release).
//
//   pnpm skill:release             replace it with a fresh build of origin/master and a new record: one PR of its own
//   pnpm skill:release --first     the same, where there is no record yet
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
const first = args[0] === "--first";
const out = args[0] === "--out" ? args[1] : undefined;
if (args.length !== (out ? 2 : check || first ? 1 : 0)) {
  console.error("Usage: node scripts/skill-release.mjs [--first | --check | --out <dir>]");
  process.exit(2);
}

const load = async (file, from = root) =>
  (await runnerImport(path.join(from, file), { root: from, configFile: false, logLevel: "error" })).module;
const skill = await load("scripts/skill-build.ts");
if (out) {
  skill.writeSkill(path.resolve(out), await skill.buildSkill(root));
  console.log(`Fresh skill written to ${path.resolve(out)}`);
  process.exit(0);
}

const checkText = async (dir) => (await load("scripts/text-encoding.ts")).checkRepositoryTextEncoding(dir);

try {
  await (check ? checkSnapshot() : release());
} catch (error) {
  console.error(`skill:${check ? "check" : "release"}: ${error.message}`);
  process.exit(1);
}
process.exit(0);

async function checkSnapshot() {
  await checkText(root);
  const recorded = skill.readRecord(root);
  const published = skill.readRelease(root);
  const committed = skill.hashes(published);
  const freshHashes = skill.hashes(skill.withVersions(published, await skill.buildRelease(root)));
  const stale = skill.differences(committed, freshHashes);
  const edited = skill.differences(recorded.files, committed);
  if (edited.length)
    throw new Error(
      `The committed skill isn't one whole release (${edited.join(", ")}). Edit src/ai/skill/files/ instead, and put the folder back: git restore --source=origin/master --staged --worktree -- skills`,
    );
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(recorded.date)) / 86_400_000));
  // Nothing in a shallow checkout, which doesn't have the commit.
  const behind = spawnSync("git", ["rev-list", "--count", `${recorded.commit}..HEAD`], {
    cwd: root,
    encoding: "utf8",
  }).stdout.trim();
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
}

/** The commit's own scripts build it, from its own files. */
async function release() {
  const build = async (source) => {
    await checkText(source);
    return (await load("scripts/skill-build.ts", source)).buildRelease(source);
  };
  const changed = await skill.release(root, build, { first });
  if (!changed.length) return console.log("skill:release: the committed copy is already current; nothing to refresh.");
  for (const name of changed) console.log(`changed ${name}`);
  console.log(
    "Skill released. Commit skills/ on a branch of its own. Each plugin that changed has a new version in plugin.json, so existing installs take it too once it is merged.",
  );
}
