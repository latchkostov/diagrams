import { beforeAll, expect, it } from "vitest";
import en from "./en";
import {
  APP_ENTRIES,
  earlyKeyViolations,
  formatViolations,
  readModule,
  readSources,
  surfaceKeyViolations,
  type SourceModule,
} from "../../scripts/i18n-surfaces";
import { catalogBucket, lintSurfaceCatalogs } from "../../scripts/i18n-plugin";

// The build's surface check (scripts/i18n-surfaces.ts): no module can render a key that is neither in core nor in a
// catalog every path to it declares. Builds and `pnpm i18n check` run it; this keeps it honest.

const bucketOf = (key: string) => (key in en ? catalogBucket(key) : undefined);
/** The app's modules, read once: parsing them all takes seconds on a cold run. A test that changes them copies the map. */
let sources: ReturnType<typeof readSources>;
beforeAll(() => {
  sources = readSources(process.cwd());
}, 60_000);

it("finds no key a surface can render before its catalog is ready, across the app", () => {
  const violations = surfaceKeyViolations(sources, APP_ENTRIES, bucketOf);
  expect(formatViolations(violations)).toBe("");
  expect(() => lintSurfaceCatalogs()).not.toThrow();
});

it("rejects a message outside core that is read as its module loads", () => {
  expect(earlyKeyViolations(sources, bucketOf)).toEqual([]);
  const m = readModule(
    "src/a/presets.tsx",
    [
      'import { msg, msg as later, t, t as tr } from "../i18n";',
      'export const early = [{ title: t("collab.presetTitle") }, { title: tr("inspector.resizePreview") }, t("common.retry")];',
      'export const fine = [{ get title() { return t("collab.presetTitle"); } }, msg("inspector.resizePreview"), later("inspector.reverse")];',
      'export const alsoFine = { render: () => t("collab.presetTitle"), title() { return t("collab.presetTitle"); } };',
    ].join("\n"),
    () => false,
  );
  expect(m.early).toEqual(["collab.presetTitle", "inspector.resizePreview", "common.retry"]);
  // A core message is in before any module loads.
  expect(earlyKeyViolations(new Map([["src/a/presets.tsx", m]]), bucketOf)).toHaveLength(2);
});

it("reads a static field, an immediate function and a list callback as part of the module's load", () => {
  const m = readModule(
    "src/a/presets.tsx",
    [
      'import { t } from "../i18n";',
      'class A { static title = t("a.static"); own = t("a.own"); static later = () => t("a.later"); }',
      'const now = (() => t("a.now"))();',
      'const list = ids.map((id) => ({ id, title: t("a.mapped"), get label() { return t("a.getter"); } }));',
      'const render = () => ids.map(() => t("a.rendered"));',
    ].join("\n"),
    () => false,
  );
  expect(m.early).toEqual(["a.static", "a.now", "a.mapped"]);
});

// R-5361b25fac: planning controls render "Advanced", and planning waits only for the simulation catalog.
it("keeps labels shared by planning, inspector and Live controls in core", () => {
  const modules = new Map(sources);
  const planning = [...modules].filter(
    ([file, m]) => file.startsWith("src/planning/") && m.keys.includes("ai.advanced"),
  );
  expect(planning.length).toBeGreaterThan(0);
  expect(catalogBucket("ai.advanced")).toBe("core");
  expect(modules.get("src/planning/lazy.tsx")?.guarded).toEqual([
    { file: "src/planning/ui.ts", catalogs: ["simulation", "inspector"] },
  ]);
});

// The areas that left core: each surface's text arrives with its code, on the import that loads it.
it.each([
  ["src/canvas/inspector/simulationLoaders.ts", "src/canvas/inspector/EdgePanel.tsx", "inspector"],
  ["src/canvas/inspector/simulationLoaders.ts", "src/canvas/inspector/MultiPanel.tsx", "inspector"],
  ["src/canvas/inspector/lazyNodeSettings.tsx", "src/canvas/inspector/NodeSettings.tsx", "inspector"],
  ["src/canvas/Inspector.tsx", "src/canvas/inspector/GroupPanel.tsx", "inspector"],
  ["src/canvas/Inspector.tsx", "src/canvas/inspector/AnnotationPanel.tsx", "inspector"],
  ["src/canvas/Inspector.tsx", "src/canvas/inspector/DiagramPanel.tsx", "inspector"],
  ["src/planning/lazy.tsx", "src/planning/ui.ts", "inspector"],
  ["src/canvas/checks/checksLoaders.ts", "src/checks/ui/ChecksCard.tsx", "checks"],
  ["src/canvas/checks/checksLoaders.ts", "src/canvas/checks/ChecksMarkers.tsx", "checks"],
  ["src/interop/ui/lazyDialogs.tsx", "src/interop/ui/dialogs.tsx", "exports"],
  ["src/interop/ui/lazyDialogs.tsx", "src/interop/ui/passwordDialogs.tsx", "exports"],
  ["src/canvas/CanvasView.tsx", "src/components/ShortcutsDialog.tsx", "shortcuts"],
  ["src/App.tsx", "src/collab/room/index.ts", "collab"],
  ["src/components/lazyStencilAbout.tsx", "src/components/StencilAbout.tsx", "stencilAbout"],
])("fails when %s loads %s without the %s catalog", (loader, surface, bucket) => {
  const modules = new Map(sources);
  const m = modules.get(loader)!;
  expect(m.guarded?.filter((edge) => edge.file === surface).length).toBeGreaterThan(0);
  const guarded = m.guarded!.map((edge) =>
    edge.file === surface ? { ...edge, catalogs: edge.catalogs.filter((c) => c !== bucket) } : edge,
  );
  modules.set(loader, { ...m, guarded });
  const violations = surfaceKeyViolations(modules, APP_ENTRIES, bucketOf).filter((v) => v.bucket === bucket);
  expect(violations.some((v) => v.via.includes(loader) && v.via.includes(surface))).toBe(true);
});

it("keeps the node's name, subtitle and stencil fields free of any optional catalog", () => {
  const modules = new Map(sources);
  for (const file of ["NodeIdentity.tsx", "fields.tsx"])
    for (const key of modules.get(`src/canvas/inspector/${file}`)!.keys) expect(catalogBucket(key), key).toBe("core");
});

const graph = (modules: Record<string, Partial<SourceModule>>) =>
  new Map(
    Object.entries(modules).map(([file, m]) => [file, { keys: [], declares: [], imports: [], dynamic: [], ...m }]),
  );
const buckets: Record<string, string> = { "shell.open": "core", "sim.rate": "simulation", "ai.advanced": "ai" };

it("allows a key under its surface's declaration, through static and dynamic imports", () => {
  const modules = graph({
    main: { dynamic: ["surface"] },
    surface: { declares: ["simulation"], imports: ["fields"], keys: ["shell.open"] },
    fields: { dynamic: ["more"], keys: ["sim.rate"] },
    more: { keys: ["sim.rate"] },
  });
  expect(surfaceKeyViolations(modules, ["main"], (k) => buckets[k])).toEqual([]);
});

it("rejects a key from another surface's catalog, naming the path that lacks it", () => {
  const modules = graph({
    main: { dynamic: ["planning"] },
    planning: { declares: ["simulation"], imports: ["fields"] },
    fields: { keys: ["sim.rate", "ai.advanced"] },
  });
  expect(surfaceKeyViolations(modules, ["main"], (k) => buckets[k])).toEqual([
    { file: "fields", key: "ai.advanced", bucket: "ai", ready: ["simulation"], via: ["main", "planning", "fields"] },
  ]);
});

it("guarantees only what every path declares: a shared module reached from startup gets core", () => {
  const modules = graph({
    main: { imports: ["menu"], dynamic: ["library"] },
    library: { declares: ["simulation"], imports: ["lookup"] },
    menu: { imports: ["lookup"] },
    lookup: { keys: ["sim.rate"] },
  });
  const [violation] = surfaceKeyViolations(modules, ["main"], (k) => buckets[k]);
  expect(violation).toMatchObject({ file: "lookup", ready: [], via: ["main", "menu", "lookup"] });
  modules.get("menu")!.declares = ["simulation"];
  expect(surfaceKeyViolations(modules, ["main"], (k) => buckets[k])).toEqual([]);
});

it("credits withCatalogs to its own import, not to the module that calls it or its other imports", () => {
  const modules = graph({
    main: { keys: ["shell.open"], dynamic: ["other"], guarded: [{ file: "panel", catalogs: ["simulation"] }] },
    panel: { keys: ["sim.rate"], imports: ["fields"] },
    fields: { keys: ["sim.rate"] },
    other: {},
  });
  expect(surfaceKeyViolations(modules, ["main"], (k) => buckets[k])).toEqual([]);
  modules.get("main")!.keys.push("sim.rate");
  modules.get("other")!.imports.push("fields");
  expect(surfaceKeyViolations(modules, ["main"], (k) => buckets[k])).toMatchObject([
    { file: "fields", key: "sim.rate", ready: [], via: ["main", "other", "fields"] },
    { file: "main", key: "sim.rate", ready: [], via: ["main"] },
  ]);
});

it("reads renamed imports and the catalogs awaited with an import()", () => {
  const files = new Set(["src/a/b.ts", "src/a/c.tsx", "src/a/f.ts"]);
  const m = readModule(
    "src/a/b.ts",
    [
      'import { t as tr, msg as later } from "../i18n";',
      'import { t as other } from "./c";',
      'tr("renamed.key"); later("renamed.later"); other("not.a.message");',
      'const load = () => withCatalogs(["simulation", "ai"], import("./f").then((m) => m.Panel));',
      'const bare = () => import("./c");',
    ].join("\n"),
    (file) => files.has(file),
  );
  expect(m).toEqual({
    keys: ["renamed.key", "renamed.later"],
    declares: [],
    imports: ["src/a/c.tsx"],
    dynamic: ["src/a/c.tsx"],
    early: ["renamed.key"],
    guarded: [{ file: "src/a/f.ts", catalogs: ["simulation", "ai"] }],
  });
});

it("reads keys, literal declarations and runtime imports, not types or comments", () => {
  const files = new Set(["src/a/b.ts", "src/a/c.tsx", "src/a/d/index.ts", "src/a/e.ts", "src/a/f.ts"]);
  const m = readModule(
    "src/a/b.ts",
    [
      'import { t } from "../i18n";',
      'import type { X } from "./e";',
      'import { type Y, type Z } from "./f";',
      'import { value, type W } from "./c";',
      'export { thing } from "./d";',
      '// import { gone } from "./e"; t("comment.key")',
      'const later = () => import("./f");',
      'await surfaceCatalogs(["simulation", "ai"]);',
      'useSurfaceCatalogs(["stencils"], open);',
      't("real.key"); msg("other.key"); tRich("rich.key", {});',
    ].join("\n"),
    (file) => files.has(file),
  );
  expect(m).toEqual({
    keys: ["real.key", "other.key", "rich.key"],
    declares: ["simulation", "ai", "stencils"],
    imports: ["src/a/c.tsx", "src/a/d/index.ts"],
    dynamic: ["src/a/f.ts"],
    early: ["real.key", "rich.key"],
  });
});
