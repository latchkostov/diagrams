import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCountsVisitors, COUNT_PAGE, visitorCountLeaks } from "../../scripts/visitor-counts";

// Which builds contain visitor counts at all (scripts/visitor-counts.ts). Everything else about them is behind this.

const SITE = { VERCEL_ENV: "production", VISITOR_COUNTS: "1" };
const chunk = (code: string) => ({ type: "chunk" as const, code });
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

  it("with counts, only the counting page's script names Vercel's: never the app or the exported viewer", () => {
    expect(visitorCountLeaks({ "visit-count.js": asset("/_vercel/insights/script.js") }, true)).toEqual([]);
    for (const name of ["assets/index.js", "export/interactive-viewer.html"])
      expect(visitorCountLeaks({ [name]: asset("/_vercel/insights/script.js") }, true)).toEqual([name]);
  });

  it("the counting page has no inline script, and nothing in public/ carries it into every copy", () => {
    expect(COUNT_PAGE.match(/<script\b[^>]*>[^<]*<\/script>/g)).toEqual(['<script src="./visit-count.js"></script>']);
    for (const name of readdirSync("public").filter((f) => /\.(?:html|js)$/.test(f)))
      expect(readFileSync(`public/${name}`, "utf8"), name).not.toMatch(/_vercel|visit-count/);
  });
});
