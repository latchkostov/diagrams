import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, expectNoErrors, gotoCanvas, gotoLab, pageLoadTimeout, test } from "./fixtures";
import { callTool, installFakeModelContext, toolNames } from "./ai-helpers";
import { watchedPage } from "./html-viewer";

// Drill sheet… in the open row of an outage (docs/research/drill-sheet.md): made from the real sweep, saved, and on paper.
// data-testid only.

const breaks = (page: Page, id: string) => page.getByTestId(`checks-breaks-${id}`);
const status = (page: Page) => page.getByTestId("drill-sheet-status");
const ready = (page: Page) =>
  expect(status(page)).toHaveAttribute("data-status", "ready", { timeout: pageLoadTimeout() });

async function rank(page: Page) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("what breaks");
  await page.getByTestId("command-item-action:canvas.what-breaks").click();
  await expect(page.getByTestId("checks-breaks")).toHaveAttribute("data-status", "done", {
    timeout: pageLoadTimeout(),
  });
}
async function openRow(page: Page, id: string) {
  const head = breaks(page, `head-${id}`);
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
}
async function save(page: Page, id: string, to: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId(id).click()]);
  await file.saveAs(to);
  return { name: file.suggestedFilename(), text: readFileSync(to, "utf8") };
}

/** Cells of the sheet's tables whose text reaches outside them: into the cell to write in, or out of the table. */
const overflowing = (sheet: Locator) =>
  sheet.locator("th, td").evaluateAll((cells) =>
    cells.flatMap((cell) => {
      const text = cell.ownerDocument.createRange();
      text.selectNodeContents(cell);
      const [own, room] = [text.getBoundingClientRect(), cell.getBoundingClientRect()];
      return own.width && (own.left < room.left - 0.5 || own.right > room.right + 0.5) ? [cell.textContent] : [];
    }),
  );

test("a cut connection's sheet: saved as a page that fits one sheet of paper, and as Markdown", async ({
  page,
  context,
  consoleErrors,
}, info) => {
  await gotoCanvas(page, "bad-release");
  await rank(page);
  await breaks(page, "kinds-connection").click();
  await openRow(page, "reserve");
  const share = (await breaks(page, "share-reserve").innerText()).replace(/[\u2066-\u2069]/g, "");
  await breaks(page, "sheet-reserve").click();
  await ready(page);

  const path = info.outputPath("drill.html");
  const html = await save(page, "report-save-html", path);
  expect(html.name).toBe("a-release-that-goes-wrong-drill-checkout-stock.html");
  const markdown = await save(page, "report-save-markdown", info.outputPath("drill.md"));
  expect(markdown.name).toBe("a-release-that-goes-wrong-drill-checkout-stock.md");
  // The ranking's own number, from another run of the same outage.
  for (const text of [
    "# Drill sheet: Checkout → Stock cut",
    `| Traffic that didn't arrive | ${share} |`,
    "- [ ] Where this drill runs (which environment): ____",
    "Everything measured here comes from a simulation",
  ])
    expect(markdown.text).toContain(text);

  const reader = await watchedPage(context);
  await reader.page.goto(pathToFileURL(path).href);
  await expect(reader.page.getByRole("heading", { level: 2 })).toHaveText([
    "Before you start",
    "Step by step",
    "When to stop",
    "What should happen, according to the simulation",
    "What to watch",
    "What really happened",
    "What these numbers rest on",
  ]);
  expect(await reader.page.evaluate(() => document.scripts.length)).toBe(0);
  expect(reader.requests.filter((url) => !url.startsWith("file:") && !url.startsWith("data:"))).toEqual([]);
  for (const format of ["A4", "Letter"]) {
    const pdf = (await reader.page.pdf({ format, preferCSSPageSize: false })).toString("latin1");
    expect(pdf.match(/\/Type\s*\/Page\b/g), format).toHaveLength(1);
  }
  // The dialog's frame allows no scripts, which axe needs: the page is checked here, and the dialog around it below.
  expect((await new AxeBuilder({ page: reader.page }).analyze()).violations).toEqual([]);
  // Nothing sticks out of the paper, and there's room to write on every line.
  await reader.page.emulateMedia({ media: "print" });
  for (const width of [700, 720]) {
    await reader.page.setViewportSize({ width, height: 900 });
    expect(await overflowing(reader.page.getByRole("main"))).toEqual([]);
    expect(await reader.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const lines = await reader.page
      .getByRole("img")
      .evaluateAll((all) => all.map((line) => line.getBoundingClientRect().width));
    expect(lines.length).toBeGreaterThan(10);
    expect(Math.min(...lines)).toBeGreaterThan(60);
  }
  // Wider and taller fallback fonts (such as DejaVu Sans on plain Ubuntu) must still fit one page.
  await reader.page.addStyleTag({
    content: `@font-face {
      font-family: "WideTallFallback";
      src: local("DejaVu Sans"), local("Liberation Sans"), local("Arial"), local("Helvetica"), local("Segoe UI");
      size-adjust: 118%;
      ascent-override: 95%;
      descent-override: 25%;
    }
    body { font-family: "WideTallFallback", sans-serif !important; }`,
  });
  await reader.page.evaluate(() => document.fonts.ready);
  for (const format of ["A4", "Letter"]) {
    const pdf = (await reader.page.pdf({ format, preferCSSPageSize: false })).toString("latin1");
    expect(pdf.match(/\/Type\s*\/Page\b/g), `${format} (wide/tall fallback)`).toHaveLength(1);
  }
  expectNoErrors(consoleErrors.filter((e) => !e.includes("Blocked script execution in 'about:srcdoc'")));
});

test("by keyboard alone, and back to the button; an edit switches it off until Undo", async ({ page }) => {
  await gotoCanvas(page, "outbox-saga-checkout");
  await rank(page);
  // A whole boundary has one too.
  await breaks(page, "kinds-boundary").click();
  await openRow(page, "kafka");
  await breaks(page, "sheet-kafka").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("drill-sheet-dialog")).toBeVisible({ timeout: pageLoadTimeout() });
  await ready(page);
  await expect(page.getByTestId("report-page").contentFrame().getByRole("heading", { level: 1 })).toHaveText(
    /^Drill sheet: .*saga channels.* down$/,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drill-sheet-dialog")).toHaveCount(0);
  await expect(page.getByTestId("checks-card")).toBeVisible();
  await expect(breaks(page, "sheet-kafka")).toBeFocused();

  await page.getByTestId("node-order-api").click();
  await page.keyboard.press("Delete");
  await expect(breaks(page, "sheet-kafka")).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(breaks(page, "sheet-kafka")).toBeEnabled();
});

test("closed after an assistant changed the diagram, it gives the focus to the row: its button is off", async ({
  page,
}) => {
  await installFakeModelContext(page);
  await gotoCanvas(page, "optional-reviews");
  await expect.poll(async () => (await toolNames(page)).length).toBeGreaterThan(0);
  await rank(page);
  await openRow(page, "catalog");
  await breaks(page, "sheet-catalog").press("Enter");
  await ready(page);
  const edit = await callTool(page, "edit_diagram", {
    ops: [{ op: "add_node", kind: "Redis cache", label: "late" }],
    summary: "Added a cache",
  });
  expect(edit.isError).toBe(false);
  await expect(status(page)).toHaveAttribute("data-changed", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drill-sheet-dialog")).toHaveCount(0);
  await expect(breaks(page, "sheet-catalog")).toBeDisabled();
  await expect(breaks(page, "head-catalog")).toBeFocused();
});

test("a worker that can't be downloaded is a failure to try again, not an empty sheet", async ({ page }) => {
  await gotoCanvas(page, "optional-reviews");
  await rank(page);
  await openRow(page, "catalog");
  const worker = /outageWorker/;
  await page.route(worker, (route) => route.abort());
  await breaks(page, "sheet-catalog").click();
  await expect(status(page)).toHaveAttribute("data-status", "failed", { timeout: pageLoadTimeout() });
  await expect(page.getByTestId("report-save-html")).toBeDisabled();
  await page.unroute(worker);
  await page.getByTestId("drill-sheet-retry").click();
  await ready(page);
  await expect(page.getByTestId("report-save-html")).toBeEnabled();
});

for (const [locale, theme] of [
  ["en", "light"],
  ["en", "dark"],
  ["ar", "light"],
] as const)
  test.describe(`on a phone (${locale}, ${theme})`, () => {
    test.use({ colorScheme: theme, hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
    test("fits, with buttons a finger can hit, and passes axe", async ({ page }) => {
      await page.addInitScript((l) => localStorage.setItem("diagrams.locale", l), locale);
      await gotoLab(page, "drill-sheet", { kind: "boundary", unbroken: true });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await ready(page);
      const dialog = page.getByTestId("drill-sheet-dialog");
      const wide = await dialog.evaluate((el) =>
        [el, ...el.querySelectorAll("*")]
          .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
          .filter((e) => getComputedStyle(e).overflowX === "visible")
          .map((e) => e.outerHTML.slice(0, 120)),
      );
      expect(wide).toEqual([]);
      // Their layout's height: the dialog may still be growing into place.
      const buttons = await dialog
        .getByTestId(/^report-(print|copy|save-)/)
        .evaluateAll((all) => all.map((el) => (el as HTMLElement).offsetHeight));
      expect(buttons).toHaveLength(4);
      expect(Math.min(...buttons)).toBeGreaterThanOrEqual(44);
      const sheet = page.getByTestId("report-page").contentFrame().getByRole("main");
      const over = await sheet.evaluate((main) => {
        const root = main.ownerDocument.documentElement;
        return { by: root.scrollWidth - root.clientWidth, dir: root.dir };
      });
      expect(over).toEqual({ by: 0, dir: locale === "ar" ? "rtl" : "ltr" });
      await expect(sheet.locator("td").filter({ hasText: "InventoryAllocation" }).first()).toBeAttached();
      expect(await overflowing(sheet)).toEqual([]);
      const axe = await new AxeBuilder({ page })
        .include('[data-testid="drill-sheet-dialog"]')
        .exclude('[data-testid="report-page"]')
        .analyze();
      expect(axe.violations).toEqual([]);
    });
  });

test("every state in the Lab says what it is", async ({ page }) => {
  for (const [state, shown] of [
    ["ready", "ready"],
    ["playing", "playing"],
    ["failed", "failed"],
    ["changed", "ready"],
  ]) {
    await gotoLab(page, "drill-sheet", { state });
    await expect(status(page)).toHaveAttribute("data-status", shown, { timeout: pageLoadTimeout() });
  }
  await expect(page.getByTestId("report-page").contentFrame().getByRole("main")).toContainText(
    "The diagram was changed after this outage was simulated",
  );
});
