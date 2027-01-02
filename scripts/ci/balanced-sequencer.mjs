// Vitest's own --shard deals files out by a hash of their path, so one shard took twice as long as another. With
// BALANCED_SHARDS=1 (CI's unit and heavy jobs) the same file list is dealt out by measured time instead, longest
// first, each file to the shard with the least work. Vitest still finds the files, so none can be left out.
//
// Seconds per file come from tests/unit-timings.json; loading a file costs about two more, which is all that files
// missing there count for. Refresh from the job
// logs of representative runs, averaged per file:
//   gh run view --log --job <job id> > <dir>/<name>.log    (each "Unit coverage" and "Heavy tests" job)
//   node scripts/ci/balanced-sequencer.mjs --update <dir>/*.log
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";
import { BaseSequencer } from "vitest/node";

const TIMINGS = fileURLToPath(new URL("../../tests/unit-timings.json", import.meta.url));

/** The files of one shard (one-based). Ties go to the lower shard, so every job computes the same split. */
export function balancedShard(files, index, count, seconds) {
  const shards = Array.from({ length: count }, () => ({ files: [], load: 0 }));
  const weight = (file) => (seconds[file] ?? 0) + 2;
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1))) {
    const least = shards.reduce((min, shard) => (shard.load < min.load ? shard : min));
    least.files.push(file);
    least.load += weight(file);
  }
  return shards[index - 1].files;
}

/** Seconds per test file from Vitest's default report ("✓ unit src/a.test.ts (3 tests) 1234ms"). */
export function timingsFromLog(text) {
  const seconds = {};
  // `gh run view --log` escapes ESC to `^[` when redirected, so strip both real and caret-escaped ANSI codes.
  const plain = text.replace(new RegExp(`(?:${String.fromCharCode(27)}|\\^\\[)\\[[0-9;]*m`, "g"), "");
  for (const [, file, ms] of plain.matchAll(/✓\s+(?:unit|heavy)\s+(\S+\.test\.tsx?) \([^)]*\) (\d+)\s?ms/g))
    seconds[file] = Math.round(Number(ms) / 1000);
  return seconds;
}

export default class BalancedSequencer extends BaseSequencer {
  async shard(specifications) {
    const { root, shard } = this.ctx.config;
    const name = (spec) => relative(root, spec.moduleId).replaceAll("\\", "/");
    const seconds = existsSync(TIMINGS) ? JSON.parse(readFileSync(TIMINGS, "utf8")).seconds : {};
    const mine = new Set(balancedShard(specifications.map(name), shard.index, shard.count, seconds));
    return specifications.filter((spec) => mine.has(name(spec)));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === "--update") {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const existing = existsSync(TIMINGS) ? JSON.parse(readFileSync(TIMINGS, "utf8")).seconds : {};
  const all = {};
  for (const log of process.argv.slice(3))
    for (const [file, s] of Object.entries(timingsFromLog(readFileSync(log, "utf8")))) (all[file] ??= []).push(s);
  const merged = {};
  // Keep measured timings for files that still exist but run in another step (e.g. caching.noop).
  for (const [file, s] of Object.entries(existing))
    if (!(file in all) && existsSync(resolve(root, file)) && s >= 2) merged[file] = s;
  for (const [file, runs] of Object.entries(all)) {
    const avg = Math.round((runs.reduce((a, b) => a + b, 0) / runs.length) * 10) / 10;
    if (avg >= 2) merged[file] = avg;
  }
  const seconds = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => (a < b ? -1 : 1)));
  const about =
    "Seconds per unit and heavy test file on CI (two or more), for scripts/ci/balanced-sequencer.mjs. Regenerate, don't hand-edit.";
  writeFileSync(TIMINGS, JSON.stringify({ about, seconds }, null, 2) + "\n");
}
