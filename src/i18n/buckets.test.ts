import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { coreCatalogs, surfaceCatalogs, catalogs } from "virtual:i18n/catalogs";
import {
  catalogBucket,
  catalogBuckets,
  catalogLocales,
  lintCatalogBuckets,
  numberedKeys,
  readCatalog,
} from "../../scripts/i18n-plugin";
import en from "./en";

it("keeps rule summaries optional and gives gallery copy numeric lookups without changing readiness", () => {
  expect(catalogBucket("planning.routeCount")).toBe("simulation");
  expect(catalogBucket("examples.blackFridaySummary")).toBe("core");
  const numbered = numberedKeys([]);
  for (const key of ["examples.blackFridaySummary", "examples.intro", "examples.run"] as const)
    expect(numbered.has(key)).toBe(true);
});

it("assigns every key exactly once and rejects missing or overlapping prefixes", () => {
  expect(() => lintCatalogBuckets()).not.toThrow();
  expect(() => catalogBucket("newSurface.title")).toThrow("exactly one");
  catalogBuckets.core.push("tutorials");
  try {
    expect(() => lintCatalogBuckets()).toThrow("exactly one");
  } finally {
    catalogBuckets.core.pop();
  }
  expect(catalogBucket("tutorials.loading")).toBe("core");
  expect(catalogBucket("tutorials.runtime.title")).toBe("tutorialTitles");
  expect(catalogBucket("stencil.genericDatabaseName")).toBe("core");
  expect(catalogBucket("autoscaling.minCount")).toBe("simulation");
});

it.each([
  ["inspector.shareOfMessages", "inspector"],
  ["messageTypes.addRule", "inspector"],
  ["routing.addRoute", "inspector"],
  ["workspaceInspector.capacity", "inspector"],
  ["resilienceChecks.budgetName", "checks"],
  ["waitChecks.deadlock", "checks"],
  ["embedDialog.title", "exports"],
  ["shortcuts.nudge", "shortcuts"],
  ["collab.connecting", "collab"],
  // What stays with the shell, and what follows the surface that renders it.
  ["inspector.inspector", "core"],
  ["whatBreaks.open", "core"],
  ["shortcuts.undo", "core"],
  ["fileDialog.loadFailed", "core"],
  ["collab.palette", "core"],
  ["routing.splitShare", "simulation"],
  ["resilienceChecks.shedMetric", "simulation"],
  ["routing.shortcutReorder", "shortcuts"],
  ["stencil.education.postgres.does", "stencils"],
  ["stencil.education.postgres.limits", "stencilAbout"],
  ["stencil.education.messageQueue.does", "stencilAbout"],
  ["stencil.education.doesHeading", "stencilAbout"],
])("%s loads with %s", (key, bucket) => {
  expect(catalogBucket(key)).toBe(bucket);
});

// A message a language hasn't translated reads a sibling's translation (the same English): that sibling must have
// loaded with it, or the surface shows English until some other surface opens.
/**
 * New messages whose English another catalog has already translated. They show English until their own translation
 * lands (they never had one to lose); drop them from here then.
 */
const AWAITING = new Set<string>([
  "trafficImport.perSecond",
  "trafficImport.time",
  "compare.annotationKind",
  "compare.comparison",
  "compare.connections",
  "compare.dotScale",
  "compare.kindEdges",
  "compare.quotaBurst",
  "compare.quotaMethod",
  "challenge.startOver",
  "challenge.stop",
  "challenge.part.checkout",
  "challenge.part.payments",
  "challenge.part.orders",
  "challenge.onCall.connections",
  "whatBreaks.connections",
  "report.simulations",
  "report.connections",
  "report.labelled",
  "loadTest.expectations",
  "loadTest.failureRate",
  "compareRuns.about",
  "compareRuns.again",
  "compareRuns.connection",
  "compareRuns.deadLettered",
  "compareRuns.difference",
  "compareRuns.more",
  "compareRuns.range",
  "compareRuns.same",
  "compareRuns.traffic",
]);

it("keeps a borrowed translation in core or in the borrower's own catalog", () => {
  const locales = catalogLocales().map((code) => ({ code, messages: readCatalog(code) as Record<string, string> }));
  const numbered = numberedKeys(locales.map(({ messages }) => messages)) as Set<string>;
  const groups = new Map<string, string[]>();
  for (const [key, text] of Object.entries(en)) groups.set(text, [...(groups.get(text) ?? []), key]);
  const lost: string[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const key of group) {
      // Borrowing is by English text: a numbered key neither lends nor borrows.
      if (numbered.has(key) || AWAITING.has(key)) continue;
      const own = catalogBucket(key);
      if (own === "standalone") continue;
      for (const { code, messages } of locales) {
        if (messages[key]) continue;
        const lenders = group.filter((sibling) => messages[sibling] && !numbered.has(sibling));
        if (lenders.length && !lenders.some((sibling) => ["core", own].includes(catalogBucket(sibling))))
          lost.push(`${code}: ${key} borrows ${lenders.join(", ")}`);
      }
    }
  }
  expect(lost).toEqual([]);
});

it("never sends the app the Confluence app's text", async () => {
  const forge = Object.keys(en).filter((key) => key.startsWith("viewerForge."));
  expect(forge.length).toBeGreaterThan(0);
  for (const key of forge) expect(catalogBucket(key)).toBe("standalone");
  const ids = Object.keys(en).sort();
  const full = (await catalogs.de()).default;
  for (const key of forge) expect(full[ids.indexOf(key)], key).toBeUndefined();
});

it.each(["de", "ar", "ru", "en-XA"])(
  "%s: core omits optional text and merging restores the full catalog",
  async (code) => {
    const core = (await coreCatalogs[code]()).default;
    const optional = await Promise.all(Object.values(surfaceCatalogs[code]).map((load) => load!()));
    const merged = Object.assign({}, core, ...optional.map((m) => m.default));
    const full = (await catalogs[code]()).default;
    // Compare function source too: ICU plurals and rich placeholders retain the same compiler/helpers.
    const source = (messages: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(messages).map(([k, v]) => [k, String(v)]));
    expect(source(merged)).toEqual(source(full));
    const keys = Object.keys(en).sort();
    expect(core[keys.indexOf("tutorials.runtime.title")]).toBeUndefined();
    expect((core as Record<string, unknown>)[en["tutorials.runtime.title"]]).toBeUndefined();
    expect(Object.keys(core).length).toBeLessThan(Object.keys(full).length);
  },
);

// Shared shell components render before optional catalog readiness on multiple surfaces.
it("keeps every message used by eagerly rendered shell components in core", () => {
  const files = [
    "src/App.tsx",
    "src/components/TopBar.tsx",
    "src/interop/ui/menus.tsx",
    "src/canvas/chrome/ToolRail.tsx",
    "src/canvas/chrome/CanvasControls.tsx",
    "src/canvas/chrome/PrivateBadge.tsx",
    "src/canvas/Inspector.tsx",
    "src/canvas/inspector/DockTabs.tsx",
    "src/components/ModeSwitch.tsx",
    "src/canvas/StartCard.tsx",
    "src/canvas/chrome/CanvasOverlays.tsx",
    "src/ai/ui/events.ts",
    "src/ai/ui/unseen.ts",
  ];
  const optional: string[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const [, key] of source.matchAll(/\b(?:t|msg|tRich)\("([^"]+)"/g))
      if (catalogBucket(key) !== "core") optional.push(`${file}: ${key}`);
  }
  expect(optional).toEqual([]);
});

it("loads command titles separately from tutorial lesson text", async () => {
  const titles = (await surfaceCatalogs.de.tutorialTitles!()).default as Record<string, unknown>;
  const lessons = (await surfaceCatalogs.de.tutorials!()).default as Record<string, unknown>;
  const full = (await catalogs.de()).default as Record<string, unknown>;
  const key = Object.keys(en).sort().indexOf("tutorials.mobileApi.title");
  const lookup = Object.hasOwn(full, key) ? key : en["tutorials.mobileApi.title"];
  expect(String(titles[lookup])).toBe(String(full[lookup]));
  expect(lessons[lookup]).toBeUndefined();
  expect(Object.keys(titles).length).toBeLessThan(Object.keys(lessons).length / 8);
});

it("keeps command discovery messages within its requested catalogs", () => {
  for (const file of ["src/palette/PaletteDialog.tsx", "src/palette/sources.ts", "src/palette/rank.ts"]) {
    for (const [, key] of readFileSync(file, "utf8").matchAll(/\b(?:t|msg|tRich)\("([^"]+)"/g))
      expect(["core", "tutorialTitles", "stencils"], `${file}: ${key}`).toContain(catalogBucket(key));
  }
});
