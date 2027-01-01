import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  editedByHand,
  hashes,
  listFiles,
  readRecord,
  readRelease,
  release,
  RELEASE_RECORD,
  withVersions,
  writeSkill,
} from "../../../scripts/skill-build";
import { LITE_DIR } from "../../../scripts/skill-lite";
import { SKILL_DIR } from "../../../scripts/skill-viewer";

const installed = readRelease(process.cwd());
const app = `${SKILL_DIR}/scripts/lib/app.mjs`;
const gone = `${SKILL_DIR}/scripts/lib/icons-9.json`;
const manifest = `${SKILL_DIR}/.claude-plugin/plugin.json`;
const liteManifest = `${LITE_DIR}/.claude-plugin/plugin.json`;
const prose = `${SKILL_DIR}/reference/outputs.md`;
/** The release before the one under test: one file changes, one goes, and the sources (below) add one. */
const old = { ...installed, [app]: Buffer.from("old"), [gone]: Buffer.from("[]") };

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** A real repository on origin/master, with a release in it. */
function released() {
  const root = mkdtempSync(path.join(tmpdir(), "livediagrams-release-"));
  roots.push(root);
  const git = (...args: string[]) => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  const commit = () => {
    git("add", "--all");
    git("commit", "--quiet", "-m", "fixture");
  };
  git("init", "--quiet");
  git("config", "user.name", "Release test");
  git("config", "user.email", "release@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  writeSkill(root, old);
  write(RELEASE_RECORD, JSON.stringify({ commit: "0".repeat(40), date: "2026-12-31", files: hashes(old) }));
  write("src/added.md", "Added.\n");
  write(".gitignore", "node_modules\n");
  write("node_modules/package.json", "{}");
  commit();
  git("update-ref", "refs/remotes/origin/master", "HEAD");
  const state = () =>
    listFiles(path.join(root, "skills")).map((f) => [f, readFileSync(path.join(root, "skills", f), "utf8")]);
  return { root, git, write, commit, state, master: git("rev-parse", "HEAD") };
}
/** Publishes whatever is in the sources it is given; like the real build, it reads packages there too. */
const build = (source: string) =>
  Promise.resolve({
    ...(readFileSync(path.join(source, "node_modules/package.json"), "utf8") && {}),
    ...installed,
    [app]: Buffer.from("new"),
    ...Object.fromEntries(
      listFiles(path.join(source, "src")).map((f) => [
        `${SKILL_DIR}/reference/${f}`,
        readFileSync(path.join(source, "src", f)),
      ]),
    ),
  });
const added = `${SKILL_DIR}/reference/added.md`;
const leftovers = (root: string) => readdirSync(root).filter((name) => name.startsWith(".skill-release-"));

describe("the version of a release", () => {
  const plugin = (version: string) => Buffer.from(`{\n  "name": "x",\n  "version": "${version}"\n}\n`);
  const version = (data: Buffer) => (JSON.parse(data.toString()) as { version: string }).version;
  const published = {
    [manifest]: plugin("1.9.3"),
    [app]: Buffer.from("old"),
    [liteManifest]: plugin("1.1.0"),
    [`${LITE_DIR}/SKILL.md`]: Buffer.from("same"),
  };
  const versions = (sources: Record<string, Buffer>) => {
    const out = withVersions(published, { ...published, [manifest]: plugin("1.0.0"), ...sources });
    return [version(out[manifest]), version(out[liteManifest])];
  };

  it("goes up for the plugin that changed, and only for that one", () => {
    expect(versions({})).toEqual(["1.9.3", "1.1.0"]);
    expect(versions({ [app]: Buffer.from("new") })).toEqual(["1.10.0", "1.1.0"]);
    expect(versions({ [`${LITE_DIR}/SKILL.md`]: Buffer.from("new") })).toEqual(["1.9.3", "1.2.0"]);
    // A change to the manifest itself counts too.
    expect(versions({ [manifest]: Buffer.from('{\n  "name": "y",\n  "version": "1.0.0"\n}\n') })).toEqual([
      "1.10.0",
      "1.1.0",
    ]);
  });

  it("stops the release when it can't be read, in either copy", () => {
    for (const bad of ["2.0.0-rc.1", "2.0", ""]) {
      expect(() => versions({ [manifest]: plugin(bad) }), bad).toThrow(
        /plugin\.json: its version must be three numbers/,
      );
      expect(() => withVersions({ ...published, [manifest]: plugin(bad) }, published), bad).toThrow(/three numbers/);
    }
    // Written in another way, it still counts.
    const tight = Buffer.from('{"name":"x","version":"1.0.0"}');
    expect(versions({ [manifest]: tight, [app]: Buffer.from("new") })).toEqual(["1.10.0", "1.1.0"]);
  });

  it("is the sources' own for a plugin that was never published", () => {
    expect(version(withVersions({}, { [manifest]: plugin("1.0.0") })[manifest])).toBe("1.0.0");
  });

  it("is the sources' own when that is higher", () => {
    expect(versions({ [manifest]: plugin("2.0.0"), [app]: Buffer.from("new") })).toEqual(["2.0.0", "1.1.0"]);
  });
});

describe("a release", () => {
  it("replaces the whole snapshot and its record, and then has nothing to do", async () => {
    const { root, git, master, commit } = released();
    expect(await release(root, build)).toEqual([added, app, gone, manifest].sort());
    expect(existsSync(path.join(root, gone))).toBe(false);
    expect(editedByHand(root)).toEqual([]);
    expect(readRecord(root).commit).toBe(master);
    expect(leftovers(root)).toEqual([]);
    expect(existsSync(path.join(root, "node_modules/package.json"))).toBe(true);
    commit();
    expect(await release(root, build)).toEqual([]);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("is built from the commit it records, whatever the folder holds", async () => {
    const { root, git, master, write, commit } = released();
    write("src/committed.md", "On this branch only.\n");
    commit();
    write("src/added.md", "Edited.\n");
    write("src/untracked.md", "Untracked.\n");
    write("src/hidden.md", "Hidden.\n");
    writeFileSync(path.join(root, ".git/info/exclude"), "src/hidden.md\n");
    await release(root, build);
    expect(readFileSync(path.join(root, added), "utf8")).toBe("Added.\n");
    expect(
      listFiles(path.join(root, SKILL_DIR, "reference")).filter((f) => /committed|untracked|hidden/.test(f)),
    ).toEqual([]);
    expect(readRecord(root).commit).toBe(master);
    // The checkout is as it was, its index included.
    expect(
      git("status", "--porcelain", "--", "src")
        .split("\n")
        .map((l) => l.trim()),
    ).toEqual(["M src/added.md", "?? src/untracked.md"]);
  });

  it("stops at anything in skills/ that isn't committed, ignored files too", async () => {
    for (const [file, ignored] of [
      ["skills/.personal.release-tmp", false],
      [`${SKILL_DIR}/reference/draft.md`, true],
      [prose, false],
    ] as const) {
      const { root, write, state } = released();
      if (ignored) writeFileSync(path.join(root, ".git/info/exclude"), "draft.md\n");
      write(file, "Mine.");
      const before = state();
      await expect(release(root, build)).rejects.toThrow(file);
      expect(state()).toEqual(before);
    }
  });

  it("stops at a committed edit, addition or deletion it would undo", async () => {
    for (const change of [
      (f: ReturnType<typeof released>) => f.write(prose, "Mine."),
      (f: ReturnType<typeof released>) => f.write("skills/mine.md", "Mine."),
      (f: ReturnType<typeof released>) => rmSync(path.join(f.root, prose)),
    ]) {
      const fixture = released();
      change(fixture);
      fixture.commit();
      const before = fixture.state();
      await expect(release(fixture.root, build)).rejects.toThrow(/as they were released[^]*(outputs|mine)\.md/);
      expect(fixture.state()).toEqual(before);
    }
  });

  it("stops without a valid record; only --first makes the first one", async () => {
    for (const text of [undefined, "{", "[]", '{ "files": {} }']) {
      const { root, write, commit, state } = released();
      if (text === undefined) rmSync(path.join(root, RELEASE_RECORD));
      else write(RELEASE_RECORD, text);
      write(prose, "Mine.");
      commit();
      const before = state();
      await expect(release(root, build)).rejects.toThrow(/released\.json is missing or invalid/);
      expect(state()).toEqual(before);
      if (text !== undefined) await expect(release(root, build, { first: true })).rejects.toThrow(/leave out --first/);
      else {
        await release(root, build, { first: true });
        expect(editedByHand(root)).toEqual([]);
      }
    }
  });

  it("changes nothing when the build or the swap fails", async () => {
    const { root, state } = released();
    const before = state();
    const gives = (name: string, text: string) => async (source: string) => ({
      ...(await build(source)),
      [name]: Buffer.from(text),
    });
    await expect(release(root, gives(prose, "[Gone](gone.md)"))).rejects.toThrow(/broken link to gone\.md/);
    for (const failing of [1, 2]) {
      let n = 0;
      const rename: typeof renameSync = (from, to) => {
        if (++n === failing) throw new Error("disk full");
        renameSync(from, to);
      };
      await expect(release(root, build, { rename })).rejects.toThrow("disk full");
    }
    expect(state()).toEqual(before);
    expect(leftovers(root)).toEqual([]);
    expect(await release(root, build)).toContain(app);
  });
});
