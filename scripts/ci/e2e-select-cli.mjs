// Gathers what scripts/ci/e2e-select.mjs decides on (the change, the nightly map, the timings) and reports the choice.
//   node scripts/ci/e2e-select-cli.mjs ci       for .github/workflows/ci.yml: writes $GITHUB_OUTPUT and the job summary
//   node scripts/ci/e2e-select-cli.mjs          the same choice for this checkout against origin/master, printed
import { execFileSync } from "node:child_process";
import console from "node:console";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expectedSeconds } from "../e2e-shard.mjs";
import { choose, docsOnly, MASTER_SHARDS, MAX_AGE_DAYS, MAX_SHARDS, parseDiff, shardCount } from "./e2e-select.mjs";

const REPO = "latchkostov/diagrams";
const run = (command, args, cwd, quiet = false) =>
  execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 29,
    stdio: ["ignore", "pipe", quiet ? "ignore" : "inherit"],
  });
const list = (text) => text.split("\0").filter(Boolean);

/**
 * The newest map, or why there is none. Only an artifact of this repository's own nightly run on master counts: a
 * fork's run, or a pull request's, can upload a file under any name. It is read as JSON and never run.
 */
export function fetchMap(root, gh = (args) => run("gh", args, root, true), now = Date.now()) {
  const repo = process.env.GH_REPO || REPO;
  try {
    const { id } = JSON.parse(gh(["api", `repos/${repo}`]));
    const { artifacts } = JSON.parse(gh(["api", `repos/${repo}/actions/artifacts?name=e2e-map&per_page=20`]));
    const found = artifacts
      .filter((a) => !a.expired && a.workflow_run?.head_repository_id === id && a.workflow_run.head_branch === "master")
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .find((a) => {
        const made = JSON.parse(gh(["api", `repos/${repo}/actions/runs/${a.workflow_run.id}`]));
        return made.path === ".github/workflows/nightly.yml" && ["schedule", "workflow_dispatch"].includes(made.event);
      });
    if (!found) return { problem: "no nightly run has left a map of which test runs which code" };
    const days = (now - Date.parse(found.created_at)) / 86_400_000;
    if (!(days <= MAX_AGE_DAYS)) return { problem: `the newest map is ${Math.floor(days)} days old` };
    const dir = join(root, "tests/.output/e2e-map-cache", String(found.id));
    const file = join(dir, "e2e-map.json");
    if (!existsSync(file)) {
      mkdirSync(dir, { recursive: true });
      try {
        gh(["run", "download", String(found.workflow_run.id), "--repo", repo, "--name", "e2e-map", "--dir", dir]);
      } catch (error) {
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
    }
    const map = JSON.parse(readFileSync(file, "utf8"));
    if (map.version !== 1 || !/^[0-9a-f]{40}$/.test(map.commit)) return { problem: "the map has an unknown format" };
    return { map };
  } catch (error) {
    return { problem: `the map could not be read (${String(error.message).split("\n")[0]})` };
  }
}

/** The change between `base` and the working tree (a pull request's merge commit in CI), and the map's view of it. */
export function decide(root, base, { full, getMap = fetchMap } = {}) {
  const git = (...args) => run("git", args, root);
  const names = (...filter) => list(git("diff", "--name-only", "-z", "--no-renames", ...filter, base));
  const untracked = list(git("ls-files", "--others", "--exclude-standard", "-z"));
  const changed = full ? [] : [...new Set([...names(), ...untracked])];
  const input = { root, changed, full, seconds: (files) => expectedSeconds(files, root) };
  if (full || !changed.length || docsOnly(changed)) return { ...choose(input), changed };
  let { map, problem } = getMap(root);
  if (map) {
    try {
      git("cat-file", "-e", `${map.commit}^{commit}`);
    } catch {
      try {
        git("fetch", "--quiet", "--depth=1", "origin", map.commit);
      } catch {
        map = undefined;
        problem = "the map's commit could not be fetched";
      }
    }
  }
  if (!map) return { ...choose({ ...input, mapProblem: problem }), changed };
  const code = changed.filter((f) => /^src\/.*\.(?:tsx?|css|json)$/.test(f));
  const show = (commit, file) => {
    try {
      return run("git", ["show", `${commit}:${file}`], root, true);
    } catch {
      return "";
    }
  };
  const diffWith = (to, text) =>
    code.length
      ? parseDiff(
          git("diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", map.commit, ...to, "--", ...code),
        ).map((f) => ({ ...f, text: text(f.path) }))
      : [];
  const diff = [
    ...diffWith([], (f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), "utf8") : "")),
    ...diffWith([base], (f) => show(base, f)),
  ];
  const before = (file) => show(map.commit, file);
  const added = new Set([...names("--diff-filter=A"), ...untracked]);
  return { ...choose({ ...input, map, diff, before, added }), changed, map: map.commit };
}

export function summary(choice) {
  const lines = ["## Browser tests for this change", ""];
  if (choice.scope !== "partial") {
    const said = { full: "Every spec file", none: "None", tested: "None" }[choice.scope];
    return [...lines, `**${said}:** ${choice.reason}.`, ""].join("\n");
  }
  const { specs } = choice;
  lines.push(
    `**${specs.length} of ${choice.of} spec files** (${Math.round(choice.seconds / 60)} min of test time), chosen with the map of ${choice.map?.slice(0, 7)}.`,
    "The whole suite runs after the merge; the label `full-ci` runs it here.",
    "",
    "| Spec file | Why |",
    "| --- | --- |",
    ...specs.map(({ spec, why }) => `| ${spec} | ${why.replaceAll("|", "\\|").replaceAll("`", "'")} |`),
    "",
  );
  return lines.join("\n");
}

/** The workflow's outputs. An unexpected state throws, so the job fails and the gate with it. */
export function outputs(choice, root, most = MAX_SHARDS) {
  const specs = choice.scope === "partial" ? choice.specs.map(({ spec }) => spec) : [];
  if (choice.scope === "partial" && !specs.length) throw new Error("A selection needs at least one spec file");
  if (specs.some((s) => !/^[\w./-]+\.spec\.ts$/.test(s))) throw new Error("Unexpected spec file name");
  const count = choice.scope === "partial" ? shardCount(expectedSeconds(specs, root), specs.length) : most;
  const shards = JSON.stringify(Array.from({ length: count }, (_, i) => i + 1));
  return { scope: choice.scope, specs: specs.join(" "), shards };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  if (process.argv[2] === "ci") {
    const { EVENT, PASSED, FULL_LABEL, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
    const full =
      EVENT !== "pull_request"
        ? "every push runs the whole suite"
        : FULL_LABEL === "true"
          ? "the label full-ci"
          : undefined;
    const choice =
      PASSED === "true"
        ? { scope: "tested", reason: "exactly this tree already passed the whole suite" }
        : decide(root, "HEAD^1", { full });
    const out = outputs(choice, root, EVENT === "pull_request" ? MAX_SHARDS : MASTER_SHARDS);
    appendFileSync(
      GITHUB_OUTPUT,
      Object.entries(out)
        .map(([k, v]) => `${k}=${v}\n`)
        .join(""),
    );
    appendFileSync(GITHUB_STEP_SUMMARY, summary(choice));
    console.log(summary(choice));
  } else {
    const base = run("git", ["merge-base", "HEAD", "origin/master"], root).trim();
    console.log(summary(decide(root, base)));
  }
}
