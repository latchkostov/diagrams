import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyConflict, mergeEnglish, mergeMessages, withoutGeneratedRegions } from "../../scripts/sync-lib";
import generated from "../../scripts/generated-files.json";
import { gitRunner, invocation, sync, type Run } from "../../scripts/sync-runner";

const fakeRoot = (prefix: string) => {
  const root = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "scripts/generated-files.json"), JSON.stringify(generated), "utf8");
  return root;
};

const en = (entries: Record<string, string>) => `const en = ${JSON.stringify(entries)} as const;\nexport default en;\n`;

/** Real index stages and merge-file, with only network and regeneration replaced. `null` deletes a file. */
function repository(
  base: Record<string, string>,
  upstream: Record<string, string | null>,
  branch: Record<string, string | null>,
  regenerate: (root: string) => void,
) {
  const root = fakeRoot("diagrams-sync-repository-");
  const execute = gitRunner(root);
  const git = (...args: string[]) => {
    const result = execute("git", args);
    if (result.status !== 0) throw new Error(result.stderr || result.stdout);
    return result.stdout;
  };
  const write = (files: Record<string, string | null>) => {
    for (const [name, text] of Object.entries(files)) {
      if (text === null) {
        rmSync(join(root, name));
        continue;
      }
      mkdirSync(join(root, name, ".."), { recursive: true });
      writeFileSync(join(root, name), text, "utf8");
    }
  };
  git("init", "-b", "feature");
  git("config", "user.name", "Sync test");
  git("config", "user.email", "sync@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  const commit = () => {
    git("add", ".");
    git("commit", "-m", "fixture");
  };
  write(base);
  commit();
  git("checkout", "-b", "upstream");
  write(upstream);
  commit();
  git("update-ref", "refs/remotes/origin/master", "HEAD");
  git("checkout", "feature");
  write(branch);
  commit();
  const calls: string[][] = [];
  const versions = new Map<string, string>();
  const staged = new Map<string, string>();
  const run: Run = (command, args) => {
    calls.push([command, ...args]);
    if (command === "pnpm") {
      regenerate(root);
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "fetch") return { status: 0, stdout: "", stderr: "" };
    const result = execute(command, args);
    if (args[0] === "show" && result.status === 0) versions.set(args[1], result.stdout);
    if (args[0] === "add" && !args.includes("--all")) {
      const name = args.at(-1)!;
      staged.set(name, git("show", `:0:${name}`));
    }
    return result;
  };
  return { root, git, run, calls, versions, staged };
}

describe("sync conflict classification", () => {
  it("only regenerates explicit outputs, preserving handwritten docs, translations, sources and goldens", () => {
    expect(classifyConflict("vercel.json", generated)).toBe("generated");
    for (const file of [
      "skills/livediagrams-full/scripts/lib/app.mjs",
      "skills/livediagrams/SKILL.md",
      "skills/released.json",
    ])
      expect(classifyConflict(file, generated)).toBe("released");
    expect(classifyConflict("tests/parity/goldens/node/i18n/catalogs.json", generated)).toBe("messages");
    expect(classifyConflict("src/i18n/en.ts", generated)).toBe("english");
    expect(classifyConflict("tests/parity/goldens/node/skill.json", generated)).toBe("golden");
    for (const file of [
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

  it("strips generated regions alone, leaving authored skill prose for a normal three-way merge", () => {
    const text = "Authored\n<!-- BEGIN GENERATED fields -->\nold\n<!-- END GENERATED fields -->\nMore authored\n";
    expect(withoutGeneratedRegions(text)).toBe(
      "Authored\n<!-- BEGIN GENERATED fields -->\n\n<!-- END GENERATED fields -->\nMore authored\n",
    );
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
  const SOURCE = "src/ai/skill/files/reference/format.md";
  const PUBLISHED = "skills/livediagrams-full/reference/format.md";
  const app = "skills/livediagrams-full/scripts/lib/app.mjs";
  const prose = (opening: string, closing: string, region: string) =>
    `${opening}\n\nMiddle.\n\n${closing}\n\n<!-- BEGIN GENERATED fields -->\n${region}\n<!-- END GENERATED fields -->\n`;

  it.each([true, false])(
    "keeps the published skill of master and moves hand-written edits to their source (conflict: %s)",
    async (conflict) => {
      const fixture = repository(
        {
          [SOURCE]: prose("Opening.", "Closing.", ""),
          [PUBLISHED]: prose("Opening.", "Closing.", "base\n"),
          [app]: "base",
        },
        {
          [SOURCE]: prose("Upstream source.", "Closing.", ""),
          ...(conflict ? { [PUBLISHED]: prose("Opening.", "Closing.", "upstream\n"), [app]: "upstream" } : {}),
        },
        {
          [PUBLISHED]: prose("Opening.", "Branch prose.", "branch\n"),
          [app]: "branch",
          "skills/livediagrams-full/scripts/lib/viewer-9.js": "branch",
          "src/feature.ts": "feature",
        },
        () => {},
      );
      try {
        await sync(fixture.root, fixture.run, () => {});
        const published = fixture.git("diff", "--name-only", "origin/master", "HEAD");
        expect(published.trim().split("\n")).toEqual([SOURCE, "src/feature.ts"]);
        expect(fixture.git("show", `HEAD:${SOURCE}`)).toBe(prose("Upstream source.", "Branch prose.", ""));
        expect(fixture.git("status", "--porcelain")).toBe("");
        expect(fixture.calls.some((call) => call.includes("skill:release"))).toBe(false);
      } finally {
        rmSync(fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    },
  );

  it("stops, naming the source, when a moved edit competes with master's", async () => {
    const fixture = repository(
      { [SOURCE]: "Base.\n", [PUBLISHED]: "Base.\n" },
      { [SOURCE]: "Upstream.\n" },
      { [PUBLISHED]: "Branch.\n" },
      () => {},
    );
    try {
      await expect(sync(fixture.root, fixture.run, () => {})).rejects.toThrow(`edit of ${PUBLISHED} -> ${SOURCE}`);
      expect(fixture.git("show", `HEAD:${PUBLISHED}`)).toBe("Branch.\n");
    } finally {
      rmSync(fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("never drops a published file it can't place: a rename, an addition, a deletion, or an unknown file", async () => {
    const full = "skills/livediagrams-full";
    const files = "src/ai/skill/files";
    const fixture = repository(
      {
        [`${files}/reference/outputs.md`]: "Outputs.\n",
        [`${full}/reference/outputs.md`]: "Outputs.\n",
        [`${files}/scripts/share-link.mjs`]: "share",
        [`${full}/scripts/share-link.mjs`]: "share",
        [SOURCE]: "Base.\n",
        [PUBLISHED]: "Base.\n",
        [app]: "base",
      },
      { "src/app.ts": "upstream" },
      {
        [`${full}/reference/outputs.md`]: null,
        [`${full}/reference/results.md`]: "Outputs.\nMore prose.\n",
        [`${full}/reference/another.md`]: "Another document.\n",
        [`${full}/scripts/share-link.mjs`]: null,
        "skills/livediagrams/notes.md": "Notes.\n",
        [PUBLISHED]: "Branch.\n",
        [app]: "branch",
      },
      () => {},
    );
    try {
      const error = await sync(fixture.root, fixture.run, () => {}).then(
        () => "",
        (e: unknown) => String(e),
      );
      for (const line of [
        `deletion of ${full}/reference/outputs.md -> ${files}/reference/outputs.md`,
        `addition of ${full}/reference/results.md -> ${files}/reference/results.md`,
        `addition of ${full}/reference/another.md -> ${files}/reference/another.md`,
        `deletion of ${full}/scripts/share-link.mjs -> ${files}/scripts/share-link.mjs`,
        "addition of skills/livediagrams/notes.md",
      ])
        expect(error).toContain(`\n  ${line}\n`);
      expect(error).not.toContain(app);
      // Nothing moved or went back: the whole branch is still there, rebased, and the tree is clean.
      expect(fixture.git("show", `HEAD:${full}/reference/results.md`)).toBe("Outputs.\nMore prose.\n");
      expect(fixture.git("show", `HEAD:${PUBLISHED}`)).toBe("Branch.\n");
      expect(fixture.git("show", `HEAD:${SOURCE}`)).toBe("Base.\n");
      expect(fixture.git("status", "--porcelain")).toBe("");

      // What the message asks for, then a second sync. The sources may say it all first, too.
      fixture.git("mv", `${files}/reference/outputs.md`, `${files}/reference/results.md`);
      writeFileSync(join(fixture.root, files, "reference/results.md"), "Outputs.\nMore prose.\n");
      writeFileSync(join(fixture.root, files, "reference/another.md"), "Another document.\n");
      fixture.git("rm", "--quiet", `${files}/scripts/share-link.mjs`);
      fixture.git("rm", "--quiet", "skills/livediagrams/notes.md");
      fixture.git("add", files);
      fixture.git("commit", "-m", "Move to the sources");
      await sync(fixture.root, fixture.run, () => {});
      expect(fixture.git("diff", "--name-only", "origin/master", "HEAD", "--", "skills/")).toBe("");
      expect(fixture.git("show", `HEAD:${SOURCE}`)).toBe("Branch.\n");
      expect(fixture.git("show", `HEAD:${files}/reference/results.md`)).toBe("Outputs.\nMore prose.\n");
      expect(fixture.git("status", "--porcelain")).toBe("");
      // The command the message gives removes additions too.
      writeFileSync(join(fixture.root, "skills/extra.md"), "x");
      fixture.git("add", "--all");
      fixture.git("restore", "--source=origin/master", "--staged", "--worktree", "--", "skills/");
      expect(fixture.git("status", "--porcelain")).toBe("");
    } finally {
      rmSync(fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("leaves a conflict in a published file it doesn't know to a person", async () => {
    const unknown = "skills/livediagrams/notes.md";
    const fixture = repository({ "a.md": "a" }, { [unknown]: "Upstream.\n" }, { [unknown]: "Branch.\n" }, () => {});
    try {
      await expect(sync(fixture.root, fixture.run, () => {})).rejects.toThrow(
        /Resolve these conflicts[^]*livediagrams\/notes\.md/,
      );
      expect(fixture.git("show", `:3:${unknown}`)).toBe("Branch.\n");
    } finally {
      rmSync(fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("continuing never erases edits nobody staged, whether the step is empty or not", async () => {
    for (const resolution of ["upstream\n", "both\n"]) {
      const fixture = repository(
        { "a.md": "base\n", "b.md": "base\n" },
        { "a.md": "upstream\n" },
        { "a.md": "branch\n" },
        () => {},
      );
      const b = join(fixture.root, "b.md");
      try {
        await expect(sync(fixture.root, fixture.run, () => {})).rejects.toThrow(/Resolve these conflicts/);
        writeFileSync(join(fixture.root, "a.md"), resolution);
        fixture.git("add", "a.md");
        writeFileSync(b, "precious\n");
        await expect(sync(fixture.root, fixture.run, () => {}, true)).rejects.toThrow(/aren't staged[^]*b\.md/);
        expect(readFileSync(b, "utf8")).toBe("precious\n");
        expect(fixture.calls.some(([command, ...args]) => command === "pnpm" || args.includes("--skip"))).toBe(false);
        // With the edit out of the way, the same command finishes.
        writeFileSync(b, "base\n");
        await sync(fixture.root, fixture.run, () => {}, true);
        expect(fixture.git("show", "HEAD:a.md")).toBe(resolution);
        expect(fixture.git("status", "--porcelain")).toBe("");
      } finally {
        rmSync(fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    }
  });

  it("gives way to a newer release as a whole, and releases again on a release branch that still applies", async () => {
    const release = (who: string) => ({ [app]: who, "skills/released.json": who });
    const superseded = repository(release("base"), release("upstream"), release("branch"), () => {});
    const current = repository(release("base"), { "src/app.ts": "newer" }, release("branch"), (root) => {
      for (const [name, text] of Object.entries(release("again"))) writeFileSync(join(root, name), text, "utf8");
    });
    try {
      const log: string[] = [];
      await sync(superseded.root, superseded.run, (line) => log.push(line));
      expect(superseded.git("diff", "--name-only", "origin/master", "HEAD")).toBe("");
      expect(log.join("\n")).toContain("run pnpm skill:release again");
      await sync(current.root, current.run, () => {});
      expect(current.calls).toContainEqual(["pnpm", "skill:release"]);
      for (const name of Object.keys(release(""))) expect(current.git("show", `HEAD:${name}`)).toBe("again");
      expect(current.git("status", "--porcelain")).toBe("");
    } finally {
      for (const { root } of [superseded, current])
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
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
      try {
        await sync(fixture.root, fixture.run, () => {});
        expect(fixture.staged.get("new-output.json")).toBe("regenerated");
        expect(fixture.git("show", "HEAD:new-output.json")).toBe("regenerated");
        expect(fixture.git("status", "--porcelain")).toBe("");
      } finally {
        rmSync(fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    },
  );

  it("sync preserves both sides of authored conflicts", async () => {
    const english = "src/i18n/en.ts";
    const golden = "tests/parity/goldens/node/i18n/catalogs.json";
    const lines = (entries: Record<string, string>) => `${JSON.stringify(entries, null, 2)}\n`;
    const fixture = repository(
      { [english]: en({ base: "Base" }), [golden]: lines({ base: "0" }) },
      {
        [english]: en({ base: "Base", "round.upstream": "Upstream" }),
        [golden]: lines({ base: "0", "round.upstream": "1" }),
      },
      {
        [english]: en({ base: "Base", "round.branch": "Branch" }),
        [golden]: lines({ base: "0", "round.branch": "2" }),
      },
      () => {},
    );
    try {
      await sync(fixture.root, fixture.run, () => {});
      for (const name of [english, golden]) {
        const stages = [1, 2, 3].map((stage) => fixture.versions.get(`:${stage}:${name}`));
        expect(stages.every((text) => text !== undefined)).toBe(true);
        expect(new Set(stages).size).toBe(3);
      }
      const mergedEnglish = fixture.staged.get(english);
      expect(mergedEnglish).toContain('"round.upstream": "Upstream"');
      expect(mergedEnglish).toContain('"round.branch": "Branch"');
      expect(fixture.staged.get(golden)).toBe(lines({ base: "0", "round.branch": "2", "round.upstream": "1" }));
      expect(fixture.git("status", "--porcelain")).toBe("");
      expect(fixture.calls).toContainEqual(["git", "-c", "core.editor=true", "rebase", "--continue"]);
    } finally {
      rmSync(fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("signs when git is configured to, and only then", async () => {
    const files = [{ "a.md": "base" }, { "b.md": "upstream" }, { "a.md": "branch" }] as const;
    const unsigned = repository(files[0], files[1], files[2], () => {});
    const signed = repository(files[0], files[1], files[2], () => {});
    try {
      await sync(unsigned.root, unsigned.run, () => {});
      expect(unsigned.git("log", "-1", "--format=%G?").trim()).toBe("N");
      // A signer that always fails: the rebase stops and asks for a signed commit.
      signed.git("config", "commit.gpgsign", "true");
      signed.git("config", "gpg.program", join(signed.root, "no-such-signer"));
      await expect(sync(signed.root, signed.run, () => {})).rejects.toThrow("git commit --amend '-S'");
    } finally {
      for (const { root } of [unsigned, signed])
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("sync leaves competing authored edits unresolved", async () => {
    const reference = "src/ai/skill/files/reference/format.md";
    const english = "src/i18n/en.ts";
    const fixture = repository(
      { [english]: en({ same: "Base" }), [reference]: "Base prose.\n" },
      { [english]: en({ same: "Upstream" }), [reference]: "Upstream prose.\n" },
      { [english]: en({ same: "Branch" }), [reference]: "Branch prose.\n" },
      () => {
        throw new Error("Must not regenerate unresolved authored edits");
      },
    );
    try {
      await expect(sync(fixture.root, fixture.run, () => {})).rejects.toThrow(/Resolve these conflicts/);
      expect(fixture.git("diff", "--name-only", "--diff-filter=U").trim().split("\n")).toEqual(
        [reference, english].sort(),
      );
      expect(fixture.staged.size).toBe(0);
      expect(fixture.calls.some(([command, ...args]) => command === "pnpm" || args.includes("--continue"))).toBe(false);
      expect(fixture.git("rev-parse", "--verify", "REBASE_HEAD").trim()).not.toBe("");
    } finally {
      rmSync(fixture.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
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

  it("creates a regeneration commit when the rebased branch has no commits beyond master", async () => {
    const root = fakeRoot("diagrams-sync-upstream-");
    const calls: string[][] = [];
    try {
      const run: Run = (command, args) => {
        calls.push([command, ...args]);
        let stdout = "";
        if (command === "pnpm") writeFileSync(join(root, "vercel.json"), "fresh");
        else if (args[0] === "rev-parse") stdout = args[1] === "--git-path" ? ".git/inactive" : "upstream";
        else if (args[0] === "branch") stdout = "feature";
        else if (args[0] === "diff") stdout = args.includes("--cached") ? "vercel.json" : "";
        return { status: 0, stdout, stderr: "" };
      };
      await sync(root, run, () => {});
      expect(calls).toContainEqual(["git", "commit", "-m", "Regenerate derived artifacts after sync"]);
      expect(calls.some((call) => call.includes("--amend"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it.each([false, true])(
    "regenerates before continuing (empty commit: %s), and amends final output changes",
    async (empty) => {
      const root = fakeRoot("diagrams-fake-sync-");
      const calls: string[][] = [];
      let rebasing = true;
      let conflict = true;
      let staged = false;
      let generations = 0;
      try {
        mkdirSync(join(root, ".git/rebase-merge"), { recursive: true });
        const run: Run = (command, args) => {
          calls.push([command, ...args]);
          let stdout = "";
          if (command === "pnpm") {
            generations++;
            writeFileSync(join(root, "vercel.json"), "fresh");
          } else if (args[0] === "rev-parse")
            stdout =
              args[1] === "--git-path"
                ? rebasing
                  ? ".git/rebase-merge"
                  : ".git/inactive"
                : args[1] === "HEAD"
                  ? "local"
                  : "upstream";
          else if (args[0] === "diff") {
            if (args.includes("--diff-filter=U")) stdout = conflict ? "vercel.json\0" : "";
            else stdout = staged && args.includes("--cached") ? "vercel.json\n" : "";
          } else if (args[0] === "show") stdout = "upstream";
          else if (args[0] === "add") {
            conflict = false;
            staged = !empty || generations > 1;
          } else if (args.includes("rebase")) {
            rebasing = false;
            staged = false;
            rmSync(join(root, ".git/rebase-merge"), { recursive: true });
          }
          return { status: 0, stdout, stderr: "" };
        };
        await sync(root, run, () => {}, true);
        expect(generations).toBe(2);
        expect(calls).toContainEqual(["git", "-c", "core.editor=true", "rebase", empty ? "--skip" : "--continue"]);
        expect(calls).toContainEqual(["git", "commit", "--amend", "--allow-empty", "--no-edit"]);
        expect(calls.some(([, action]) => action === "fetch")).toBe(false);
        expect(calls.filter(([, action]) => action === "add").every((call) => call.at(-1) === "vercel.json")).toBe(
          true,
        );
      } finally {
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    },
  );

  it("stops on a failed generator before continuing the rebase", async () => {
    const root = fakeRoot("diagrams-failed-sync-");
    const calls: string[][] = [];
    try {
      mkdirSync(join(root, ".git/rebase-merge"), { recursive: true });
      const run: Run = (command, args) => {
        calls.push([command, ...args]);
        return {
          status: command === "pnpm" ? 1 : 0,
          stdout: args[0] === "rev-parse" ? ".git/rebase-merge" : "",
          stderr: command === "pnpm" ? "generator failed" : "",
        };
      };
      await expect(sync(root, run, () => {}, true)).rejects.toThrow("generator failed");
      expect(calls.some(([, action]) => action === "commit" || action === "-c")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("refuses dirty input before fetching or rebasing", async () => {
    const calls: string[][] = [];
    const run: Run = (_command, args) => {
      calls.push(args);
      return { status: 0, stdout: args[0] === "status" ? " M src/file.ts" : "no-rebase", stderr: "" };
    };
    await expect(sync(process.cwd(), run, () => {})).rejects.toThrow(/Commit or stash/);
    expect(calls.some((args) => args[0] === "fetch" || args[0] === "rebase")).toBe(false);
  });

  it("lists real and golden conflicts without running generators or staging them", async () => {
    const root = fakeRoot("diagrams-fake-git-");
    const calls: string[][] = [];
    let rebasing = false;
    try {
      const run: Run = (command, args) => {
        calls.push([command, ...args]);
        let stdout = "";
        if (args[0] === "rev-parse") stdout = rebasing ? ".git/rebase-merge" : ".git/not-rebasing";
        if (args[0] === "branch") stdout = "feature";
        if (args[0] === "rebase") {
          rebasing = true;
          mkdirSync(join(root, ".git/rebase-merge"), { recursive: true });
          return { status: 1, stdout: "conflict", stderr: "" };
        }
        if (args[0] === "diff") stdout = "src/real.ts\0tests/parity/goldens/node/example.json\0";
        return { status: 0, stdout, stderr: "" };
      };
      await expect(sync(root, run, () => {})).rejects.toThrow(/src\/real.ts[\s\S]*goldens[\s\S]*pnpm parity:update/);
      expect(calls).toContainEqual(["git", "fetch", "origin"]);
      expect(calls.some(([command, action]) => command === "pnpm" || action === "add")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
