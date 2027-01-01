import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { buildSkill, writeSkill } from "../../scripts/skill-build";
import { serializeNative } from "../interop/native";
import { commentsFixture } from "../lab/commentsFixture";
import type { CommentThread } from "../model/types";
import { deleteMessage, editMessage, reply, setResolved, startThread } from "./threads";

const LAST = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
const noon = Date.UTC(2026, 11, 25, 12);

/** What the editor writes, for the agent skill's own check: it must open exactly as written. */
const cases: Record<string, () => CommentThread[]> = {
  "a name longer than the format's": () =>
    startThread(undefined, { target: "orders", targetName: `${"Orders ".repeat(21)}\u202e` }, "Hi", "Ade", noon)
      .comments,
  "a clock behind the file's": () => {
    const old = startThread(undefined, { target: "orders" }, "First", "Mira", noon).comments;
    return startThread(old, { target: "stock" }, "Second", "Ade", noon - 300_000).comments;
  },
  "the last moment there is": () => {
    const a = startThread(undefined, { x: 1e9, y: -1e9 }, "Late", "Ade", LAST);
    const b = reply(a.comments, a.thread, "Later", "Mira", LAST);
    const c = editMessage(b.comments, a.thread, a.message, "Latest", LAST);
    return setResolved(setResolved(c, a.thread, true, "Ade", LAST), a.thread, false, "Ade", LAST);
  },
  "a clock before 1970": () => startThread(undefined, {}, "Early", "Ade", -5).comments,
  "a deleted conversation": () => {
    const a = startThread(undefined, { target: "orders", targetName: "Orders" }, "Hi", "Ade", noon);
    return deleteMessage(setResolved(a.comments, a.thread, true, "Mira", noon + 1), a.thread, a.message, noon + 2);
  },
};

it("what the editor writes passes validate.mjs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "comments-"));
  try {
    // The current validator, not the released copy; it needs no viewer.
    const skill = writeSkill(join(dir, "skill"), await buildSkill(process.cwd(), "<title>no viewer</title>"));
    const files = Object.entries(cases).map(([name, comments]) => {
      const file = join(dir, `${name.replace(/\W+/g, "-")}.diagram.json`);
      writeFileSync(file, serializeNative({ ...commentsFixture(), comments: comments() }));
      return file;
    });
    const { stdout, status } = spawnSync(process.execPath, [join(skill, "scripts/validate.mjs"), ...files], {
      encoding: "utf8",
    });
    expect(stdout.split("\n").filter((l) => l.startsWith("VALID"))).toHaveLength(files.length);
    expect(stdout).not.toMatch(/INVALID|warning:|error:/);
    expect(status).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
