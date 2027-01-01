import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classifyConflict, mergeEnglish, mergeMessages } from "../../scripts/sync-lib";
import generated from "../../scripts/generated-files.json";
import { gitRunner, invocation, sync, type Run } from "../../scripts/sync-runner";

const en = (entries: Record<string, string>) => `const en = ${JSON.stringify(entries)} as const;\nexport default en;\n`;

type Files = Record<string, string | null>;
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/**
 * A real repository with a branch, one commit per entry of `branch`, and an origin/master with one commit of its own;
 * only the network and regeneration are replaced. `null` deletes a file.
 */
function repository(
  base: Files,
  upstream: Files,
  branch: Files | Files[],
  regenerate: (root: string) => void = () => {},
) {
  const root = mkdtempSync(join(tmpdir(), "diagrams-sync-"));
  roots.push(root);
  const execute = gitRunner(root);
  const git = (...args: string[]) => {
    const result = execute("git", args);
    if (result.status !== 0) throw new Error(result.stderr || result.stdout);
    return result.stdout;
  };
  const write = (files: Files) => {
    for (const [name, text] of Object.entries(files)) {
      if (text === null) {
        rmSync(join(root, name));
        continue;
      }
      mkdirSync(join(root, name, ".."), { recursive: true });
      writeFileSync(join(root, name), text, "utf8");
    }
  };
  const commit = (files: Files) => {
    write(files);
    git("add", "--all");
    git("commit", "--quiet", "-m", "fixture");
  };
  git("init", "--quiet", "-b", "feature");
  writeFileSync(
    join(root, ".git/config"),
    "[user]\nname = Sync test\nemail = sync@example.invalid\n[commit]\ngpgsign = false\n[core]\nautocrlf = false\n",
    { flag: "a" },
  );
  commit({ "scripts/generated-files.json": JSON.stringify(generated), ...base });
  git("checkout", "--quiet", "-b", "upstream");
  commit(upstream);
  git("update-ref", "refs/remotes/origin/master", "HEAD");
  git("checkout", "--quiet", "feature");
  for (const files of [branch].flat()) commit(files);
  const head = git("rev-parse", "HEAD").trim();
  const calls: string[][] = [];
  const run: Run = (command, args) => {
    calls.push([command, ...args]);
    if (command === "pnpm") regenerate(root);
    if (command === "pnpm" || args[0] === "fetch") return { status: 0, stdout: "", stderr: "" };
    return execute(command, args);
  };
  const log: string[] = [];
  return {
    root,
    git,
    write,
    commit,
    head,
    calls,
    log,
    read: (name: string) => readFileSync(join(root, name), "utf8"),
    /** The error's text, or "" when it finishes. */
    sync: (continuing = false) =>
      sync(root, run, (line) => log.push(line), continuing).then(
        () => "",
        (error: unknown) => String(error),
      ),
  };
}

describe("sync conflict classification", () => {
  it("only regenerates explicit outputs, preserving handwritten docs, translations, sources and goldens", () => {
    for (const file of [
      "vercel.json",
      "skills/livediagrams-full/scripts/lib/app.mjs",
      "skills/livediagrams-full/scripts/lib/viewer-12.js",
      "skills/livediagrams/SKILL.md",
    ])
      expect(classifyConflict(file, generated)).toBe("generated");
    expect(classifyConflict("tests/parity/goldens/node/i18n/catalogs.json", generated)).toBe("messages");
    expect(classifyConflict("src/i18n/en.ts", generated)).toBe("english");
    expect(classifyConflict("tests/parity/goldens/node/skill.json", generated)).toBe("golden");
    for (const file of [
      "skills/released.json",
      "skills/livediagrams-full/SKILL.md",
      "skills/livediagrams/notes.md",
      "src/ai/skill/files/SKILL.md",
      "src/ai/skill/files/reference/format.md",
      "src/i18n/locales/de.json",
      "src/i18n/en/collab.ts",
      "deploy/self-host/README.md",
      ".claude-plugin/marketplace.json",
      "src/canvas/CanvasView.tsx",
    ])
      expect(classifyConflict(file, generated)).toBe("manual");
  });

  it("keeps the empty region list that syncs from before the skill release read after their rebase", () => {
    expect(generated.regions).toEqual([]);
  });
});

describe("English three-way union", () => {
  it("keeps both additions, matching edits, and deletions, preserving surrounding source", () => {
    const merged = mergeEnglish(
      en({ old: "Old", edit: "Before", remove: "Remove" }),
      en({ old: "Old", edit: "After", first: "First" }),
      en({ old: "Old", edit: "After", remove: "Remove", second: "Second" }),
    );
    expect(merged).toContain('"first":"First"');
    expect(merged).toContain('"second":"Second"');
    expect(merged).toContain('"edit":"After"');
    expect(merged).not.toContain('"remove"');
    expect(merged).toContain("export default en");
  });

  it("keeps each branch's addition beside the key it followed, not at the end of the file", () => {
    const merged = mergeEnglish(
      en({ "a.one": "1", "b.one": "1", "c.one": "1" }),
      en({ "a.one": "1", "a.up": "2", "b.one": "1", "c.one": "1" }),
      en({ "a.first": "3", "a.one": "1", "a.down": "3", "b.one": "1", "b.down": "3", "c.one": "1" }),
    );
    expect([...merged.matchAll(/"(\w\.\w+)":/g)].map((m) => m[1])).toEqual([
      "a.first",
      "a.one",
      "a.down",
      "a.up",
      "b.one",
      "b.down",
      "c.one",
    ]);
  });

  it("changes only the merged lines: comments and the blank lines between groups stay", () => {
    const text = (extra = "") =>
      `const en = {\n  "a.one": "1",\n${extra}\n  // The second group.\n  "b.one": "1",\n} as const;\n`;
    const indent = (merged: string) => merged.replace(/^(?=["/])/gm, "  ").replace(/\n\n(?=\} as const)/, "\n");
    expect(indent(mergeEnglish(text(), text('  "a.up": "2",\n'), text()))).toBe(text('  "a.up": "2",\n'));
  });

  it("never picks a winner for conflicting translations or deletion versus edit", () => {
    expect(() => mergeEnglish(en({ same: "Base" }), en({ same: "Master" }), en({ same: "Branch" }))).toThrow(/same/);
    expect(() => mergeEnglish(en({ same: "Base" }), en({}), en({ same: "Branch" }))).toThrow(/same/);
    expect(() => mergeEnglish(en({}), en({ same: "Master" }), en({ same: "Branch" }))).toThrow(/same/);
    expect(() => mergeEnglish(en({}), 'const en = { "x": "a", "x": "b" }', en({}))).toThrow(/Duplicate/);
    expect(() => mergeEnglish(en({}), "const en = { ...other }", en({}))).toThrow(/string/);
    expect(() => mergeEnglish(en({}), "const en = {", en({}))).toThrow(/syntax/);
  });
});

describe("messages golden union", () => {
  const golden = (entries: Record<string, string>) => `${JSON.stringify(entries, null, 2)}\n`;
  it("joins both branches' lines in key order, and never picks between two records of one message", () => {
    const base = { "a.old": "1", "c.edit": "1", "d.gone": "1" };
    expect(
      mergeMessages(
        golden(base),
        golden({ ...base, "b.up": "2", "c.edit": "2" }),
        golden({ "a.old": "1", "b.down": "3", "c.edit": "1" }),
      ),
    ).toBe(golden({ "a.old": "1", "b.down": "3", "b.up": "2", "c.edit": "2" }));
    expect(() =>
      mergeMessages(golden(base), golden({ ...base, "c.edit": "2" }), golden({ ...base, "c.edit": "3" })),
    ).toThrow(/Competing message: c\.edit/);
    expect(() => mergeMessages('{ "de": { "areas": {} } }', golden(base), golden(base))).toThrow(/one line/);
  });

  it.each([
    ["a repeated message", '{ "a": "1", "b": "2", "a": "3" }', /Duplicate message.*: a/],
    ["a repeated message, written another way", '{ "a": "1", "\\u0061": "1" }', /Duplicate message.*: a/],
    ["an array", '["1"]', /one object/],
    ["a string", '"12"', /one object/],
    ["null", "null", /one object/],
    ["a number for a message", '{ "a": 1 }', /one line/],
    ["a comment", '{ "a": "1" /* note */ }', SyntaxError],
  ])("stops at %s on any side", (_what, text, error) => {
    const good = golden({ "a.old": "1" });
    for (const sides of [
      [text, good, good],
      [good, text, good],
      [good, good, text],
    ] as const)
      expect(() => mergeMessages(...sides)).toThrow(error);
  });
});

describe("sync git orchestration", () => {
  const full = "skills/livediagrams-full";
  const app = `${full}/scripts/lib/app.mjs`;
  const outputs = `${full}/reference/outputs.md`;
  const share = `${full}/scripts/share-link.mjs`;
  const record = "skills/released.json";
  const liteReadme = "skills/livediagrams/README.md";
  const skill = { [app]: "base", [outputs]: "Outputs.\n", [share]: "share", [record]: "{}", [liteReadme]: "Lite.\n" };
  const english = "src/i18n/en.ts";
  const golden = "tests/parity/goldens/node/i18n/catalogs.json";
  const entries = (data: Record<string, string>) => `${JSON.stringify(data, null, 2)}\n`;

  it("syncs a normal branch: a source edit, a message on both sides, and a Lab preset", async () => {
    const source = "src/ai/skill/files/reference/format.md";
    const prose = (first: string, last: string) => `${first}\n\nMiddle.\n\n${last}\n`;
    const fixture = repository(
      {
        ...skill,
        [source]: prose("First.", "Last."),
        [english]: en({ base: "Base" }),
        [golden]: entries({ base: "0" }),
      },
      {
        [source]: prose("Upstream.", "Last."),
        [english]: en({ base: "Base", "round.upstream": "Upstream" }),
        [golden]: entries({ base: "0", "round.upstream": "1" }),
        [app]: "upstream",
      },
      {
        [source]: prose("First.", "Branch."),
        [english]: en({ base: "Base", "round.branch": "Branch" }),
        [golden]: entries({ base: "0", "round.branch": "2" }),
        "src/lab/presets/branch.tsx": "preset",
      },
    );
    expect(await fixture.sync()).toBe("");
    expect(fixture.read(source)).toBe(prose("Upstream.", "Branch."));
    expect(fixture.read(english)).toContain('"round.upstream": "Upstream"');
    expect(fixture.read(english)).toContain('"round.branch": "Branch"');
    expect(fixture.read(golden)).toBe(entries({ base: "0", "round.branch": "2", "round.upstream": "1" }));
    expect(fixture.git("diff", "--name-only", "origin/master", "HEAD", "--", "skills")).toBe("");
    expect(fixture.git("status", "--porcelain")).toBe("");
    // Nothing to regenerate, so no commit but the branch's own.
    expect(fixture.git("rev-list", "--count", "origin/master..HEAD").trim()).toBe("1");
  });

  it("saves the old head, and the printed command brings it back", async () => {
    const fixture = repository({ "a.md": "base" }, { "b.md": "upstream" }, { "a.md": "branch" });
    fixture.git("branch", "--quiet", "-m", "team/feature");
    expect(await fixture.sync()).toBe("");
    const ref = "refs/sync-backup/team%2Ffeature";
    expect(fixture.git("rev-parse", ref).trim()).toBe(fixture.head);
    const undo = /git (reset --keep [0-9a-f]+)$/.exec(fixture.log[0])![1];
    expect(fixture.log[0]).toContain(ref);
    const synced = fixture.git("rev-parse", "HEAD").trim();
    expect(synced).not.toBe(fixture.head);
    fixture.git(...undo.split(" "));
    expect(fixture.git("rev-parse", "HEAD").trim()).toBe(fixture.head);
    // A later sync keeps the earlier save.
    fixture.commit({ "a.md": "more" });
    expect(await fixture.sync()).toBe("");
    expect(fixture.git("rev-parse", `${ref}@{1}`).trim()).toBe(fixture.head);
  });

  it.each([
    ["an edit", { [outputs]: "Mine.\n" }, `M ${outputs}`],
    ["an addition", { [`${full}/reference/mine.md`]: "Mine.\n" }, `A ${full}/reference/mine.md`],
    ["a deletion", { [share]: null }, `D ${share}`],
    ["a generated file's deletion", { [liteReadme]: null }, `D ${liteReadme}`],
    ["a rename", { [outputs]: null, [`${full}/reference/results.md`]: "Outputs.\n" }, `D ${outputs}`],
    ["the record's deletion, with an edit", { [record]: null, [outputs]: "Mine.\n" }, `D ${record}`],
    ["a release", { [record]: "{ }", [app]: "branch" }, `M ${record}`],
  ])("stops before touching anything when the branch has %s in skills/", async (_what, change, listed) => {
    const fixture = repository(skill, { "src/app.ts": "upstream" }, change);
    const error = await fixture.sync();
    expect(error).toContain(`\n  ${listed}\n`);
    expect(error).not.toContain(app);
    expect(fixture.git("rev-parse", "HEAD").trim()).toBe(fixture.head);
    expect(fixture.git("status", "--porcelain")).toBe("");
    // The command in the message is enough to go on.
    fixture.git(.../git (restore .*)/.exec(error)![1].split(" "));
    fixture.git("commit", "--quiet", "--allow-empty", "-m", "Put back");
    expect(await fixture.sync()).toBe("");
    expect(fixture.git("diff", "--name-only", "origin/master", "HEAD", "--", "skills")).toBe("");
  });

  it.skipIf(process.platform === "win32")("stops at an executable bit in skills/", async () => {
    for (const file of [share, app]) {
      const fixture = repository(skill, { "src/app.ts": "upstream" }, { "src/mine.ts": "branch" });
      chmodSync(join(fixture.root, file), 0o755);
      fixture.git("commit", "--quiet", "--all", "-m", "mode");
      expect(await fixture.sync()).toContain(`\n  M ${file}\n`);
      expect(fixture.git("ls-files", "-s", file)).toMatch(/^100755/);
    }
  });

  it.each([true, false])(
    "drops an older branch's copies of generated skill files, and says which (conflict: %s)",
    async (conflict) => {
      const fixture = repository(skill, conflict ? { [app]: "upstream" } : { "src/app.ts": "upstream" }, {
        [app]: "branch",
        "src/mine.ts": "branch",
      });
      expect(await fixture.sync()).toBe("");
      expect(fixture.git("diff", "--name-only", "origin/master", "HEAD").trim()).toBe("src/mine.ts");
      expect(fixture.log.join("\n")).toContain(app);
      expect(fixture.git("status", "--porcelain")).toBe("");
    },
  );

  it("never writes over a file that isn't committed: untracked while a rebase is stopped", async () => {
    const fixture = repository(
      { "a.md": "base\n", "docs/note.md": "base\n", "vercel.json": "{}" },
      { "a.md": "upstream\n" },
      [{ "docs/note.md": null, "vercel.json": null }, { "a.md": "branch\n" }, { "docs/note.md": "back\n" }],
      (root) => writeFileSync(join(root, "vercel.json"), "regenerated"),
    );
    expect(await fixture.sync()).toContain("Resolve these conflicts");
    fixture.write({ "a.md": "both\n", "docs/note.md": "draft\n", "vercel.json": "draft" });
    fixture.git("add", "a.md");
    expect(await fixture.sync(true)).toMatch(/aren't committed[^]* {2}docs\/note\.md\n/);
    expect(fixture.read("docs/note.md")).toBe("draft\n");
    fixture.write({ "docs/note.md": null });
    // The rest can be replayed without touching vercel.json; only regeneration would write it.
    expect(await fixture.sync(true)).toMatch(/aren't committed[^]* {2}vercel\.json\n/);
    expect(fixture.read("vercel.json")).toBe("draft");
    expect(fixture.calls.some(([command]) => command === "pnpm")).toBe(false);
  });

  it("never writes over an ignored file, which Git itself would", async () => {
    const fixture = repository({ "a.md": "base" }, { "local.txt": "upstream" }, { "a.md": "branch" });
    writeFileSync(join(fixture.root, ".git/info/exclude"), "local.txt\n");
    fixture.write({ "local.txt": "mine" });
    expect(await fixture.sync()).toMatch(/ {2}local\.txt\n/);
    expect(fixture.read("local.txt")).toBe("mine");
    expect(fixture.git("rev-parse", "HEAD").trim()).toBe(fixture.head);
  });

  it("never replaces a folder that holds an ignored file, also when continuing", async () => {
    const branch: Files[] = [{ "a.md": "branch\n" }, { later: "a file" }];
    const fixture = repository({ "a.md": "base\n" }, { "a.md": "upstream\n", scratch: "a file" }, branch);
    writeFileSync(join(fixture.root, ".git/info/exclude"), "draft.md\n");
    fixture.write({ "scratch/draft.md": "mine" });
    expect(await fixture.sync()).toMatch(/ {2}scratch\/draft\.md\n/);
    expect(fixture.read("scratch/draft.md")).toBe("mine");
    expect(fixture.git("rev-parse", "HEAD").trim()).toBe(fixture.head);
    rmSync(join(fixture.root, "scratch"), { recursive: true });

    expect(await fixture.sync()).toContain("Resolve these conflicts");
    fixture.write({ "a.md": "both\n", "later/draft.md": "mine" });
    fixture.git("add", "a.md");
    expect(await fixture.sync(true)).toMatch(/ {2}later\/draft\.md\n/);
    expect(fixture.read("later/draft.md")).toBe("mine");
  });

  it.skipIf(process.platform === "win32")("never regenerates through a symlink, to a file or a folder", async () => {
    for (const [link, target] of [
      ["vercel.json", "mine.txt"],
      ["deploy", "mine"],
    ]) {
      const fixture = repository({ "a.md": "base" }, { "b.md": "upstream" }, { "a.md": "branch" });
      writeFileSync(join(fixture.root, ".git/info/exclude"), "mine*\n");
      fixture.write({ "mine.txt": "mine", "mine/self-host/nginx.conf": "mine" });
      symlinkSync(target, join(fixture.root, link));
      fixture.git("add", link);
      fixture.git("commit", "--quiet", "-m", "link");
      expect(await fixture.sync()).toMatch(new RegExp(`through these links[^]* {2}${link}$`));
      expect(fixture.calls.some(([command]) => command === "pnpm")).toBe(false);
    }
  });

  it.each(["--assume-unchanged", "--skip-worktree"])("stops at a file it would write marked %s", async (mark) => {
    for (const file of ["b.md", "vercel.json"]) {
      const fixture = repository({ "b.md": "base", "vercel.json": "{}" }, { "b.md": "upstream" }, { "a.md": "branch" });
      fixture.git("update-index", mark, file);
      fixture.write({ [file]: "mine" });
      expect(await fixture.sync()).toMatch(new RegExp(`\\n {2}${file}\\n`));
      expect(fixture.read(file)).toBe("mine");
      expect(fixture.calls.some(([command]) => command === "pnpm")).toBe(false);
    }
  });

  it.each(["upstream\n", "both\n"])("continuing keeps edits nobody staged (resolved as %j)", async (resolution) => {
    const fixture = repository({ "a.md": "base\n", "b.md": "base\n" }, { "a.md": "upstream\n" }, [
      { "a.md": "branch\n" },
      { "c.md": "later\n" },
    ]);
    expect(await fixture.sync()).toContain("Resolve these conflicts");
    fixture.write({ "a.md": resolution });
    // Resolved, but not staged: still listed, and not written to.
    expect(await fixture.sync(true)).toMatch(/Resolve these conflicts[^]* {2}a\.md\n/);
    expect(fixture.read("a.md")).toBe(resolution);
    fixture.git("add", "a.md");
    fixture.write({ "b.md": "precious\n" });
    expect(await fixture.sync(true)).toMatch(/aren't committed or staged[^]* {2}b\.md\n/);
    expect(fixture.read("b.md")).toBe("precious\n");
    fixture.write({ "b.md": "base\n" });
    expect(await fixture.sync(true)).toBe("");
    expect(fixture.git("show", "HEAD:a.md")).toBe(resolution);
    expect(fixture.git("show", "HEAD:c.md")).toBe("later\n");
    expect(fixture.git("status", "--porcelain")).toBe("");
  });

  it("a staged edit of a generated file stays in the branch's commit, and regeneration is a commit after it", async () => {
    const fixture = repository(
      { "a.md": "base\n", "vercel.json": "{}" },
      { "a.md": "upstream\n" },
      { "a.md": "branch\n" },
      (root) => writeFileSync(join(root, "vercel.json"), "regenerated"),
    );
    expect(await fixture.sync()).toContain("Resolve these conflicts");
    fixture.write({ "a.md": "both\n", "vercel.json": "by hand" });
    fixture.git("add", "a.md", "vercel.json");
    expect(await fixture.sync(true)).toBe("");
    expect(fixture.git("show", "HEAD~1:vercel.json")).toBe("by hand");
    expect(fixture.git("show", "HEAD:vercel.json")).toBe("regenerated");
    expect(fixture.log.join("\n")).toMatch(/Committed, on top of the branch:\n {2}vercel\.json/);
  });

  it("aborting restores the exact head", async () => {
    const fixture = repository({ "a.md": "base" }, { "a.md": "upstream" }, [{ "b.md": "first" }, { "a.md": "branch" }]);
    expect(await fixture.sync()).toContain("git rebase --abort");
    expect(await fixture.sync()).toContain("Rebase in progress");
    fixture.git("rebase", "--abort");
    expect(fixture.git("rev-parse", "HEAD").trim()).toBe(fixture.head);
    expect(fixture.git("branch", "--show-current").trim()).toBe("feature");
    expect(await fixture.sync(true)).toContain("No rebase to continue");
  });

  it.each([false, true])(
    "reloads upstream policy after checkout (conflicted output: %s) and ends clean",
    async (conflicted) => {
      const policy = (files: string[]) => JSON.stringify({ files });
      const fixture = repository(
        { "scripts/generated-files.json": policy([]), "authored.md": "base" },
        { "scripts/generated-files.json": policy(["new-output.json"]), "new-output.json": "upstream" },
        { "authored.md": "branch", ...(conflicted ? { "new-output.json": "branch" } : {}) },
        (root) => writeFileSync(join(root, "new-output.json"), "regenerated", "utf8"),
      );
      expect(await fixture.sync()).toBe("");
      expect(fixture.git("show", "HEAD:new-output.json")).toBe("regenerated");
      expect(fixture.git("status", "--porcelain")).toBe("");
    },
  );

  it("signs when git is configured to, and only then", async () => {
    const files = [{ "a.md": "base" }, { "b.md": "upstream" }, { "a.md": "branch" }] as const;
    const unsigned = repository(...files);
    expect(await unsigned.sync()).toBe("");
    expect(unsigned.git("log", "-1", "--format=%G?").trim()).toBe("N");
    // A signer that always fails: the rebase stops.
    const signed = repository(...files);
    signed.git("config", "commit.gpgsign", "true");
    signed.git("config", "gpg.program", join(signed.root, "no-such-signer"));
    expect(await signed.sync()).toContain("failed to sign");
  });

  it("leaves competing authored edits and other goldens to a person, without regenerating", async () => {
    const reference = "src/ai/skill/files/reference/format.md";
    const other = "tests/parity/goldens/node/example.json";
    const side = (who: string) => ({ [english]: en({ same: who }), [reference]: `${who}.\n`, [other]: who });
    const fixture = repository(side("Base"), side("Upstream"), side("Branch"));
    const error = await fixture.sync();
    for (const file of [english, reference, other]) expect(error).toContain(`\n  ${file}\n`);
    expect(fixture.git("diff", "--name-only", "--diff-filter=U").trim().split("\n")).toEqual(
      [reference, english, other].sort(),
    );
    expect(fixture.calls.some(([command, ...args]) => command === "pnpm" || args.includes("--continue"))).toBe(false);
  });

  it("stops on a failed generator with the branch rebased and committed", async () => {
    const fixture = repository({ "a.md": "base" }, { "b.md": "upstream" }, { "a.md": "branch" }, () => {
      throw new Error("generator failed");
    });
    expect(await fixture.sync()).toContain("generator failed");
    expect(fixture.git("status", "--porcelain")).toBe("");
  });

  it("refuses uncommitted work before fetching or rebasing", async () => {
    const fixture = repository({ "a.md": "base" }, { "b.md": "upstream" }, { "a.md": "branch" });
    fixture.write({ "c.md": "new" });
    expect(await fixture.sync()).toContain("Commit your changes");
    expect(fixture.calls.some(([, action]) => action === "fetch" || action === "rebase")).toBe(false);
  });

  it("uses a fixed Windows regeneration command and argv on macOS without interpolating shell arguments", () => {
    expect(invocation("pnpm", ["regen"], "darwin")).toEqual({ command: "pnpm", args: ["regen"] });
    expect(invocation("pnpm", ["regen"], "win32").args).toEqual(["/d", "/s", "/c", "pnpm regen"]);
    expect(() => invocation("pnpm", ["regen & other-command"], "win32")).toThrow(/fixed/);
    expect(invocation("git", ["show", ":2:path with spaces"], "win32")).toEqual({
      command: "git",
      args: ["show", ":2:path with spaces"],
    });
  });
});
