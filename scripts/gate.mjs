#!/usr/bin/env node
import process from "node:process";
import os from "node:os";
import console from "node:console";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { CATEGORIES, options, canStamp, checkTree, gitFiles, workerCount, resourceRequest } from "./gate/logic.mjs";
import { acquireBudget } from "./gate/budget.mjs";
import { git, cancelCommands } from "./gate/commands.mjs";
import { doctor, setup } from "./gate/doctor.mjs";
import { printSummary, runSteps } from "./gate/run.mjs";
import { linuxRun } from "./gate/linux.mjs";
import { expectedSeconds } from "./e2e-shard.mjs";
import { CORE, isSpec } from "./ci/e2e-select.mjs";
import { decide, summary as selectionSummary } from "./ci/e2e-select-cli.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/**
 * Quick without spec files makes the same choice as a pull request (scripts/ci/e2e-select.mjs). Most changes here reach
 * most of five hours of tests, so one machine runs the front of the list, the changed specs and then the closest ones,
 * for about ten minutes on two workers, and says how much it leaves to CI.
 */
const LOCAL_SECONDS = 20 * 60;
export function quickSpecs(choice) {
  if (choice.scope === "partial") {
    let left = LOCAL_SECONDS;
    const here = choice.specs.filter(({ spec }) => {
      left -= expectedSeconds([spec]);
      return left > 0 || choice.changed.includes(`tests/e2e/${spec}`);
    });
    if (here.length < choice.specs.length)
      console.warn(
        `WARNING: running the ${here.length} closest of these ${choice.specs.length} spec files; CI runs them all.`,
      );
    return here.map(({ spec }) => `tests/e2e/${spec}`);
  }
  if (choice.scope === "none") return [];
  console.warn(
    `WARNING: CI will run every browser test (${choice.reason}). Here only the changed specs and the fixed set run.`,
  );
  return [...new Set([...choice.changed.filter(isSpec), ...CORE.map((spec) => `tests/e2e/${spec}`)])];
}

/** Orchestrate the real gate; injectable host/command boundaries keep stamp tests isolated. */
export async function runGate(config, dependencies = {}, signal) {
  const {
    root: cwd = root,
    git: readGit = git,
    acquireBudget: reserve = acquireBudget,
    doctor: diagnose = doctor,
    runSteps: run = runSteps,
    linuxRun: linux = linuxRun,
    decide: chooseTests = decide,
    stampDir,
  } = dependencies;
  let release;
  try {
    const root = cwd;
    const common = realpathSync(resolve(root, await readGit(["rev-parse", "--git-common-dir"], root)));
    const capacity = workerCount(os.availableParallelism(), os.totalmem());
    const resources = resourceRequest(config, capacity);
    config = { ...config, workers: resources.workers, ...(config.linux ? { cpus: resources.cpus } : {}) };
    release = await reserve(
      join(os.tmpdir(), "livediagrams-gate-budget-v1"),
      {
        capacity,
        slots: resources.slots,
        ports: config.ports,
        worktree: root,
        branch: (await readGit(["branch", "--show-current"], root)) || "(detached HEAD)",
        command: `pnpm gate ${process.argv.slice(2).join(" ")}`,
      },
      { waiting: (message) => console.log(message), maxWait: config.maxWait, signal },
    );
    config.ports = release.ports;
    console.log(`Gate budget: ${resources.slots}/${capacity} workers/CPUs; ${config.workers} test workers`);
    const started = performance.now();
    const sha = await readGit(["rev-parse", "HEAD"], root);
    const stamp = join(stampDir ?? join(common, "verified"), sha);
    if (config.command === "full") {
      rmSync(stamp, { force: true });
      checkTree(await readGit(["status", "--porcelain", "--untracked-files=normal"], root), sha);
    }
    if (!config.docker)
      console.warn(
        "WARNING: --no-docker skips self-host image smoke and browser parity. NO VERIFIED STAMP will be written.",
      );
    if (!(await diagnose(root, config)))
      throw new Error("Doctor failed. Run pnpm gate setup or follow the fixes above.");
    console.log(`Ports: ${config.ports}–${config.ports + 4}`);
    let changed = [];
    if (config.command === "quick") {
      const base = await readGit(["merge-base", "HEAD", "origin/master"], root);
      const behind = Number(await readGit(["rev-list", "--count", "HEAD..origin/master"], root));
      if (behind)
        console.warn(`WARNING: branch is behind origin/master by ${behind} commits; run pnpm sync before pushing.`);
      changed = gitFiles(await readGit(["diff", "--name-only", "-z", "--diff-filter=ACMR", base], root));
      changed.push(...gitFiles(await readGit(["ls-files", "--others", "--exclude-standard", "-z"], root)));
      console.log(`Related files: ${changed.join(", ") || "none"}`);
      if (!config.specs.length && (!config.only.length || config.only.includes("e2e")) && changed.length) {
        const choice = chooseTests(root, base);
        console.log(selectionSummary(choice));
        // A deleted spec is in the change, but can't run.
        config = { ...config, e2e: quickSpecs({ ...choice, changed }) };
      }
    }
    const out = join(root, "tests/.output/g");
    mkdirSync(out, { recursive: true });
    const directory = mkdtempSync(join(out, "r"));
    console.log(`HEAD: ${sha}\nReports: ${directory}`);
    // Docker smoke runs on the host, including for Linux gates: no daemon socket or nested Docker in CI's browser image.
    const hostDocker =
      config.linux &&
      config.docker &&
      (config.only.includes("docker") || (!config.only.length && config.command === "full"));
    const dockerSummary = hostDocker
      ? await run(root, { ...config, only: ["docker"] }, changed, join(directory, "host-docker"))
      : undefined;
    const dockerOnly = hostDocker && config.only.length === 1;
    const summary = dockerOnly
      ? { rows: [], reports: [], failures: 0, seconds: 0 }
      : config.linux
        ? await linux(
            root,
            hostDocker
              ? { ...config, only: (config.only.length ? config.only : CATEGORIES).filter((name) => name !== "docker") }
              : config,
            changed,
            directory,
            sha,
          )
        : await run(root, config, changed, directory);
    if (dockerSummary) {
      summary.rows.unshift(...dockerSummary.rows);
      summary.failures += dockerSummary.failures;
    }
    try {
      if (config.command === "full")
        checkTree(
          await readGit(["status", "--porcelain", "--untracked-files=normal"], root),
          sha,
          await readGit(["rev-parse", "HEAD"], root),
        );
    } catch (error) {
      summary.failures++;
      console.error(error.message);
    }
    summary.totalSeconds = (performance.now() - started) / 1000;
    writeFileSync(join(directory, "summary.json"), JSON.stringify(summary, null, 2));
    const line = printSummary(sha, summary);
    writeFileSync(join(directory, "summary.txt"), line + "\n");
    if (!summary.failures && canStamp(config)) {
      mkdirSync(dirname(stamp), { recursive: true });
      writeFileSync(stamp, `${line}\n${readFileSync(join(directory, "summary.json"), "utf8")}\n`);
      console.log(`Verified ${sha}. Stamp: ${stamp}`);
    } else console.log("No verification stamp (failed, subset or quick run).");
    return summary.failures ? 1 : 0;
  } finally {
    await release?.();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const abort = new globalThis.AbortController();
  const interrupt = () => {
    abort.abort(new Error("Gate interrupted"));
    console.error("Gate interrupted; stopping its commands and servers…");
    void cancelCommands();
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    const config = options(process.argv.slice(2));
    process.exitCode =
      config.command === "doctor" || config.command === "setup"
        ? (await (config.command === "setup" ? setup : doctor)(root, config))
          ? 0
          : 1
        : await runGate(config, {}, abort.signal);
  } catch (error) {
    console.error(`gate: ${error.message}`);
    process.exitCode = error.exitCode ?? 1;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}
