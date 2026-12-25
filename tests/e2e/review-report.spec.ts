import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Page } from "@playwright/test";
import { expect, expectNoErrors, gotoCanvas, gotoLab, pageLoadTimeout, test } from "./fixtures";
import { watchedPage } from "./html-viewer";

// The review report (src/report, docs/research/review-report.md): File ▸ Export as ▸ Review report… makes one document
// of what the panels know. The engines, the picture and the saved file for real; the rest is in the unit tests.
// Selectors are data-testid only.

const SHOP = "long-polling-cost";

async function openReport(page: Page) {
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-more-formats").click();
  await page.getByTestId("export-report").click();
  await expect(page.getByTestId("report-dialog")).toBeVisible({ timeout: pageLoadTimeout() });
}
/**
 * Playwright's trace recorder puts a script into every frame, and the preview's allows none. A script of the report's own
 * would log the very same line, so each test that forgives it also looks into the frame.
 */
async function expectNoErrorsOrScripts(page: Page, consoleErrors: string[]) {
  const frame = page.getByTestId("report-page").contentFrame();
  expect(await frame.getByRole("main").evaluate((main) => main.ownerDocument.scripts.length)).toBe(0);
  expect(await page.getByTestId("report-page").getAttribute("srcdoc")).not.toMatch(/<script|\son\w+=|javascript:/i);
  expectNoErrors(consoleErrors.filter((e) => !e.includes("Blocked script execution in 'about:srcdoc'")));
}
const status = (page: Page) => page.getByTestId("report-status");
const waitForReport = (page: Page) => expect(status(page)).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
async function save(page: Page, id: string, to: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId(id).click()]);
  await file.saveAs(to);
  return { name: file.suggestedFilename(), text: readFileSync(to, "utf8") };
}

test("one document from the menu: saved as a page that asks for nothing, and as Markdown", async ({
  page,
  context,
  consoleErrors,
}, info) => {
  test.slow();
  await page.addInitScript(() => {
    const seen: string[] = [];
    document.addEventListener("securitypolicyviolation", (e) => seen.push(`${e.effectiveDirective} ${e.blockedURI}`));
    Object.assign(window, { __violations: seen });
  });
  await gotoCanvas(page, SHOP);
  await openReport(page);
  await waitForReport(page);
  const preview = page.getByTestId("report-page").contentFrame();
  await expect(preview.getByRole("heading", { level: 1 })).toHaveText("Long polling: fewer requests, bigger bill");
  await expect(preview.getByRole("img")).toHaveJSProperty("complete", true);

  const path = info.outputPath("report.html");
  const html = await save(page, "report-save-html", path);
  expect(html.name).toBe(`${SHOP}-review.html`);
  const markdown = await save(page, "report-save-markdown", info.outputPath("report.md"));
  expect(markdown.name).toBe(`${SHOP}-review.md`);
  // The real engines' answers: both expectations, the outages, and the total at the typed prices.
  for (const text of ["**Expectations**: 2 passed", "| 1. Orders API | 100% |", "**About \\$3,440 a month**"])
    expect(markdown.text).toContain(text);
  expect(markdown.text).toContain("```mermaid\nflowchart LR");
  expect(await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations)).toEqual([]);

  // As a reviewer opens it: offline, from the disk.
  const reader = await watchedPage(context);
  await reader.page.goto(pathToFileURL(path).href);
  await expect(reader.page.getByRole("heading", { level: 2 })).toHaveText([
    "Diagram",
    "Components and connections",
    "Capacity",
    "Saved simulations",
    "What breaks first",
    "Checks",
    "Monthly use",
    "What these numbers rest on",
  ]);
  const picture = await reader.page.getByRole("img").evaluate((img: HTMLImageElement) => img.naturalWidth);
  expect(picture).toBeGreaterThan(400);
  expect(await reader.page.evaluate(() => document.scripts.length)).toBe(0);
  expect(reader.requests.filter((url) => !url.startsWith("file:") && !url.startsWith("data:"))).toEqual([]);
  // Nothing sticks out of the paper, on A4 or on Letter: a printed page can't be scrolled.
  await reader.page.emulateMedia({ media: "print" });
  for (const width of [680, 700]) {
    await reader.page.setViewportSize({ width, height: 900 });
    expect(await reader.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await expectNoErrorsOrScripts(page, consoleErrors);
});

test("outages that can't be downloaded are a failure to try again, not an answer", async ({ page }) => {
  test.slow();
  await gotoCanvas(page, SHOP);
  const outages = /outage(Client|Worker)/;
  await page.route(outages, (route) => route.abort());
  await openReport(page);
  await waitForReport(page);
  await expect(page.getByTestId("report-section-outages")).toHaveAttribute("data-status", "failed");
  await expect(status(page)).toHaveText("Ready, but 1 section couldn't be worked out.");
  await page.unroute(outages);
  await page.getByTestId("report-retry-outages").click();
  await expect(page.getByTestId("report-section-outages")).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  await expect(status(page)).toHaveText("The report is ready.");
});

test("every state in the Lab shows without errors", async ({ page, consoleErrors }) => {
  for (const state of ["ready", "working", "failed", "empty"])
    await test.step(state, async () => {
      await gotoLab(page, "review-report", { state });
      await expect(status(page)).toHaveAttribute("data-ready", String(state === "ready" || state === "failed"), {
        timeout: 60_000,
      });
      if (state !== "empty") await expectNoErrorsOrScripts(page, consoleErrors);
    });
});

test("Ctrl+K finds it; a section can be left out while it's worked on, and Escape stops the rest", async ({ page }) => {
  test.slow();
  await gotoCanvas(page, "black-friday-commerce");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("design review");
  await page.getByTestId("command-item-action:export:report").click();
  await expect(page.getByTestId("report-dialog")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("report-save-html")).toBeDisabled();
  // Without the simulations, and then without 47 outages: there's time to change one's mind.
  await page.getByTestId("report-include-simulations").uncheck();
  await expect(page.getByTestId("report-section-outages")).toHaveAttribute("data-status", "running", {
    timeout: 30_000,
  });
  await page.getByTestId("report-include-outages").uncheck();
  await waitForReport(page);
  await expect(page.getByTestId("report-save-html")).toBeEnabled();
  await page.getByTestId("report-include-outages").check();
  await expect(status(page)).toHaveAttribute("data-ready", "false");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("report-dialog")).toHaveCount(0);
  // The canvas is as it was, and takes input again.
  await page.getByTestId("node-cdn").click();
  await expect(page.getByTestId("inspector")).toBeVisible();
});

/** Every control of the dialog, a box by the label that ticks it. */
async function expectFingerSized(page: Page) {
  const controls = page
    .getByTestId("report-dialog")
    .getByTestId(/^report-(include-|retry-|traffic|print|copy|save-|dialog-close)/);
  const sizes = await controls.evaluateAll((all) =>
    all.map((el) => {
      const target = (el as HTMLInputElement).type === "checkbox" ? el.closest("label")! : el;
      return { id: (el as HTMLElement).dataset.testid, height: target.getBoundingClientRect().height };
    }),
  );
  expect(sizes.length).toBeGreaterThan(11);
  expect(sizes.filter(({ height }) => height < 44)).toEqual([]);
}

for (const locale of ["en", "ar", "en-XA"])
  test.describe(`on a phone (${locale})`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 667 } });
    test("fits, with rows a finger can hit", async ({ page }) => {
      await page.addInitScript((l) => localStorage.setItem("diagrams.locale", l), locale);
      await gotoLab(page, "review-report");
      await waitForReport(page);
      const wide = await page.getByTestId("report-dialog").evaluate((el) =>
        [el, ...el.querySelectorAll("*")]
          .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
          .filter((e) => getComputedStyle(e).overflowX === "visible")
          .map((e) => e.outerHTML.slice(0, 120)),
      );
      expect(wide).toEqual([]);
      await expectFingerSized(page);
      if (locale === "en") {
        await gotoLab(page, "review-report", { state: "failed" });
        await waitForReport(page);
        await expect(page.getByTestId("report-retry-outages")).toBeVisible();
        await expectFingerSized(page);
        await gotoLab(page, "review-report");
        await waitForReport(page);
      }
      // Its tables scroll by themselves: the page doesn't.
      const page2 = page.getByTestId("report-page").contentFrame();
      const over = await page2.getByRole("main").evaluate((m) => {
        const root = m.ownerDocument.documentElement;
        return root.scrollWidth - root.clientWidth;
      });
      expect(over).toBeLessThanOrEqual(0);
    });
  });
