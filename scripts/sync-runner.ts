// `pnpm sync`: rebase onto origin/master, settling the conflicts a tool can settle (docs/PARALLEL-WORK.md § Sync).
//
// It must never lose work, so: the old head is saved first, every change it makes is a commit of its own, and it stops
// before writing over anything that isn't committed.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import {
  classifyConflict,
  isGeneratedSkillFile,
  mergeEnglish,
  mergeMessages,
  PUBLISHED,
  type GeneratedPolicy,
} from "./sync-lib";

/** Read the policy from the current checkout, never the module loader's pre-rebase cache. */
export function loadPolicy(root: string): GeneratedPolicy {
  return JSON.parse(readFileSync(path.join(root, "scripts/generated-files.json"), "utf8")) as GeneratedPolicy;
}

type Result = { status: number | null; stdout: string; stderr: string };
export type Run = (command: string, args: string[]) => Result;

const lines = (files: readonly string[]) => files.map((file) => `  ${file}`).join("\n");

export async function sync(root: string, run: Run, log: (text: string) => void, continuing = false): Promise<void> {
  const git = (...args: string[]) => run("git", args);
  const checked = (result: Result) => {
    if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Command failed");
    return result.stdout;
  };
  const read = (...args: string[]) => checked(git(...args)).trim();
  const list = (...args: string[]) =>
    checked(git(...args))
      .split("\0")
      .filter(Boolean);
  const gitPath = (name: string) => path.resolve(root, read("rev-parse", "--git-path", name));
  const active = () => ["rebase-merge", "rebase-apply"].some((name) => existsSync(gitPath(name)));
  const conflicts = () => list("diff", "--name-only", "--diff-filter=U", "-z");

  const onDisk = (name: string) => lstatSync(path.join(root, name), { throwIfNoEntry: false });
  /** Every folder a path is in, and the path itself. */
  const steps = (file: string) => file.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"));

  /** Stops if work that isn't committed is in the way of writing `files`: Git itself overwrites ignored files. */
  const refuseToOverwrite = (files: readonly string[]) => {
    const tags = new Map(list("ls-files", "-v", "-z").map((line) => [line.slice(2), line[0]]));
    // Lower case is assume-unchanged and S is skip-worktree: Git wouldn't say whether those were edited.
    const vouchedFor = (name: string) => /[A-RT-Z]/.test(tags.get(name) ?? "");
    const inTheWay = files.flatMap(steps).filter((name) => {
      const found = onDisk(name);
      return found && !found.isDirectory() && !vouchedFor(name);
    });
    // A file that replaces a folder takes what Git doesn't track in there with it.
    const folders = files.filter((file) => onDisk(file)?.isDirectory()).map((file) => `:(literal)${file}`);
    const inside = folders.length ? list("ls-files", "--others", "-z", "--", ...folders) : [];
    const blocked = [...new Set([...list("diff", "--name-only", "-z"), ...inTheWay, ...inside])];
    if (blocked.length)
      throw new Error(
        `Sync would overwrite these files, and they aren't committed or staged, or are marked assume-unchanged or skip-worktree:\n${lines(blocked)}\nMove them away, git add them or clear the mark, then run the same command again.`,
      );
  };
  /** Every path that replaying `head` onto `onto` can write. */
  const replayed = (onto: string, head: string) => {
    const base = read("merge-base", onto, head);
    return [
      ...list("diff", "--name-only", "--no-renames", "-z", base, onto),
      ...list("log", "--name-only", "--no-renames", "--format=", "-z", `${base}..${head}`),
    ];
  };
  /**
   * The branch's changes to the published skill, which isn't a branch's to change. Older branches committed fresh
   * copies of the generated files: those can go, and are returned. Anything else stops the sync.
   */
  const publishedCopies = (base: string) => {
    // ":100644 100644 <old> <new> M", then the path.
    const raw = list("diff", "--raw", "--no-renames", "-z", base, "HEAD", "--", PUBLISHED);
    const copies: string[] = [];
    const others: string[] = [];
    for (let i = 0; i < raw.length; i += 2) {
      const [before, after, , , status] = raw[i].slice(1).split(" ");
      const ordinary = status === "M" && before === after && isGeneratedSkillFile(raw[i + 1]);
      if (ordinary) copies.push(raw[i + 1]);
      else others.push(`${status} ${raw[i + 1]}`);
    }
    if (others.length)
      throw new Error(
        `Only pnpm skill:release changes ${PUBLISHED}/, and this branch does too (A added, D deleted, M changed, T type):\n${lines(others)}\nMake the change in src/ai/skill/files/ instead, put the folder back with\n  git restore --source=${base} --staged --worktree -- ${PUBLISHED}\ncommit, and run pnpm sync again. A release branch isn't synced: release again from a new branch on origin/master.`,
      );
    return copies;
  };

  if (continuing !== active())
    throw new Error(
      continuing
        ? "No rebase to continue."
        : "Rebase in progress. Resolve conflicts, then pnpm sync --continue (or git rebase --abort).",
    );
  let result: Result;
  const proceed = () => git("-c", "core.editor=true", "rebase", "--continue");
  const resolveThese = (files: readonly string[]) =>
    new Error(
      `Resolve these conflicts, git add each resolved file, then pnpm sync --continue:\n${lines(files)}\nSync only joins the messages golden by key; it never resolves other parity goldens. Run pnpm parity:update and review any intended output changes. Abort with git rebase --abort.`,
    );
  if (continuing) {
    // Whatever is still in conflict may hold half an answer: sync only settles what its own rebase just wrote.
    const open = conflicts();
    if (open.length) throw resolveThese(open);
    const state = (name: string) =>
      readFileSync(
        path.join(gitPath(existsSync(gitPath("rebase-merge")) ? "rebase-merge" : "rebase-apply"), name),
        "utf8",
      );
    refuseToOverwrite(replayed(state("onto").trim(), state("orig-head").trim()));
    result = proceed();
  } else {
    if (read("status", "--porcelain", "--untracked-files=normal"))
      throw new Error("Commit your changes before pnpm sync.");
    const branch = read("branch", "--show-current");
    if (!branch) throw new Error("Check out a branch before pnpm sync.");
    checked(git("fetch", "origin"));
    publishedCopies(read("merge-base", "origin/master", "HEAD"));
    refuseToOverwrite(replayed("origin/master", "HEAD"));
    // The ref's log keeps earlier saves. Encoded to one level, so that saving "a" never blocks saving "a/b".
    const head = read("rev-parse", "HEAD");
    const backup = `refs/sync-backup/${encodeURIComponent(branch)}`;
    checked(git("update-ref", "--create-reflog", "-m", `sync ${branch}`, backup, head));
    log(`Saved this branch as ${backup}. To undo the finished sync: git reset --keep ${head.slice(0, 12)}`);
    // Git signs when it is configured to (commit.gpgsign), and nothing here asks for more.
    result = git("rebase", "--merge", "origin/master");
  }

  while (result.status !== 0) {
    // A signing/exec/locking failure is not a merge conflict. Never retry it in a loop.
    if (!active() || !conflicts().length) checked(result);
    const generated = loadPolicy(root);
    for (const file of conflicts()) {
      const kind = classifyConflict(file, generated);
      if (kind === "manual" || kind === "golden") continue;
      if (kind === "generated") {
        // Rebase stage 2 is the new upstream.
        if (git("cat-file", "-e", `:2:${file}`).status === 0) {
          checked(git("checkout", "--ours", "--", file));
          checked(git("add", "--", file));
        } else checked(git("rm", "--quiet", "--", file));
        log(`took master's: ${file}`);
        continue;
      }
      try {
        const [base, upstream, own] = [1, 2, 3].map((stage) => checked(git("show", `:${stage}:${file}`)));
        const merged =
          kind === "messages"
            ? mergeMessages(base, upstream, own)
            : await format(mergeEnglish(base, upstream, own), {
                // The repository's own style, so only the merged lines change.
                ...(await resolveConfig(path.join(root, file))),
                parser: "typescript",
              });
        writeFileSync(path.join(root, file), merged);
        checked(git("add", "--", file));
        log(`merged: ${file}`);
      } catch (error) {
        log(`${file}: ${String(error)}`);
      }
    }
    const remaining = conflicts();
    if (remaining.length) throw resolveThese(remaining);
    result = proceed();
  }

  // Everything is committed now. What sync changes goes into one more commit, never into the branch's own.
  const copies = publishedCopies(read("rev-parse", "origin/master"));
  const { files } = loadPolicy(root);
  const links = [...new Set(files.flatMap(steps))].filter((name) => onDisk(name)?.isSymbolicLink());
  if (links.length)
    throw new Error(`Regeneration would write through these links; commit ordinary files instead:\n${lines(links)}`);
  refuseToOverwrite([...files, ...copies]);
  if (copies.length) {
    checked(git("restore", "--source=origin/master", "--staged", "--worktree", "--", ...copies));
    log(`Dropping this branch's copies of generated skill files:\n${lines(copies)}`);
  }
  checked(run("pnpm", ["regen"]));
  // Explicit allowlist; never stage another source file, a user's edit or parity output.
  for (const file of files) if (existsSync(path.join(root, file))) checked(git("add", "--", file));
  const refreshed = list("diff", "--cached", "--name-only", "-z");
  if (refreshed.length) {
    checked(git("commit", "-m", "Regenerate derived artifacts after sync"));
    log(`Committed, on top of the branch:\n${lines(refreshed)}`);
  }
  log(
    "Synced with origin/master; generated artifacts refreshed. Run pnpm i18n check, pnpm skill:check, pnpm test and pnpm parity. Review output changes; sync never records parity goldens.",
  );
}

/** Windows launches the fixed pnpm command through cmd.exe; Git never goes through a shell. */
export function invocation(command: string, args: string[], platform: string = process.platform) {
  if (command !== "pnpm" || platform !== "win32") return { command, args };
  if (args.length !== 1 || args[0] !== "regen") throw new Error("Only the fixed pnpm regen command is supported");
  return { command: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", "pnpm regen"] };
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
