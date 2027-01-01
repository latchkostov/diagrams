import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";
import { messageKeysAt, selectorsAt, shardCount, type Choice, type E2eMap } from "../../scripts/ci/e2e-select.mjs";
import { decide, fetchMap, outputs, summary } from "../../scripts/ci/e2e-select-cli.mjs";
import { buildMap } from "../../scripts/e2e-map/build.mjs";
import { instrument } from "../../scripts/e2e-map/plugin.mjs";
import { analyse } from "../../scripts/e2e-map/source.mjs";

// A small app: `panel` and `menu` each have a spec, `shell` runs in both, and `LIMITS` is read by the panel only.
const APP = {
  "src/panel.ts": `import { LIMITS } from "./limits";
export function panel() {
  return LIMITS.width;
}
export function unusedByTests() {
  return 1;
}
`,
  "src/limits.ts": `export const LIMITS = {
  width: 10,
};
export const OTHER = 3;
`,
  "src/menu.ts": `import { t } from "./i18n/en";
export function menu() {
  const open = () => "menu-row";
  return open() + t("menu.open");
}
`,
  "src/shell.ts": `export function shell() {
  return 1;
}
`,
  "src/i18n/en.ts": `export default {
  "menu.open": "Open",
  "panel.title":
    "A long title",
};
`,
  "src/app.css": `.menu-row {
  color: red;
}
body {
  margin: 0;
}
`,
  "tests/e2e/helper.ts": "export const help = 1;\n",
  "tests/e2e/panel.spec.ts": 'import { help } from "./helper";\n',
  "tests/e2e/menu.spec.ts": "// menu\n",
  "tests/e2e/other.spec.ts": "// other\n",
  "vite.config.ts": 'import { plugin } from "./scripts/plugin.ts";\n',
  "playwright.config.ts": "",
  "scripts/plugin.ts": "export const plugin = 1;\n",
  "scripts/tool.mjs": "",
  "docs/guide.md": "Hello\n",
};
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const git = (root: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: root,
    encoding: "utf8",
  }).trim();
function write(root: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
}
/** The app as a repository, with the map a nightly run on its first commit would make. */
function app() {
  mkdirSync("tests/.output", { recursive: true });
  const root = mkdtempSync(resolve("tests/.output/e2e-select-"));
  roots.push(root);
  write(root, APP);
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "app");
  const commit = git(root, "rev-parse", "HEAD");
  const ran = (files: Record<string, number[]>) =>
    new Map(Object.entries(files).map(([file, ids]) => [file, new Set(ids)]));
  const map = buildMap({
    root,
    commit,
    specs: ["menu.spec.ts", "other.spec.ts", "panel.spec.ts"],
    hits: new Map([
      ["menu.spec.ts", ran({ "src/menu.ts": [0, 1], "src/shell.ts": [0] })],
      ["other.spec.ts", ran({ "src/shell.ts": [0] })],
      ["panel.spec.ts", ran({ "src/panel.ts": [0], "src/shell.ts": [0] })],
    ]),
    reads: new Map([["other.spec.ts", new Set(["docs/sample.yaml"])]]),
  });
  return { root, commit, map };
}
function decided(files: Record<string, string>, options: { map?: E2eMap; full?: string } = {}) {
  const { root, commit, map } = app();
  write(root, files);
  return decide(root, commit, {
    full: options.full,
    getMap: () => ("map" in options ? { map: options.map, problem: "no map" } : { map }),
  });
}
const specs = (choice: Choice) => (choice.scope === "partial" ? choice.specs.map((s) => s.spec).sort() : choice.scope);
const edit = (file: keyof typeof APP, from: string, to: string) => ({ [file]: APP[file].replace(from, to) });

it("runs the specs that run the changed function, and not the others", () => {
  expect(specs(decided(edit("src/panel.ts", "LIMITS.width", "LIMITS.width + 1")))).toEqual(["panel.spec.ts"]);
  expect(specs(decided(edit("src/menu.ts", '"menu-row"', '"menu-row x"')))).toEqual(["menu.spec.ts"]);
});

it("follows a changed constant to the code that reads it, in other files too", () => {
  expect(specs(decided(edit("src/limits.ts", "width: 10", "width: 12")))).toEqual(["panel.spec.ts"]);
});

it("follows messages by key and styles by class; an app-wide style reaches every spec", () => {
  expect(specs(decided(edit("src/i18n/en.ts", '"Open"', '"Open it"')))).toEqual(["menu.spec.ts"]);
  expect(specs(decided(edit("src/app.css", "red", "blue")))).toEqual(["menu.spec.ts"]);
  expect(decided(edit("src/app.css", "margin: 0", "margin: 1px"))).toMatchObject({ scope: "full" });
  expect([...messageKeysAt(APP["src/i18n/en.ts"], [4])]).toEqual(["panel.title"]);
  expect([
    ...selectorsAt(".a {\n  .b & {\n    top: 0;\n  }\n}\n@media (x) {\n  .c,\n  .d { left: 0; }\n}\n", [3, 8]),
  ]).toEqual([".a .b &", ".c,\n  .d"]);
});

it("runs every spec the pull request changes, and the specs that import a changed helper or read a changed file", () => {
  expect(specs(decided({ "tests/e2e/other.spec.ts": "// changed\n" }))).toEqual(["other.spec.ts"]);
  expect(specs(decided({ "tests/e2e/new.spec.ts": "// new\n" }))).toEqual(["new.spec.ts"]);
  expect(specs(decided({ "tests/e2e/helper.ts": "export const help = 2;\n" }))).toEqual(["panel.spec.ts"]);
  expect(specs(decided({ "docs/sample.yaml": "a: 1\n", "scripts/tool.mjs": "1;\n" }))).toEqual(["other.spec.ts"]);
});

it("always runs a spec the map hasn't seen, or saw fail", () => {
  const { root, commit, map } = app();
  write(root, edit("src/panel.ts", "LIMITS.width", "1"));
  const getMap = () => ({ map: { ...map, incomplete: ["other.spec.ts"] } });
  expect(specs(decide(root, commit, { getMap }))).toEqual(["other.spec.ts", "panel.spec.ts"]);
});

it.each([
  ["pnpm-lock.yaml", "the lockfile"],
  ["package.json", "the scripts"],
  ["vite.config.ts", "the build config"],
  ["scripts/plugin.ts", "a plugin of the build config"],
  ["playwright.config.ts", "the test config"],
  ["tests/e2e/fixtures.ts", "the shared fixtures"],
  [".github/workflows/ci.yml", "the workflow"],
  [".github/actions/e2e/action.yml", "the shard action"],
  ["scripts/ci/e2e-select.mjs", "the decision itself"],
  ["public/robots.txt", "a file nothing is known about"],
  ["src/data.json", "app data nothing is known about"],
])("runs everything for %s (%s)", (file) => {
  const choice = decided({ [file]: "// changed\n" });
  expect(choice).toMatchObject({ scope: "full" });
  expect(summary(choice)).toContain(file);
});

it("runs everything without a map, with the label, or when the change is unknown", () => {
  const change = edit("src/panel.ts", "LIMITS.width", "1");
  expect(decided(change, { map: undefined })).toMatchObject({ scope: "full", reason: "no map" });
  expect(decided(change, { full: "the label full-ci" })).toMatchObject({ scope: "full", reason: "the label full-ci" });
  expect(decided({})).toMatchObject({ scope: "full" });
  const gone = { ...app().map, commit: "a".repeat(40) };
  expect(decided(change, { map: gone })).toMatchObject({ scope: "full" });
});

it("runs no browser test for documentation alone", () => {
  expect(decided({ "docs/guide.md": "Bye\n" }, { map: undefined })).toMatchObject({ scope: "none" });
});

it("sees a pull request that takes a change back, though the map matches it exactly", () => {
  const { root, commit, map } = app();
  write(root, edit("src/panel.ts", "LIMITS.width", "1"));
  git(root, "commit", "-qam", "landed since the map");
  const base = git(root, "rev-parse", "HEAD");
  write(root, { "src/panel.ts": APP["src/panel.ts"] });
  expect(map.commit).toBe(commit);
  expect(specs(decide(root, base, { getMap: () => ({ map }) }))).toEqual(["panel.spec.ts"]);
});

it("names the closest specs first, and always adds the fixed set", () => {
  const { root, commit, map } = app();
  write(root, {
    ...edit("src/shell.ts", "return 1", "return 2"),
    ...edit("src/panel.ts", "LIMITS.width", "1"),
    "tests/e2e/brand.spec.ts": "// start page\n",
    "tests/e2e/smoke.spec.ts": "// smoke\n",
  });
  git(root, "add", "-A");
  git(root, "commit", "-qm", "more");
  const base = git(root, "rev-parse", "HEAD");
  write(root, edit("src/menu.ts", '"menu-row"', '"x"'));
  const known = { ...map, specs: [...map.specs, "brand.spec.ts", "smoke.spec.ts"] };
  const choice = decide(root, base, { getMap: () => ({ map: known }) });
  if (choice.scope !== "partial") throw new Error(choice.scope);
  expect(choice.specs.map((s) => s.spec)).toEqual(["menu.spec.ts", "brand.spec.ts", "smoke.spec.ts"]);
  expect(summary(choice)).toContain("| menu.spec.ts | src/menu.ts |");
  expect(summary(choice)).toContain("always runs");
  expect(specs(decide(root, commit, { getMap: () => ({ map: known }) }))).toBe("full");
});

it("writes outputs the workflow can check, and refuses an empty or odd selection", () => {
  const partial = (names: string[]): Choice => ({
    scope: "partial",
    specs: names.map((spec) => ({ spec, why: "" })),
    seconds: 1,
    of: 3,
  });
  expect(outputs({ scope: "full", reason: "" }, ".").specs).toBe("");
  expect(JSON.parse(outputs({ scope: "full", reason: "" }, ".").shards)).toHaveLength(18);
  expect(JSON.parse(outputs({ scope: "full", reason: "" }, ".", 8).shards)).toHaveLength(8);
  expect(outputs(partial(["smoke.spec.ts"]), ".")).toMatchObject({ scope: "partial", specs: "smoke.spec.ts" });
  expect(() => outputs(partial([]), ".")).toThrow("at least one");
  expect(() => outputs(partial(["a b.spec.ts"]), ".")).toThrow("file name");
  expect(shardCount(1, 1)).toBe(1);
  expect(shardCount(1e6, 4)).toBe(4);
});

it("trusts only a map from this repository's own nightly run on master, and only a fresh one", () => {
  const { root } = app();
  const artifact = {
    id: 5,
    expired: false,
    created_at: "2026-01-01T00:00:00Z",
    workflow_run: { id: 9, head_repository_id: 1, head_branch: "master" },
  };
  const now = Date.parse("2026-01-02T00:00:00Z");
  const fetched = (change: object, run = { path: ".github/workflows/nightly.yml", event: "schedule" }, at = now) =>
    fetchMap(
      root,
      (args) => {
        if (args[0] === "run") throw new Error("downloaded");
        if (args[1].includes("/artifacts")) return JSON.stringify({ artifacts: [{ ...artifact, ...change }] });
        return JSON.stringify(args[1].includes("/runs/") ? run : { id: 1 });
      },
      at,
    ).problem;
  expect(fetched({})).toContain("downloaded");
  const none = "no nightly run";
  expect(fetched({ workflow_run: { ...artifact.workflow_run, head_repository_id: 2 } })).toContain(none);
  expect(fetched({ workflow_run: { ...artifact.workflow_run, head_branch: "feature" } })).toContain(none);
  expect(fetched({ expired: true })).toContain(none);
  expect(fetched({}, { path: ".github/workflows/nightly.yml", event: "pull_request" })).toContain(none);
  expect(fetched({}, { path: ".github/workflows/ci.yml", event: "schedule" })).toContain(none);
  expect(fetched({}, undefined, now + 10 * 86_400_000)).toContain("11 days old");
});

it("instruments every function without moving a line, and leaves lazy imports as they are", () => {
  const code = `"use client";
export const load = () => import("./x");
export const pair = (a: number) => ({ a });
export class C {
  get size() { return 1; }
}
`;
  const out = instrument("src/x.ts", code)?.code ?? "";
  expect(out.split("\n")).toHaveLength(code.split("\n").length);
  expect(out).toContain('() => import("./x")');
  expect(out).toContain("=> (__h&&__h(1),({ a }))");
  expect(out).toContain("{;__h&&__h(2); return 1; }");
  expect(analyse("src/x.ts", code).functions.map((f) => f.lines)).toEqual([
    [2, 2],
    [3, 3],
    [5, 5],
  ]);
});
