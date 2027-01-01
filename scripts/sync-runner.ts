import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import {
  classifyConflict,
  mergeEnglish,
  mergeMessages,
  RELEASE_RECORD,
  RELEASED_DIR,
  skillSource,
  withoutGeneratedRegions,
  type GeneratedPolicy,
} from "./sync-lib";

/** Read the policy from the current checkout, never the module loader's pre-rebase cache. */
export function loadPolicy(root: string): GeneratedPolicy {
  return JSON.parse(readFileSync(path.join(root, "scripts/generated-files.json"), "utf8")) as GeneratedPolicy;
}

type Result = { status: number | null; stdout: string; stderr: string };
export type Run = (command: string, args: string[]) => Result;

export function sync(root: string, run: Run, log: (text: string) => void, continuing = false): Promise<void> {
  const git = (...args: string[]) => run("git", args);
  const checked = (result: Result) => {
    if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Command failed");
    return result.stdout;
  };
  const active = () =>
    ["rebase-merge", "rebase-apply"].some((name) =>
      existsSync(path.resolve(root, checked(git("rev-parse", "--git-path", name)).trim())),
    );
  const conflicts = () =>
    checked(git("diff", "--name-only", "--diff-filter=U", "-z"))
      .split("\0")
      .filter(Boolean);
  const regenerate = (generated: GeneratedPolicy) => {
    checked(run("pnpm", ["regen"]));
    // Explicit allowlist; never stage another source file, a user's edit or parity output.
    for (const file of generated.files) if (existsSync(path.join(root, file))) checked(git("add", "--", file));
  };
  /** Three-way text merge of reference prose, generated regions left out. Throws on a real conflict. */
  const mergeProse = (base: string, ours: string, theirs: string) => {
    const temp = mkdtempSync(path.join(tmpdir(), "diagrams-sync-"));
    try {
      const files = [base, ours, theirs].map((text, i) => {
        const name = path.join(temp, `${i}.md`);
        writeFileSync(name, withoutGeneratedRegions(text));
        return name;
      });
      return checked(git("merge-file", "-p", files[1], files[0], files[2]));
    } finally {
      rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  };
  /** The hand-written source of a published skill file, when it has one. */
  const sourceOf = (file: string) => {
    const source = skillSource(file);
    return source && existsSync(path.join(root, source)) ? source : undefined;
  };
  /**
   * The published skill is master's: a branch's edits to hand-written files move to their sources, and the rest goes
   * back. A release branch (it changes the record) takes a new release instead.
   */
  const settleReleased = () => {
    const changed = checked(
      git("diff", "--name-only", "--no-renames", "-z", "origin/master", "HEAD", "--", RELEASED_DIR),
    )
      .split("\0")
      .filter(Boolean);
    if (!changed.length) return;
    if (changed.includes(RELEASE_RECORD)) {
      checked(run("pnpm", ["skill:release"]));
      checked(git("add", "--all", "--", RELEASED_DIR));
      log("released the skill again on top of origin/master");
      return;
    }
    const text = (ref: string, file: string) => {
      const shown = git("show", `${ref}:${file}`);
      return shown.status === 0 ? shown.stdout : undefined;
    };
    for (const file of changed) {
      const source = sourceOf(file);
      const before = text("origin/master", file);
      const after = text("HEAD", file);
      if (source && before !== undefined && after !== undefined) {
        const current = readFileSync(path.join(root, source), "utf8");
        let merged: string;
        try {
          merged = mergeProse(before, current, after);
        } catch {
          throw new Error(`Move this branch's edit of ${file} to ${source}, put ${file} back, commit, and sync again.`);
        }
        if (merged !== current) {
          writeFileSync(path.join(root, source), merged);
          checked(git("add", "--", source));
          log(`moved: ${file} -> ${source}`);
        }
      }
      if (before === undefined) checked(git("rm", "--quiet", "--", file));
      else checked(git("checkout", "origin/master", "--", file));
    }
    log(`kept origin/master's ${RELEASED_DIR} (only pnpm skill:release changes it)`);
  };
  return (async () => {
    if (continuing !== active())
      throw new Error(
        continuing
          ? "No rebase to continue."
          : "Rebase in progress. Resolve conflicts, then pnpm sync --continue (or git rebase --abort).",
      );
    if (!continuing) {
      if (checked(git("status", "--porcelain", "--untracked-files=normal")).trim())
        throw new Error("Commit or stash your changes before pnpm sync.");
      if (!checked(git("branch", "--show-current")).trim()) throw new Error("Check out a branch before pnpm sync.");
      checked(git("fetch", "origin"));
    }
    // Git signs when it is configured to (commit.gpgsign), and nothing here asks for more.
    let result = continuing ? { status: 1, stdout: "", stderr: "" } : git("rebase", "origin/master");
    while (result.status !== 0) {
      if (!active()) checked(result);
      const generated = loadPolicy(root);
      for (const file of conflicts()) {
        const kind = classifyConflict(file, generated);
        if (kind === "manual" || kind === "golden") continue;
        if (kind === "generated") {
          const ours = git("show", `:2:${file}`);
          if (ours.status === 0) {
            writeFileSync(path.join(root, file), ours.stdout);
            checked(git("add", "--", file));
          } else checked(git("rm", "--", file));
          log(`regenerate: ${file}`);
          continue;
        }
        if (kind === "released" && !sourceOf(file)) {
          // Binary fonts too, so git copies it. Rebase stage 2 is the new upstream.
          if (git("cat-file", "-e", `:2:${file}`).status === 0) {
            checked(git("checkout", "--ours", "--", file));
            checked(git("add", "--", file));
          } else checked(git("rm", "--quiet", "--", file));
          log(
            file === RELEASE_RECORD
              ? "master has a newer skill release, which replaces this one: run pnpm skill:release again"
              : `kept upstream's: ${file}`,
          );
          continue;
        }
        try {
          const versions = [1, 2, 3].map((stage) => checked(git("show", `:${stage}:${file}`)));
          let merged: string;
          if (kind === "english")
            merged = await format(mergeEnglish(versions[0], versions[1], versions[2]), {
              // The repository's own style, so only the merged lines change.
              ...(await resolveConfig(path.join(root, file))),
              parser: "typescript",
            });
          else if (kind === "messages") merged = mergeMessages(versions[0], versions[1], versions[2]);
          else merged = mergeProse(versions[0], versions[1], versions[2]);
          writeFileSync(path.join(root, file), merged);
          checked(git("add", "--", file));
          log(`merged: ${file}`);
        } catch (error) {
          log(`${file}: ${String(error)}`);
        }
      }
      const remaining = conflicts();
      if (remaining.length)
        throw new Error(
          `Resolve these conflicts, git add each resolved file, then pnpm sync --continue:\n${remaining.map((f) => `  ${f}`).join("\n")}\nSync only joins the messages golden by key; it never resolves other parity goldens. Run pnpm parity:update and review any intended output changes. Abort with git rebase --abort.`,
        );
      regenerate(loadPolicy(root));
      const hasChanges = checked(git("diff", "--cached", "--name-only")).trim();
      result = git("-c", "core.editor=true", "rebase", hasChanges ? "--continue" : "--skip");
      // A signing/exec/locking failure is not a merge conflict. Never retry it in a loop.
      if (result.status !== 0 && !conflicts().length) checked(result);
    }
    settleReleased();
    regenerate(loadPolicy(root));
    const staged = checked(git("diff", "--cached", "--name-only")).trim();
    if (staged) {
      const head = checked(git("rev-parse", "HEAD")).trim();
      const upstream = checked(git("rev-parse", "origin/master")).trim();
      checked(
        head === upstream
          ? git("commit", "-m", "Regenerate derived artifacts after sync")
          : // A commit that only touched the published skill may have nothing left.
            git("commit", "--amend", "--allow-empty", "--no-edit"),
      );
    }
    log(
      "Synced with origin/master; generated artifacts refreshed. Run pnpm i18n check, pnpm skill:check, pnpm test and pnpm parity. Review output changes; sync never records parity goldens.",
    );
  })();
}

/** Windows launches the fixed pnpm commands through cmd.exe; Git never goes through a shell. */
export function invocation(command: string, args: string[], platform: string = process.platform) {
  if (command !== "pnpm" || platform !== "win32") return { command, args };
  if (args.length !== 1 || !["regen", "skill:release"].includes(args[0]))
    throw new Error("Only the fixed pnpm regen and skill:release commands are supported");
  return { command: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", `pnpm ${args[0]}`] };
}

export function gitRunner(root: string): Run {
  return (command, args) => {
    const launch = invocation(command, args);
    const result = spawnSync(launch.command, launch.args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    return { status: result.status, stdout: result.stdout ?? "", stderr: result.error?.message ?? result.stderr ?? "" };
  };
}
