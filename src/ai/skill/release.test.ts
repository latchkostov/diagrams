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
  publishRelease,
  readRecord,
  readRelease,
  releaseCommit,
  RELEASE_RECORD,
  writeSkill,
} from "../../../scripts/skill-build";
import { SKILL_DIR, type ReleaseFs } from "../../../scripts/skill-viewer";

const made = { commit: "c0ffee", date: "2026-12-31" };
const installed = readRelease(process.cwd());
const app = `${SKILL_DIR}/scripts/lib/app.mjs`;
const gone = `${SKILL_DIR}/scripts/lib/icons-9.json`;
const added = `${SKILL_DIR}/scripts/new/icons-8.json`;
const prose = `${SKILL_DIR}/reference/outputs.md`;
/** The release before (its own record included), and the build that replaces it: one file changed, one gone, one new. */
const old = { ...installed, [app]: Buffer.from("old"), [gone]: Buffer.from("[]") };
const fresh = { ...installed, [app]: Buffer.from("new"), [added]: Buffer.from("{}") };

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const folder = () => {
  const root = mkdtempSync(path.join(tmpdir(), "livediagrams-publish-"));
  roots.push(root);
  return root;
};
const released = () => {
  const root = writeSkill(folder(), old);
  writeFileSync(path.join(root, RELEASE_RECORD), JSON.stringify({ ...made, files: hashes(old) }));
  return root;
};
const nodeFs: ReleaseFs = { readFileSync: (f) => readFileSync(f), writeFileSync, renameSync, rmSync, existsSync };
const state = (root: string) => [hashes(readRelease(root)), readFileSync(path.join(root, RELEASE_RECORD), "utf8")];

describe("publishing a release", () => {
  it("writes, adds and removes files with a record that matches them", () => {
    const root = released();
    expect(publishRelease(root, fresh, made)).toEqual([`wrote ${app}`, `removed ${gone}`, `wrote ${added}`]);
    expect(hashes(readRelease(root))).toEqual(hashes(fresh));
    expect(readRecord(root)).toEqual({ ...made, files: hashes(fresh) });
    expect(publishRelease(root, fresh, made)).toBeUndefined();
  });

  it("changes nothing when any step fails, the removal and the record included, and then a retry works", () => {
    const fails = (what: string, method: "renameSync" | "rmSync", target: string) => ({ what, method, target });
    for (const { what, method, target } of [
      fails("a swap", "renameSync", app),
      fails("the removal", "rmSync", gone),
      fails("the record", "renameSync", RELEASE_RECORD),
    ]) {
      const root = released();
      const before = state(root);
      const order: string[] = [];
      const touch = (file: string, from: "renameSync" | "rmSync") => {
        order.push(file);
        if (method === from && file === path.join(root, target)) throw new Error("disk full");
      };
      const fs: ReleaseFs = {
        ...nodeFs,
        renameSync: (from, to) => {
          touch(to, "renameSync");
          renameSync(from, to);
        },
        rmSync: (file, options) => {
          touch(file, "rmSync");
          rmSync(file, options);
        },
      };
      expect(() => publishRelease(root, fresh, made, fs), what).toThrow("disk full");
      if (target === RELEASE_RECORD) expect(order[3]).toBe(path.join(root, RELEASE_RECORD));
      expect(state(root), what).toEqual(before);
      publishRelease(root, fresh, made);
      expect(editedByHand(root), what).toEqual([]);
    }
  });

  it("finishes what a killed release left: staged copies, and files already swapped", () => {
    const root = released();
    for (const file of [app, RELEASE_RECORD]) {
      const { dir, base } = path.parse(path.join(root, file));
      writeFileSync(path.join(dir, `.${base}.release-tmp`), "half");
    }
    writeFileSync(path.join(root, app), fresh[app]);
    rmSync(path.join(root, gone));
    publishRelease(root, fresh, made);
    expect(hashes(readRelease(root))).toEqual(hashes(fresh));
    expect(editedByHand(root)).toEqual([]);
    expect(readdirSync(path.join(root, "skills")).sort()).toEqual([
      "livediagrams",
      "livediagrams-full",
      "released.json",
    ]);
  });

  it("refuses to erase an edit, addition or deletion made by hand", () => {
    for (const change of [
      (root: string) => writeFileSync(path.join(root, prose), "Written here."),
      (root: string) => writeFileSync(path.join(root, `${SKILL_DIR}/reference/mine.md`), "Written here."),
      (root: string) => rmSync(path.join(root, prose)),
    ]) {
      const root = released();
      change(root);
      const before = state(root);
      expect(() => publishRelease(root, fresh, made)).toThrow(/edited by hand[^]*reference\/(outputs|mine)\.md/);
      expect(state(root)).toEqual(before);
    }
  });

  it("refuses a build that wouldn't install", () => {
    const root = released();
    const before = state(root);
    const skill = `${SKILL_DIR}/SKILL.md`;
    const broken = { ...fresh, [skill]: Buffer.from(`${String(fresh[skill])}\n[Gone](reference/gone.md)\n`) };
    expect(() => publishRelease(root, broken, made)).toThrow(/broken link to reference\/gone\.md/);
    expect(state(root)).toEqual(before);
  });
});

describe("the commit a release names", () => {
  it("is the origin/master commit whose sources it has, and nothing else will do", () => {
    const root = folder();
    const git = (...args: string[]) => {
      const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
      if (r.status !== 0) throw new Error(r.stderr);
      return r.stdout;
    };
    const write = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    };
    const commit = () => {
      git("add", "--all");
      git("-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "c");
    };
    git("init", "--quiet");
    write("src/app.ts", "1");
    write("skills/a.md", "1");
    commit();
    git("update-ref", "refs/remotes/origin/master", "HEAD");
    const master = git("rev-parse", "HEAD").trim();
    expect(releaseCommit(git)).toBe(master);

    // A release branch has the last release, committed or not, and its notes.
    write("skills/a.md", "2");
    write("docs/note.md", "1");
    commit();
    write("skills/a.md", "3");
    expect(releaseCommit(git)).toBe(master);

    write("src/app.ts", "2");
    expect(() => releaseCommit(git)).toThrow(/Commit or remove[^]*src\/app\.ts/);
    git("add", "src/app.ts");
    expect(() => releaseCommit(git)).toThrow(/Commit or remove/);
    write("src/app.ts", "1");
    git("add", "src/app.ts");
    write("src/new.ts", "1");
    expect(() => releaseCommit(git)).toThrow(/Commit or remove[^]*src\/new\.ts/);
    commit();
    expect(() => releaseCommit(git)).toThrow(/sources of its own[^]*src\/new\.ts/);
  });
});
