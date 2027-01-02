import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCountsVisitors, COUNT_PAGE, noVisitorCounts, visitorCountLeaks } from "../../scripts/visitor-counts";
import { zipSkill } from "../../scripts/skill-zip";
import { offlineBuildEnv } from "../../scripts/offline-package";
import { build } from "vite";

// Which builds contain visitor counts at all (scripts/visitor-counts.ts). Everything else about them is behind this.

const SITE = { VERCEL_ENV: "production", VISITOR_COUNTS: "1" };
const chunk = (code: string, modules: Record<string, { renderedLength: number }> = {}) => ({
  type: "chunk" as const,
  code,
  modules,
});
const asset = (source: string | Uint8Array) => ({ type: "asset" as const, source });

describe("which builds count visitors", () => {
  it("livediagrams.dev's production build, once its owner has set VISITOR_COUNTS=1", () => {
    expect(buildCountsVisitors("build", SITE, true)).toBe(true);
  });

  it("no other: self-hosted (on Vercel too), previews, development, tests", () => {
    expect(buildCountsVisitors("build", {}, true)).toBe(false);
    expect(buildCountsVisitors("build", { VERCEL_ENV: "production" }, true)).toBe(false);
    expect(buildCountsVisitors("build", { VISITOR_COUNTS: "1" }, true)).toBe(false);
    expect(buildCountsVisitors("build", { ...SITE, VERCEL_ENV: "preview" }, true)).toBe(false);
    expect(buildCountsVisitors("build", { ...SITE, VERCEL_ENV: "development" }, true)).toBe(false);
    expect(buildCountsVisitors("serve", SITE, true)).toBe(false);
    expect(buildCountsVisitors("build", { ...SITE, VITEST: "true" }, true)).toBe(false);
  });

  it("the one switch turns it off everywhere, the e2e build included", () => {
    expect(buildCountsVisitors("build", SITE, false)).toBe(false);
    expect(buildCountsVisitors("build", { VITE_E2E: "1" }, false)).toBe(false);
  });
});

describe("what a build may contain", () => {
  it("without counts, a build that mentions any of it fails", () => {
    const clean = {
      "assets/index.js": chunk("run()"),
      "index.html": asset("<html>"),
      "logo.png": asset(new Uint8Array(4)),
    };
    expect(visitorCountLeaks(clean, false)).toEqual([]);
    const leaky = {
      "visit-count.js": asset("x"),
      "a.js": chunk('"/visit-count.html"'),
      "b.js": chunk('"/_vercel/insights/script.js"'),
      "c.js": chunk('"diagrams.visits.v1"'),
      "export/viewer.html": asset(Buffer.from("<script src=/_vercel/insights/script.js>")),
    };
    expect(visitorCountLeaks({ ...clean, ...leaky }, false)).toEqual(Object.keys(leaky));
  });

  it("without counts, their modules are found by themselves, whatever the code says", () => {
    const of = (id: string, renderedLength = 9) => ({ "a.js": chunk("minified()", { [id]: { renderedLength } }) });
    for (const id of ["/r/src/visits/site.ts", "C:\\r\\src\\visits\\count.ts", "/r/src/static/visitCount.ts"])
      expect(visitorCountLeaks(of(id), false), id).toEqual(["a.js"]);
    // Dropped by the bundler: imported, but nothing of it in the file.
    expect(visitorCountLeaks(of("/r/src/visits/site.ts", 0), false)).toEqual([]);
    expect(visitorCountLeaks(of("/r/src/visits/site.ts"), true)).toEqual([]);
  });

  it("no kind of file is skipped: styles, modules, binary and zipped ones", async () => {
    const zip = (text: string) => zipSkill([{ name: "scripts/a.mjs", data: Buffer.from(text) }], "livediagrams", false);
    const dirty = {
      "skill/scripts/run.mjs": asset(Buffer.from('"/visit-count.html"')),
      "assets/index.css": asset(Buffer.from(".visit-notice{}")),
      "livediagrams-skill.zip": asset(await zip('"diagrams.visits.v1"')),
      "data.bin": asset(Buffer.from("\0\0_vercel/insights\0")),
    };
    expect(visitorCountLeaks(dirty, false)).toEqual(Object.keys(dirty));
    expect(visitorCountLeaks({ "livediagrams-skill.zip": asset(await zip("clean")) }, false)).toEqual([]);
    // A zip this can't open isn't trusted.
    const sealed = await zip("clean");
    sealed.writeUInt16LE(99, 8);
    expect(visitorCountLeaks({ "a.zip": asset(sealed) }, false)).toEqual(["a.zip"]);
    // With counts, the app's styles may have the line; what the site hands out still may not.
    const { "assets/index.css": css, ...handedOut } = dirty;
    expect(visitorCountLeaks({ "assets/index.css": css }, true)).toEqual([]);
    expect(visitorCountLeaks(handedOut, true)).toEqual(Object.keys(handedOut));
  });

  it("with counts, the exported viewer still may not mention any of it", () => {
    for (const text of ["/visit-count.html", "diagrams.visits.v1", "_vercel/insights", "visit-notice"])
      expect(visitorCountLeaks({ "export/interactive-viewer.html": asset(text) }, true), text).toHaveLength(1);
  });

  it("with counts, only the counting page's script names Vercel's: never the app or the exported viewer", () => {
    expect(visitorCountLeaks({ "visit-count.js": asset("/_vercel/insights/script.js") }, true)).toEqual([]);
    for (const name of ["assets/index.js", "export/interactive-viewer.html"])
      expect(visitorCountLeaks({ [name]: asset("/_vercel/insights/script.js") }, true)).toEqual([name]);
  });

  it("a viewer build stops at one of their modules, though nothing in the file names it", async () => {
    const viewerWith = (input: string) =>
      build({
        configFile: false,
        logLevel: "silent",
        publicDir: false,
        plugins: [noVisitorCounts()],
        build: { write: false, lib: { entry: input, formats: ["es"] } },
      });
    await expect(viewerWith("src/visits/choice.ts")).rejects.toThrow("Visitor counts in an exported viewer");
    await expect(viewerWith("src/lib/modalLayers.ts")).resolves.toBeDefined();
    expect(readFileSync("vite.config.ts", "utf8")).toMatch(/interactiveViewer\(\(\) => \[[^\]]*noVisitorCounts\(\)/);
    expect(readFileSync("scripts/viewer-bundle.ts", "utf8")).toContain("noVisitorCounts(),");
  }, 30_000);

  it("the counting page has no inline script, and nothing in public/ carries it into every copy", () => {
    const [, script, ...others] = COUNT_PAGE.toLowerCase().split("<script");
    expect(script.startsWith(' src="./visit-count.js"></script>')).toBe(true);
    expect(others).toEqual([]);
    for (const name of readdirSync("public").filter((f) => /\.(?:html|js)$/.test(f)))
      expect(readFileSync(`public/${name}`, "utf8"), name).not.toMatch(/_vercel|visit-count/);
  });
});

describe("a company's own copy", () => {
  const shell = { ...SITE, PATH: process.env.PATH };

  it("package:offline builds without them in a shell set up for livediagrams.dev", () => {
    const env = offlineBuildEnv(shell, {});
    expect(buildCountsVisitors("build", shell, true)).toBe(true);
    expect(buildCountsVisitors("build", env, true)).toBe(false);
  });

  // The scripts themselves, with a stand-in for pnpm that says which environment the build would have had.
  it.skipIf(process.platform === "win32").each(["build-internal", "build-container"])(
    "%s does too",
    (script) => {
      const dir = mkdtempSync(join(tmpdir(), "visitor-counts-"));
      try {
        writeFileSync(join(dir, "pnpm"), '#!/bin/sh\necho "build:[$VERCEL_ENV][$VISITOR_COUNTS]"\n');
        chmodSync(join(dir, "pnpm"), 0o755);
        const env = { ...process.env, ...SITE, BUILD_PROFILE: "public", PATH: `${dir}:${shell.PATH}` };
        const run = spawnSync(process.execPath, [`scripts/${script}.mjs`], { env, encoding: "utf8" });
        expect(run.stdout, run.stderr).toContain("build:[][]");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
