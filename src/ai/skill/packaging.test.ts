import { describe, expect, it } from "vitest";
import { editedByHand } from "../../../scripts/skill-build";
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

  it("the committed skill has at most 512 files of at most 262144 bytes, without long encoded text", () => {
    expect(directoryProblems(SKILL_DIR)).toEqual([]);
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
