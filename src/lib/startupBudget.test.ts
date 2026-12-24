import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { expect, it, onTestFinished } from "vitest";
import { checkStartupSizes, STARTUP_BUDGET, startupFiles, startupSizes } from "../../scripts/startup-budget.mjs";

const html = (base: string) => `<!doctype html>
<script>theme()</script>
<script type="module" crossorigin src="${base}assets/index-a.js"></script>
<link rel="modulepreload" crossorigin href="${base}assets/shell-b.js">
<link rel="modulepreload" crossorigin href="${base}assets/native-c.js">
<link rel="stylesheet" crossorigin href="${base}assets/index-d.css">`;

it("lists the entry and everything index.html preloads, for relative and root paths", () => {
  const files = ["assets/index-a.js", "assets/shell-b.js", "assets/native-c.js"];
  expect(startupFiles(html("./"))).toEqual(files);
  expect(startupFiles(html("/"))).toEqual(files);
  expect(() => startupFiles("<script>theme()</script>")).toThrow("0 module entry scripts");
});

it("counts preloaded chunks, so code moved out of a small entry still counts", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "diagrams-startup-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "index.html"), html("./"));
  // Random bytes don't compress, so the preloaded chunk alone is over the budget.
  const shell = randomBytes(STARTUP_BUDGET + 1);
  writeFileSync(path.join(dir, "assets/index-a.js"), 'import "./shell-b.js";');
  writeFileSync(path.join(dir, "assets/shell-b.js"), shell);
  writeFileSync(path.join(dir, "assets/native-c.js"), "export {};");
  const sizes = startupSizes(dir);
  expect(sizes).toHaveLength(3);
  expect(sizes[0]).toEqual({ file: "assets/shell-b.js", gzip: gzipSync(shell, { level: 9 }).length });
  expect(() => checkStartupSizes(sizes)).toThrow("largest: assets/shell-b.js");
});

it("accepts the exact budget and rejects one byte more across files", () => {
  expect(
    checkStartupSizes([
      { file: "a.js", gzip: STARTUP_BUDGET - 1 },
      { file: "b.js", gzip: 1 },
    ]),
  ).toBe(STARTUP_BUDGET);
  expect(() =>
    checkStartupSizes([
      { file: "a.js", gzip: STARTUP_BUDGET },
      { file: "b.js", gzip: 1 },
    ]),
  ).toThrow("startup budget");
});
