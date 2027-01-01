#!/usr/bin/env node
// Historical overlap between neighbouring commits of master (docs/PARALLEL-WORK.md): replays each commit onto its
// predecessor's parent with a plain `git merge-tree`, as GitHub merges, without local merge drivers. It stands in for
// conflicts between open PRs; it doesn't count real ones.
//
//   node scripts/merge-conflicts.mjs [count=110] [--ref origin/master] [--without <path prefix>]...
//
// --without ignores conflicts under a prefix. An optimistic estimate of removing that cause: the same edits, made
// somewhere else, could conflict there.
import { execFile } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const args = process.argv.slice(2);
const without = [];
let ref = "origin/master";
let count = 110;
while (args.length) {
  const arg = args.shift();
  if (arg === "--ref") ref = args.shift() ?? ref;
  else if (arg === "--without") without.push(args.shift() ?? "");
  else if (/^\d+$/.test(arg)) count = Number(arg);
  else throw new Error(`Unknown argument ${arg}`);
}
const git = async (...a) => {
  try {
    return (await exec("git", a, { maxBuffer: 1 << 28 })).stdout;
  } catch (error) {
    // merge-tree exits 1 for a conflict, and still lists the files.
    if (a[0] === "merge-tree" && error.code === 1) return error.stdout;
    throw error;
  }
};

const commits = (await git("log", "--first-parent", "--format=%H", `-${count}`, ref)).trim().split("\n");
const files = new Map();
let conflicting = 0;
const next = commits.slice(0, -1).entries();
async function worker() {
  for (const [i, commit] of next) {
    const before = commits[i + 1];
    // Both PRs open from `before`'s parent: `before` itself, and `commit`'s change replayed there.
    const args = ["--write-tree", "--name-only", "--no-messages", "-z", `--merge-base=${before}`, `${before}^`, commit];
    const [, ...names] = (await git("merge-tree", ...args)).split("\0").filter(Boolean);
    const left = [...new Set(names)].filter((name) => !without.some((prefix) => name.startsWith(prefix)));
    if (left.length) conflicting++;
    for (const name of left) files.set(name, (files.get(name) ?? 0) + 1);
  }
}
await Promise.all([worker(), worker()]);
console.log(
  `Historical overlap: ${conflicting} of ${commits.length - 1} neighbouring commits conflict${without.length ? ` (optimistic estimate, ignoring ${without.join(", ")})` : ""}`,
);
for (const [name, n] of [...files].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 25))
  console.log(`${String(n).padStart(4)}  ${name}`);
