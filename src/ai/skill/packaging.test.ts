import { describe, expect, it } from "vitest";
import { editedByHand, readRelease } from "../../../scripts/skill-build";
import { LITE_DIR } from "../../../scripts/skill-lite";
import { packageProblems } from "../../../scripts/skill-package";
import { releasedFiles, SKILL_DIR } from "../../../scripts/skill-viewer";
import { directoryProblems } from "./directoryLimits";
import { assembleViewer } from "./files/scripts/lib/viewer.mjs";

describe("directory-readable skill packaging", () => {
  it("the committed skill is exactly what was released together: never hand-edited, never half new", () => {
    expect(
      editedByHand(process.cwd()),
      "only `pnpm skill:release` writes skills/: edit src/ai/skill/files/ and put these back (git checkout origin/master -- skills/)",
    ).toEqual([]);
  });

  it("both committed folders install, and every link in them resolves", () => {
    expect(packageProblems(readRelease(process.cwd()))).toEqual([]);
  });

  it("finds what would break an installed folder, in either one", () => {
    const good = readRelease(process.cwd());
    const broken = (file: string, change: (text: string) => string) =>
      packageProblems({ ...good, [file]: change(good[file].toString()) });
    for (const dir of [SKILL_DIR, LITE_DIR]) {
      const manifest = `${dir}/.claude-plugin/plugin.json`;
      const edit = (fields: object) => (text: string) => JSON.stringify({ ...JSON.parse(text), ...fields });
      for (const entry of ["./missing/", "../", "../livediagrams/reference", "/", ["./"]])
        expect(broken(manifest, edit({ skills: [entry] }))).toEqual([
          `${manifest}: no skill at ${JSON.stringify(entry)}`,
        ]);
      expect(broken(manifest, edit({ skills: [] }))).toEqual([`${manifest}: no skills`]);
      for (const icon of ["./none.png", "/SKILL.md", ["./SKILL.md"]])
        expect(broken(manifest, edit({ icon }))).toEqual([`${manifest}: no icon at ${JSON.stringify(icon)}`]);
      expect(broken(manifest, () => "{")).toContain(`${manifest}: missing, or not JSON`);
      for (const link of [
        "[More](reference/none.md#part)",
        '[More](<reference/none.md> "Title")',
        "[More][id]\n\n[id]: reference/none.md",
      ])
        expect(broken(`${dir}/SKILL.md`, (text) => `${text}\n${link}\n`)).toEqual([
          `${dir}/SKILL.md: broken link to reference/none.md`,
        ]);
      // A link out of the folder works in the repository and nowhere else.
      const outside = `../${dir === SKILL_DIR ? "livediagrams" : "livediagrams-full"}/SKILL.md`;
      expect(broken(`${dir}/SKILL.md`, (text) => `${text}\n[Other](${outside})\n`)).toEqual([
        `${dir}/SKILL.md: broken link to ${outside}`,
      ]);
    }
    expect(packageProblems({ ...good, [`${LITE_DIR}/scripts/run.mjs`]: "#!/usr/bin/env node" })).toHaveLength(2);
    expect(broken(`${LITE_DIR}/SKILL.md`, (text) => `${text}\nRun pnpm install.\n`)).toEqual([
      `${LITE_DIR}/SKILL.md: mentions pnpm`,
    ]);
    expect(broken(`${LITE_DIR}/SKILL.md`, (text) => text + "a b ".repeat(20_000))).toHaveLength(1);
  });

  it("the committed skill has at most 512 files of at most 262144 bytes, without long encoded text", () => {
    for (const dir of [SKILL_DIR, LITE_DIR]) expect(directoryProblems(dir), dir).toEqual([]);
  });

  it("splits at statement boundaries and restores binary fonts and Unicode exactly", () => {
    const code = `var first=${JSON.stringify("a".repeat(150_000))};var second=${JSON.stringify("b".repeat(150_000))};`;
    const font = Buffer.from("wOF2 test font bytes");
    const original = `<style>/* café */ src:url(data:font/woff2;base64,${font.toString("base64")})</style><script>(function(){${code}})();</script>`;
    const files = releasedFiles(process.cwd(), original);
    expect(Object.keys(files).filter((name) => /viewer-\d+\.js$/.test(name))).toHaveLength(2);
    expect(files["scripts/lib/viewer-font-0.woff2"]).toEqual(font);
    expect(assembleViewer((name) => Buffer.from(files[`scripts/lib/${name}`]))).toBe(original);
  });
});
