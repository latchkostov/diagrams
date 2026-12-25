import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import en from "../../src/i18n/en";
import { planningP3Fixture } from "../../src/lab/planningP3Fixture";
import { test, expect, gotoCanvas, STORAGE_KEYS, waitForStableViewport } from "./fixtures";
import { chunk, holdChunk } from "./chunk";
import { openSurface, surfaceChunk } from "./lazy-surface-helpers";
import { catalogRequest as catalog } from "../../scripts/e2e-catalog";
import { ROOM_TAB_KEY } from "../../src/lib/roomEntry";
import { catalogBuckets, surfaceBuckets, type SurfaceCatalog } from "../../src/i18n/bucketManifest";

const translations = (code: string) =>
  JSON.parse(readFileSync(`src/i18n/locales/${code}.json`, "utf8")) as Record<string, string>;

for (const code of ["de", "ar", "ru"]) {
  test(`${code}: first canvas renders while every optional catalog is held`, async ({ page }) => {
    await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), code);
    const held = await holdChunk(page, catalog(code, surfaceBuckets.join("|")));
    try {
      await gotoCanvas(page, "kafka-order-pipeline");
      const words = JSON.parse(readFileSync(`src/i18n/locales/${code}.json`, "utf8")) as Record<string, string>;
      await expect(page.getByTestId("file-button")).toContainText(words["file.menu"]);
      expect(await page.evaluate(() => document.documentElement.lang)).toBe(code);
      await page.getByTestId("view-button").click();
      await expect(page.getByTestId("theme-toggle")).toContainText(words["htmlExport.theme"]);
      await page.getByTestId("theme-toggle").hover();
      await expect(page.getByTestId("theme-light")).toContainText(words["htmlExport.light"]);
      await expect(page.getByTestId("theme-dark")).toContainText(words["htmlExport.dark"]);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.getByTestId("node-orders").click();
      await expect(page.getByTestId("dock-tab-ai")).toContainText(words["ai.aI"]);
      // Naming a node waits for no catalog: the fields' own labels come with the shell.
      await expect(page.getByTestId("inspector-field-label")).toBeVisible();
      await expect(page.getByTestId("inspector")).toContainText(words["inspector.stencil"]);
    } finally {
      held.release();
    }
  });
}

const cases = [
  { id: "tutorial.app", bucket: "tutorials", pending: "tutorial-app-loading", ready: "tutorial-start" },
  { id: "canvas.stencils", bucket: "stencils", pending: "palette-loading", ready: "palette-item-generic.database" },
  {
    id: "inspector.simulation",
    bucket: "simulation",
    pending: "inspector.simulation-loading",
    ready: "inspector-section-node-simulation",
  },
] as const;
for (const code of ["de", "ar"]) {
  const words = JSON.parse(readFileSync(`src/i18n/locales/${code}.json`, "utf8")) as Record<string, string>;
  for (const surface of cases) {
    test(`${code}: ${surface.id} holds its catalog, recovers with Retry and preserves interaction`, async ({
      page,
    }) => {
      await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), code);
      const held = await holdChunk(page, catalog(code, surface.bucket));
      try {
        await openSurface(page, surface.id);
        await expect.poll(held.requested).toBe(true);
        await expect(page.getByTestId(surface.pending)).toBeVisible();
        await expect(page.getByTestId(surface.ready)).toHaveCount(0);
        await expect(page.getByTestId(surface.pending)).toContainText(
          words[surface.id === "tutorial.app" ? "tutorials.loading" : "common.loading"],
        );
        expect(await page.evaluate(() => document.documentElement.dir)).toBe(code === "ar" ? "rtl" : "ltr");
        expect(await page.evaluate(() => getComputedStyle(document.body).cursor)).not.toMatch(/wait|progress/);
        if (surface.id === "canvas.stencils") {
          await page.getByTestId("palette-toggle").click();
          await page.getByTestId("palette-search").fill("generic.database");
          await expect(page.getByTestId("palette-search")).toBeFocused();
        }
        if (surface.id === "inspector.simulation") {
          await expect(page.getByTestId("inspector-field-label")).toBeFocused();
          await page.getByTestId("inspector-field-label").fill("Caller translated later");
          await expect(page.getByTestId("node-caller")).toContainText("Caller translated later");
        }
        if (code === "de" && surface.id === "canvas.stencils") {
          await page.getByTestId("file-button").click();
          await page.getByTestId("file-more-formats").click();
          await page.getByTestId("export-image").click();
          await page.getByTestId("image-options-toggle").click();
          await page.getByTestId("image-format-svg").click();
          const download = page.waitForEvent("download");
          await page.getByTestId("image-export").click();
          const svg = await download;
          expect(svg.suggestedFilename()).toMatch(/\.svg$/);
          expect(await svg.failure()).toBeNull();
          await page.keyboard.press("Escape");
        }
        // These optional editing surfaces never block image export/recording readiness.
        await page.evaluate(async () => {
          await window.__lazySurfaces?.ensureLoaded();
        });
        held.fail = true;
        held.release();
        await expect(page.getByTestId("lazy-load-retry")).toBeVisible();
        await expect(page.getByTestId("lazy-load-retry")).toHaveText(words["common.retry"]);
        await expect(page.getByTestId("toast").filter({ has: page.getByTestId("lazy-load-retry") })).toContainText(
          words["ai.loadFailed"],
        );
        await expect(page.getByTestId(surface.ready)).toHaveCount(0);
        held.fail = false;
        await page.getByTestId("lazy-load-retry").click();
        await expect(page.getByTestId(surface.ready)).toBeVisible();
        await expect(page.getByTestId(surface.pending)).toHaveCount(0);
        if (surface.id === "canvas.stencils") {
          await expect(page.getByTestId(surface.ready)).toContainText(words["stencil.genericDatabaseName"]);
          await expect(page.getByTestId(surface.ready)).toHaveAttribute(
            "title",
            `${words["stencil.genericDatabaseName"]} (${words["stencil.vendorGeneric"]})\n${words["stencil.genericDatabaseDescription"]}`,
          );
          await expect(page.getByTestId("palette-search")).toHaveValue("generic.database");
          await expect(page.getByTestId("palette-search")).toBeFocused();
        } else if (surface.id === "tutorial.app") {
          await expect(page.getByTestId("tutorial-app")).toContainText(words["tutorials.mobileApi.title"]);
          await expect(page.getByTestId("tutorial-start")).toBeFocused();
        } else {
          await expect(page.getByTestId(surface.ready)).toContainText(
            words["inspector.simulation"] ?? en["inspector.simulation"],
          );
          await expect(page.getByTestId("inspector-field-label")).toHaveValue("Caller translated later");
          // R-c7c8e8fd1b: the deferred catalog's own field labels, not just the core section title.
          const concurrency = page.getByTestId("inspector-unit-concurrency");
          if (!(await concurrency.isVisible())) await page.getByTestId("inspector-section-node-simulation").click();
          await expect(concurrency).toContainText(words["inspector.concurrency"] ?? en["inspector.concurrency"]);
          if (code === "ar") expect(words["inspector.concurrency"]).not.toBe(en["inspector.concurrency"]);
        }
      } finally {
        held.release();
      }
    });
  }
}

for (const code of ["de", "ar"]) {
  const words = JSON.parse(readFileSync(`src/i18n/locales/${code}.json`, "utf8")) as Record<string, string>;
  for (const surface of ["gallery", "commands"] as const) {
    test(`${code}: ${surface} retries a failed catalog without reloading the page`, async ({ page }) => {
      await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), code);
      const held = await holdChunk(page, catalog(code, "stencils"));
      try {
        if (surface === "gallery") await page.goto("./?view=gallery");
        else {
          await gotoCanvas(page, "kafka-order-pipeline");
          await page.keyboard.press("ControlOrMeta+k");
        }
        await expect.poll(held.requested).toBe(true);
        const pending = surface === "gallery" ? "view-loading" : "lazy-dialog-loading";
        const retry = surface === "gallery" ? "view-load-retry" : "lazy-dialog-retry";
        await expect(page.getByTestId(pending)).toContainText(words["common.loading"]);
        held.fail = true;
        held.release();
        await expect(page.getByTestId(retry)).toHaveText(words["common.retry"]);
        await expect(page.getByTestId(surface === "gallery" ? "view-loading" : "lazy-dialog-error")).toContainText(
          words["fileDialog.loadFailed"],
        );
        held.fail = false;
        if (surface === "commands") {
          await page.getByTestId(retry).focus();
          await page.keyboard.press("Enter");
        } else await page.getByTestId(retry).click();
        if (surface === "gallery") {
          await page.getByTestId("gallery-search").fill("generic.database");
          await expect(page.getByTestId("stencil-tile-generic.database")).toContainText(
            words["stencil.genericDatabaseDescription"],
          );
        } else {
          await expect(page.getByTestId("command-input")).toBeFocused();
          await page.getByTestId("command-input").fill("generic.database");
          await expect(page.getByTestId("command-palette")).toContainText(words["stencil.genericDatabaseName"]);
        }
        await expect(page.getByTestId(retry)).toHaveCount(0);
      } finally {
        held.release();
      }
    });
  }
  test(`${code}: command discovery leaves lesson translations deferred`, async ({ page }) => {
    await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), code);
    const lessons = await holdChunk(page, catalog(code, "tutorials"));
    try {
      await gotoCanvas(page, "kafka-order-pipeline");
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByTestId("command-input")).toBeFocused();
      await page.getByTestId("command-input").fill(words["tutorials.mobileApi.title"]);
      await expect(page.getByTestId("command-palette")).toContainText(
        words["tutorials.command"].replace("{title}", words["tutorials.mobileApi.title"]),
      );
      expect(lessons.requested()).toBe(false);
    } finally {
      lessons.release();
    }
  });
}

// R-2a2de5cb73: quick-add and Change stencil rank translated stencil descriptions, so their search waits for them.
for (const code of ["de", "ar"]) {
  const words = translations(code);
  for (const menu of ["quick-add", "stencil-picker"] as const) {
    test(`${code}: ${menu} search waits for stencil metadata, recovers with Retry and finds by description`, async ({
      page,
    }) => {
      await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), code);
      const held = await holdChunk(page, catalog(code, "stencils"));
      try {
        await gotoCanvas(page, "kafka-order-pipeline");
        await waitForStableViewport(page);
        await page.getByTestId("node-payments").click();
        if (menu === "quick-add") await page.keyboard.press("Alt+ArrowRight");
        else await page.getByTestId("inspector-field-stencil").click();
        const search = page.getByTestId(`${menu}-search`);
        await expect(search).toBeFocused();
        await expect.poll(held.requested).toBe(true);
        const description = words["stencil.genericDatabaseDescription"];
        await search.fill(description);
        const row = page.getByTestId(
          `context-menu-item-${menu === "quick-add" ? "quick-add" : "pick-stencil"}:generic.database`,
        );
        await expect(page.getByTestId(`${menu}-search-loading`)).toHaveText(words["common.loading"]);
        await expect(row).toHaveCount(0);
        await expect(page.getByTestId(menu)).not.toContainText(words["menu.noMatches"] ?? en["menu.noMatches"]);
        held.fail = true;
        held.release();
        await expect(page.getByTestId(`${menu}-search-retry`)).toHaveText(words["common.retry"]);
        await expect(page.getByTestId(`${menu}-search-failed`)).toContainText(words["fileDialog.loadFailed"]);
        await expect(row).toHaveCount(0);
        held.fail = false;
        await expect(search).toBeFocused();
        await search.press("Enter");
        await expect(row).toBeVisible();
        await expect(row).toContainText(words["stencil.genericDatabaseName"]);
        await expect(page.getByTestId(`${menu}-search-loading`)).toHaveCount(0);
        await expect(search).toHaveValue(description);
      } finally {
        held.release();
      }
    });
  }
}

// R-5361b25fac: planning controls share "Advanced" with the inspector and Live; it never waits for the AI catalog.
for (const code of ["de", "ar"]) {
  const words = translations(code);
  test(`${code}: planning controls are translated while the AI catalog is held`, async ({ page }) => {
    const d = planningP3Fixture("stripe");
    await page.addInitScript(
      ({ key, d, locale }) => {
        localStorage.setItem(key, JSON.stringify(d));
        localStorage.setItem("diagrams.locale", locale);
        localStorage.setItem("diagrams.inspector.open.v1", JSON.stringify({ "node-simulation": true }));
      },
      { key: STORAGE_KEYS.autosavePrefix + "kafka-order-pipeline", d, locale: code },
    );
    const ai = await holdChunk(page, catalog(code, "ai"));
    const simulation = await holdChunk(page, catalog(code, "simulation"));
    try {
      await gotoCanvas(page, "kafka-order-pipeline");
      await waitForStableViewport(page);
      await page.getByTestId("node-api").click();
      await expect.poll(simulation.requested).toBe(true);
      await expect(page.getByTestId("admission-advanced-toggle")).toHaveCount(0);
      simulation.release();
      await expect(page.getByTestId("admission-advanced-toggle")).toContainText(words["ai.advanced"]);
      expect(words["ai.advanced"]).not.toBe(en["ai.advanced"]);
      await expect(page.getByTestId("admission-rate")).toBeVisible();
    } finally {
      simulation.release();
      ai.release();
    }
  });
}

// R-49ad249fb4: while the palette's catalogs download, its loading dialog's Close works from the keyboard.
for (const code of ["de", "ar"]) {
  for (const key of ["Enter", "Space"] as const) {
    test(`${code}: the loading command palette closes with ${key} on Close, and never runs a command`, async ({
      page,
    }) => {
      await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), code);
      const held = await holdChunk(page, catalog(code, "stencils"));
      try {
        await gotoCanvas(page, "kafka-order-pipeline");
        await page.getByTestId("canvas-wrap").focus();
        const before = page.url();
        await page.keyboard.press("ControlOrMeta+k");
        await expect(page.getByTestId("lazy-dialog-loading")).toBeVisible();
        await expect.poll(held.requested).toBe(true);
        const close = page.getByTestId("lazy-dialog-close");
        for (let i = 0; i < 4 && !(await close.evaluate((el) => el === document.activeElement)); i++)
          await page.keyboard.press("Tab");
        await expect(close).toBeFocused();
        await page.keyboard.press(key);
        await expect(page.getByTestId("lazy-dialog")).toHaveCount(0);
        held.release();
        await page.evaluate(async () => {
          await window.__lazySurfaces?.ensureLoaded();
        });
        await expect(page.getByTestId("command-palette")).toHaveCount(0);
        await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
        expect(page.url()).toBe(before);
        // The palette released its capture: it opens again and takes typing.
        await page.keyboard.press("ControlOrMeta+k");
        await expect(page.getByTestId("command-input")).toBeFocused();
      } finally {
        held.release();
      }
    });
  }
}

// R-772d092ba0: a surface waiting on the old language's catalog follows a language switch, and never hangs or fails.
async function chooseLanguage(page: Page, code: string) {
  await page.getByTestId("view-button").click();
  await page.getByTestId("view-language").click();
  await page.getByTestId(`language-option-${code}`).click();
  await expect(page.getByTestId(`language-option-${code}`)).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("language-done").click();
}
for (const [from, to] of [
  ["de", "en"],
  ["de", "ar"],
  ["ar", "de"],
] as const) {
  test(`${from} to ${to}: a simulation section held on the old catalog follows the switch and ignores that request's failure`, async ({
    page,
  }) => {
    await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), from);
    const held = await holdChunk(page, catalog(from, "simulation"));
    try {
      await openSurface(page, "inspector.simulation");
      await expect.poll(held.requested).toBe(true);
      await expect(page.getByTestId("inspector.simulation-loading")).toBeVisible();
      await chooseLanguage(page, to);
      expect(await page.evaluate(() => document.documentElement.lang)).toBe(to);
      await expect(page.getByTestId("inspector-section-node-simulation")).toBeVisible();
      await expect(page.getByTestId("inspector.simulation-loading")).toHaveCount(0);
      const words: Record<string, string | undefined> = to === "en" ? en : translations(to);
      const concurrency = page.getByTestId("inspector-unit-concurrency");
      if (!(await concurrency.isVisible())) await page.getByTestId("inspector-section-node-simulation").click();
      await expect(concurrency).toContainText(words["inspector.concurrency"] ?? en["inspector.concurrency"]);
      held.fail = true;
      held.release();
      await page.evaluate(async () => {
        await window.__lazySurfaces?.ensureLoaded();
      });
      await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
      await expect(page.getByTestId("inspector-section-node-simulation")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.lang)).toBe(to);
    } finally {
      held.release();
    }
  });
}

// The areas that left core (docs/I18N.md): each opens with its text, or shows its placeholder until the text is in.

/** Records every text and label the page ever shows, so a flash of English counts even if it's gone a frame later. */
async function recordText(page: Page) {
  await page.addInitScript(() => {
    const seen = new Set<string>();
    (window as unknown as { __seenText: Set<string> }).__seenText = seen;
    const read = (node: Node) => {
      const at = node instanceof Element ? node : node.parentElement;
      if (at?.closest('[data-testid="boot"]')) return;
      if (node.nodeType === Node.TEXT_NODE) seen.add((node.nodeValue ?? "").trim());
      if (!(node instanceof Element)) return;
      for (const name of ["aria-label", "title", "placeholder"]) seen.add(node.getAttribute(name)?.trim() ?? "");
      node.childNodes.forEach(read);
    };
    new MutationObserver((records) => {
      for (const r of records)
        if (r.type === "childList") r.addedNodes.forEach(read);
        else read(r.target);
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
}
/** The English of a catalog's messages (or its raw keys) that the page showed although the language translates them. */
async function untranslated(page: Page, code: string, bucket: SurfaceCatalog) {
  const words = translations(code);
  const native = new Set(Object.values(words));
  const english = Object.entries(en as Record<string, string>)
    .filter(([key]) => (catalogBuckets[bucket] as readonly string[]).includes(key.split(".")[0]))
    .filter(([key, text]) => words[key] && !native.has(text))
    .flatMap(([key, text]) => [key, text]);
  return page.evaluate((candidates) => {
    const { __seenText: seen } = window as unknown as { __seenText: Set<string> };
    return candidates.filter((text) => seen.has(text));
  }, english);
}

interface MovedSurface {
  name: string;
  bucket: SurfaceCatalog;
  open(page: Page): Promise<void>;
  /** What stands in while it loads; none: nothing shows yet. */
  pending?: string;
  retry: string;
  retryKey?: keyof typeof en;
  ready: string;
  /** Messages of its catalog that it shows as text. */
  keys: (keyof typeof en)[];
}
const openCanvas = async (page: Page) => {
  await gotoCanvas(page, "kafka-order-pipeline");
  await waitForStableViewport(page);
};
const moved: MovedSurface[] = [
  {
    name: "edge inspector",
    bucket: "inspector",
    open: (page) => openSurface(page, "inspector.edge"),
    pending: "inspector-edge-loading",
    retry: "inspector-edge-retry",
    retryKey: "hover.retry",
    ready: "inspector-reverse",
    keys: ["inspector.relationship"],
  },
  {
    name: "shortcuts sheet",
    bucket: "shortcuts",
    open: async (page) => {
      await openCanvas(page);
      await page.getByTestId("canvas-wrap").focus();
      await page.keyboard.press("?");
    },
    pending: "lazy-dialog-loading",
    retry: "lazy-dialog-retry",
    ready: "shortcuts-dialog",
    keys: ["shortcuts.nudge", "shortcuts.group.clipboard"],
  },
  {
    name: "paste dialog",
    bucket: "exports",
    open: async (page) => {
      await openCanvas(page);
      await page.getByTestId("file-button").click();
      await page.getByTestId("file-import-from").click();
      await page.getByTestId("import-paste").click();
    },
    pending: "lazy-dialog-loading",
    retry: "lazy-dialog-retry",
    ready: "paste-dialog",
    keys: ["fileDialog.readClipboard", "fileDialog.import"],
  },
  {
    name: "Checks card",
    bucket: "checks",
    open: (page) => openSurface(page, "canvas.check-markers"),
    retry: "lazy-load-retry",
    ready: "checks-card",
    keys: [],
  },
];
for (const code of ["de", "ar"]) {
  const words = translations(code);
  for (const surface of moved)
    test(`${code}: the ${surface.name} never shows English while its catalog is held, and Retry recovers it`, async ({
      page,
    }) => {
      await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), code);
      await recordText(page);
      const held = await holdChunk(page, catalog(code, surface.bucket));
      try {
        await surface.open(page);
        await expect.poll(held.requested).toBe(true);
        if (surface.pending) await expect(page.getByTestId(surface.pending)).toContainText(words["common.loading"]);
        await expect(page.getByTestId(surface.ready)).toHaveCount(0);
        held.fail = true;
        held.release();
        const retry = page.getByTestId(surface.retry).first();
        await expect(retry).toHaveText(words[surface.retryKey ?? "common.retry"]);
        await expect(page.getByTestId(surface.ready)).toHaveCount(0);
        held.fail = false;
        // By keyboard: a check result arriving in the inspector can move the button between aiming and clicking.
        await retry.press("Enter");
        await expect(page.getByTestId(surface.ready)).toBeVisible();
        for (const key of surface.keys) {
          expect(words[key], key).not.toBe(en[key]);
          await expect(page.getByText(words[key], { exact: true }).first()).toBeAttached();
        }
        expect(await untranslated(page, code, surface.bucket)).toEqual([]);
      } finally {
        held.release();
      }
    });

  test(`${code}: Edit together waits for its catalog, says when it failed, and starts when asked again`, async ({
    page,
  }) => {
    await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), code);
    await page.addInitScript(() => {
      window.__collabEndpoints = { trackers: [], iceServers: [] };
    });
    await recordText(page);
    const held = await holdChunk(page, catalog(code, "collab"));
    const start = () => page.evaluate(() => window.dispatchEvent(new Event("diagrams:edit-together")));
    try {
      await openCanvas(page);
      expect(held.requested()).toBe(false);
      await start();
      await expect.poll(held.requested).toBe(true);
      await expect(page.getByTestId("room-start-dialog")).toHaveCount(0);
      held.fail = true;
      held.release();
      await expect(page.getByTestId("toast")).toContainText(words["ai.loadFailed"]);
      held.fail = false;
      await start();
      await expect(page.getByTestId("room-start-dialog")).toContainText(words["collab.startLead"]);
      expect(await untranslated(page, code, "collab")).toEqual([]);
    } finally {
      held.release();
    }
  });
}

test("a language switch translates an open edge inspector in place", async ({ page }) => {
  await openSurface(page, "inspector.edge");
  await expect(page.getByTestId("inspector-reverse")).toBeVisible();
  const inspector = page.getByTestId("inspector");
  await expect(inspector).toContainText(en["inspector.relationship"]);
  for (const code of ["de", "ar"]) {
    await chooseLanguage(page, code);
    const words = translations(code);
    await expect(inspector).toContainText(words["inspector.relationship"]);
    await expect(inspector).not.toContainText(en["inspector.relationship"]);
  }
});

test("English downloads no catalog when these surfaces open", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (/(?:\/assets\/|virtual:i18n\/catalog\/)[a-z]{2}(?:-[A-Za-z]+)?-(?:core|inspector|simulation)\b/.test(r.url()))
      requests.push(r.url());
  });
  await openSurface(page, "inspector.edge");
  await expect(page.getByTestId("inspector-reverse")).toBeVisible();
  expect(requests).toEqual([]);
});

// One toast shows at a time, so whichever download failed last owns it: its Retry brings back all of them.
for (const last of ["card", "markers", "both at once"] as const)
  test(`de: one Retry recovers the Checks card and its markers when the failure that arrives last is ${last}`, async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem("diagrams.locale", "de"));
    const words = translations("de");
    const parts =
      last === "both at once"
        ? [await holdChunk(page, catalog("de", "checks"))]
        : [
            await holdChunk(page, chunk("ChecksCard", "src/checks/ui/ChecksCard.tsx")),
            await holdChunk(page, chunk("ChecksMarkers", "src/canvas/checks/ChecksMarkers.tsx")),
          ];
    if (last === "card") parts.reverse();
    const toast = page.getByTestId("toast");
    const failures = async () => Number(await toast.getAttribute("data-toast-id", { timeout: 100 }).catch(() => 0));
    try {
      await openSurface(page, "canvas.check-markers");
      for (const part of parts) await expect.poll(part.requested).toBe(true);
      await expect
        .poll(() => page.evaluate(() => window.__lazySurfaces?.states()["canvas.check-markers"]))
        .toEqual({ state: "loading", active: true });
      for (const part of parts) {
        const shown = await failures();
        part.fail = true;
        part.release();
        await expect.poll(failures).toBeGreaterThan(shown);
        await expect(toast).toContainText(words["ai.loadFailed"]);
      }
      await expect(page.getByTestId("checks-card")).toHaveCount(0);
      await expect(page.getByTestId("check-markers")).toHaveCount(0);
      for (const part of parts) part.fail = false;
      await page.getByTestId("lazy-load-retry").click();
      await expect(page.getByTestId("checks-card")).toBeVisible();
      await expect(page.getByTestId("check-markers")).toBeAttached();
      await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
    } finally {
      for (const part of parts) part.release();
    }
  });

// Retry goes back to loading in the same frame: the keyboard stays in the dialog, and its footer stays put, so the
// second click of a double-click lands on it and not on the backdrop.
const frames = [
  {
    name: "paste dialog",
    pattern: catalog("de", "exports"),
    ready: "paste-dialog",
    open: async (page: Page) => {
      await openCanvas(page);
      await page.getByTestId("file-button").click();
      await page.getByTestId("file-import-from").click();
      await page.getByTestId("import-paste").click();
    },
  },
  {
    name: "shortcuts sheet",
    pattern: catalog("de", "shortcuts"),
    ready: "shortcuts-dialog",
    open: async (page: Page) => {
      await openCanvas(page);
      await page.getByTestId("shortcuts-button").click();
    },
  },
  {
    name: "sequence diagram",
    pattern: surfaceChunk("live.sequence"),
    ready: "sequence-dialog",
    open: (page: Page) => openSurface(page, "live.sequence"),
  },
];
for (const frame of frames)
  test(`de: the ${frame.name}'s Retry keeps the keyboard and the pointer in its loading frame`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("diagrams.locale", "de"));
    const first = await holdChunk(page, frame.pattern);
    first.fail = true;
    const dialog = page.getByTestId("lazy-dialog");
    const retry = page.getByTestId("lazy-dialog-retry");
    const error = page.getByTestId("lazy-dialog-error");
    const holdsFocus = () => dialog.evaluate((el) => el.contains(document.activeElement));
    await frame.open(page);
    await expect(error).toBeVisible();
    // By keyboard, twice: the second attempt fails too.
    for (let attempt = 0; attempt < 2; attempt++) {
      const held = await holdChunk(page, frame.pattern);
      await retry.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("lazy-dialog-loading")).toBeVisible();
      expect(await holdsFocus()).toBe(true);
      for (const key of ["Tab", "Tab", "Tab", "Shift+Tab"]) {
        await page.keyboard.press(key);
        expect(await holdsFocus(), key).toBe(true);
      }
      held.fail = true;
      held.release();
      await expect(error).toBeVisible();
      expect(await holdsFocus()).toBe(true);
    }
    // By a double-click: the second click changes nothing, and the dialog is still loading.
    const held = await holdChunk(page, frame.pattern);
    try {
      await retry.dblclick();
      await expect(page.getByTestId("lazy-dialog-loading")).toBeVisible();
      await expect.poll(held.requested).toBe(true);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await frame.open(page);
      await expect(dialog).toBeVisible();
      held.release();
      await expect(page.getByTestId(frame.ready)).toBeVisible();
      await expect(dialog).toHaveCount(0);
    } finally {
      held.release();
    }
  });

// A room's Retry goes on with the entry that failed: the link's room, or the one this tab was in, never a new one.
const tabRoom = (page: Page) =>
  page.evaluate((key) => (JSON.parse(sessionStorage.getItem(key) ?? "{}") as { room?: string }).room, ROOM_TAB_KEY);
for (const part of ["catalog", "code"] as const) {
  const pattern = part === "catalog" ? catalog("de", "collab") : chunk("room", "src/collab/room/index.ts");
  test(`de: a room link whose ${part} fails joins that link's room on Retry`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("diagrams.locale", "de");
      window.__collabEndpoints = { trackers: [], iceServers: [] };
    });
    const room = `v1.0.${"A".repeat(43)}`;
    const held = await holdChunk(page, pattern);
    held.fail = true;
    await page.goto(`./?view=canvas&example=kafka-order-pipeline#room=${room}`);
    const retry = page.getByTestId("lazy-load-retry");
    // Once more while still offline: the entry isn't lost with the first Retry.
    await retry.click();
    await expect(retry).toBeVisible();
    await expect(page.getByTestId("room-join-dialog")).toHaveCount(0);
    held.fail = false;
    held.release();
    await retry.click();
    await expect(page.getByTestId("room-join-dialog")).toBeVisible();
    await expect(page.getByTestId("room-start-dialog")).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe("");
    await page.getByTestId("room-join-accept").click();
    await expect.poll(() => tabRoom(page)).toBe(room);
  });

  test(`de: a reloaded room tab whose ${part} fails goes back to its room on Retry`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("diagrams.locale", "de");
      window.__collabEndpoints = { trackers: [], iceServers: [] };
    });
    await openCanvas(page);
    await page.evaluate(() => window.dispatchEvent(new Event("diagrams:edit-together")));
    await page.getByTestId("room-start-confirm").click();
    await page.getByTestId("room-started-done").click();
    await expect(page.getByTestId("room-chip")).toBeVisible();
    const room = await tabRoom(page);
    expect(room).toBeTruthy();
    const held = await holdChunk(page, pattern);
    held.fail = true;
    await page.reload();
    const retry = page.getByTestId("lazy-load-retry");
    await expect(retry).toBeVisible();
    // Your copy shows meanwhile.
    await expect(page.getByTestId("node-orders")).toBeVisible();
    await expect(page.getByTestId("room-chip")).toHaveCount(0);
    held.fail = false;
    held.release();
    await retry.click();
    await expect(page.getByTestId("room-chip")).toBeVisible();
    await expect(page.getByTestId("node-orders")).toBeVisible();
    expect(await tabRoom(page)).toBe(room);
    await expect(page.getByTestId("room-start-dialog")).toHaveCount(0);
    await expect(page.getByTestId("room-join-dialog")).toHaveCount(0);
  });
}

test("de: a room link that has gone from the address is given up on Retry, not turned into a new room", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("diagrams.locale", "de");
    window.__collabEndpoints = { trackers: [], iceServers: [] };
  });
  const held = await holdChunk(page, catalog("de", "collab"));
  held.fail = true;
  await page.goto(`./?view=canvas&example=kafka-order-pipeline#room=v1.0.${"A".repeat(43)}`);
  const retry = page.getByTestId("lazy-load-retry");
  await expect(retry).toBeVisible();
  await page.evaluate(() => (location.hash = ""));
  const again = await holdChunk(page, catalog("de", "collab"));
  await retry.click();
  await expect.poll(again.requested).toBe(true);
  const loaded = page.waitForResponse((r) => /collab/.test(r.url()) && r.ok());
  again.release();
  await loaded;
  await expect(retry).toHaveCount(0);
  await expect(page.getByTestId("room-start-dialog")).toHaveCount(0);
  await expect(page.getByTestId("room-join-dialog")).toHaveCount(0);
  // The rooms code is up: asking for one now opens it at once.
  await page.evaluate(() => window.dispatchEvent(new Event("diagrams:edit-together")));
  await expect(page.getByTestId("room-start-dialog")).toBeVisible();
});

test("de: asking for a new room after a reloaded tab's room failed starts a new one on Retry", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("diagrams.locale", "de");
    window.__collabEndpoints = { trackers: [], iceServers: [] };
  });
  await openCanvas(page);
  const ask = () => page.evaluate(() => window.dispatchEvent(new Event("diagrams:edit-together")));
  await ask();
  await page.getByTestId("room-start-confirm").click();
  await page.getByTestId("room-started-done").click();
  await expect(page.getByTestId("room-chip")).toBeVisible();
  const held = await holdChunk(page, catalog("de", "collab"));
  held.fail = true;
  await page.reload();
  const toast = page.getByTestId("toast");
  const retry = page.getByTestId("lazy-load-retry");
  await expect(retry).toBeVisible();
  const first = (await toast.getAttribute("data-toast-id")) ?? "";
  await ask();
  await expect(toast).not.toHaveAttribute("data-toast-id", first);
  held.fail = false;
  held.release();
  await retry.click();
  await expect(page.getByTestId("room-start-dialog")).toBeVisible();
  await expect(page.getByTestId("room-chip")).toHaveCount(0);
});

test("de: a dismissed room request stays dismissed when Retry brings something else back", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("diagrams.locale", "de"));
  await openCanvas(page);
  const rooms = await holdChunk(page, catalog("de", "collab"));
  const checks = await holdChunk(page, catalog("de", "checks"));
  rooms.fail = checks.fail = true;
  const retry = page.getByTestId("lazy-load-retry");
  await page.evaluate(() => window.dispatchEvent(new Event("diagrams:edit-together")));
  await expect(retry).toBeVisible();
  await page.getByTestId("toast-dismiss").click();
  await expect(retry).toHaveCount(0);
  await page.getByTestId("checks-count").click();
  await expect(retry).toBeVisible();
  rooms.fail = checks.fail = false;
  rooms.release();
  checks.release();
  await retry.click();
  await expect(page.getByTestId("checks-card")).toBeVisible();
  await expect(page.getByTestId("room-start-dialog")).toHaveCount(0);
  await expect(retry).toHaveCount(0);
});

for (const id of ["canvas.selection-area", "live.sequence"] as const)
  test(`${id} offers Retry once, in its own frame, and leaves nothing behind when closed`, async ({ page }) => {
    const held = await holdChunk(page, surfaceChunk(id));
    held.fail = true;
    held.release();
    await openSurface(page, id);
    await expect(page.getByTestId("lazy-dialog-retry")).toBeVisible();
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("lazy-dialog")).toHaveCount(0);
    await expect(page.getByTestId("lazy-load-retry")).toHaveCount(0);
  });

// The presets are listed as the module loads, beside the catalogs that translate them.
test("the Lab names its presets in the language on screen, and follows a switch", async ({ page }) => {
  const names = {
    "autoscaling-a1": "autoscaling.lesson",
    "inspector-resize": "inspector.resizePreview",
    "collab-c1a": "collab.presetTitle",
  } as const;
  await page.addInitScript(() =>
    localStorage.setItem("diagrams.locale", localStorage.getItem("diagrams.locale") ?? "de"),
  );
  await page.goto("./?view=lab");
  for (const code of ["de", "ar"]) {
    if (code !== "de") await chooseLanguage(page, code);
    const words = translations(code);
    for (const [id, key] of Object.entries(names)) {
      expect(words[key], key).not.toBe(en[key as keyof typeof en]);
      await expect(page.getByTestId(`lab-preset-link-${id}`)).toHaveText(words[key]);
    }
  }
});
