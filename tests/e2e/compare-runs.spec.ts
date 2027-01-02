import type { Page } from "@playwright/test";
import { shopAfter, shopBefore } from "../../src/lab/compareFixture";
import { must } from "./ai-helpers";
import { expect, expectNoErrors, gotoCanvas, savedCurrentDiagram, test } from "./fixtures";

// File ▸ Versions ▸ Compare versions… ▸ Compare how they run (src/compare/runs), with the real engine in its worker.

const file = (name: string, diagram: object) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(diagram)),
});

async function compareShops(page: Page, phone = false) {
  await page.addInitScript(() =>
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: undefined }),
  );
  await gotoCanvas(page, "new");
  await page.getByTestId("import-input").setInputFiles(file("shop.diagram.json", shopAfter));
  await expect(page.getByTestId("diagram-title").first()).toContainText("Online shop");
  if (phone) await page.getByTestId("topbar-more").click();
  await page.getByTestId("file-button").click();
  await page.getByTestId("file-versions").click();
  await page.getByTestId("file-compare").click();
  await page.getByTestId("compare-file-input").setInputFiles(file("shop-last-week.diagram.json", shopBefore));
  await expect(page.getByTestId("compare-older")).toContainText("shop-last-week");
}
const panel = (page: Page) => page.getByTestId("compare-runs");

test("plays both versions, shows what was measured, and leaves the diagram alone", async ({
  page,
  context,
  consoleErrors,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await compareShops(page);
  const before = await savedCurrentDiagram(page);
  await page.getByTestId("compare-runs-open").click();
  await expect(panel(page)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  for (const row of ["requests-web", "pace-web", "p50-web", "p95-web", "work-email", "backlog"])
    await expect(page.getByTestId(`compare-runs-row-${row}`)).toBeVisible();
  await expect(page.getByTestId("compare-runs-missing")).toBeVisible();

  // Another traffic plays by itself, with the expectation that only it has.
  await page.getByTestId("compare-runs-traffic").selectOption("newer:friday");
  await expect(panel(page)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  await expect(page.getByTestId("compare-runs-row-expectation-0")).toBeVisible();

  // Swapped, the older one is the other: nothing of before is left.
  const friday = page.getByTestId("compare-runs-traffic").locator("option");
  await expect(friday).toHaveCount(3);
  await page.getByTestId("compare-swap").click();
  await expect(panel(page)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  await expect(page.getByTestId("compare-runs-traffic")).toHaveValue("free");

  await page.getByTestId("compare-runs-back").click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByTestId("compare-row-nodes:queue")).toBeVisible();
  await expect(page.getByTestId("compare-runs-open")).toBeFocused();
  expect(await savedCurrentDiagram(page)).toEqual(before);
  expectNoErrors(consoleErrors);
});

test("can be cancelled and played again", async ({ page }) => {
  // The worker waits until it's let go, so that there is something to cancel.
  await page.addInitScript(() => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      postMessage(message: unknown, ...rest: never[]) {
        const held = window as unknown as { holdRuns?: boolean };
        if (held.holdRuns && typeof message === "object" && message && "versions" in message) return;
        super.postMessage(message, ...rest);
      }
    };
    (window as unknown as { holdRuns?: boolean }).holdRuns = true;
  });
  await compareShops(page);
  await page.getByTestId("compare-runs-open").click();
  await expect(panel(page)).toHaveAttribute("data-status", "running");
  await page.getByTestId("compare-runs-cancel").click();
  await expect(page.getByTestId("compare-runs-again")).toBeFocused();
  await expect(page.getByTestId("compare-runs-table")).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as { holdRuns?: boolean }).holdRuns = false));
  await page.keyboard.press("Enter");
  // The button is gone. The keyboard is at the results, and Escape still closes the dialog.
  await expect(panel(page)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  await expect(page.getByTestId("compare-runs-status")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("compare-view")).toHaveCount(0);
});

test("its words, code and worker load only when asked for", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await compareShops(page);
  expect(asked.filter((url) => /RunsPanel|outageWorker/.test(url))).toEqual([]);
  await page.getByTestId("compare-runs-open").click();
  await expect(panel(page)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  expect(asked.some((url) => /RunsPanel/.test(url))).toBe(true);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("fits, and its controls are large enough to touch", async ({ page }) => {
    await compareShops(page, true);
    await page.getByTestId("compare-runs-open").click();
    await expect(panel(page)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
    for (const id of ["back", "traffic", "about", "copy"]) {
      const box = must(await page.getByTestId(`compare-runs-${id}`).boundingBox(), id);
      expect(box.height, id).toBeGreaterThanOrEqual(44);
    }
    expect(await panel(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
});
