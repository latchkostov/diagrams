import { pathToFileURL } from "node:url";
import type { BrowserContext, Page, TestInfo } from "@playwright/test";
import {
  test,
  expect,
  expectNoErrors,
  goToNode,
  gotoCanvas,
  gotoLive,
  savedDiagram,
  waitForHtmlTemplate,
} from "./fixtures";
import { openHtmlExport } from "./html-export-dialog";
import { watchedPage } from "./html-viewer";

// Monthly use: what a month at this traffic would use, and what it costs once someone types prices.

const EXAMPLE = "long-polling-cost";
const UNPRICED = "aws-serverless-orders";

async function openMonthlyUse(page: Page, slug: string, sim = "") {
  await gotoLive(page, `./?view=canvas&example=${slug}&live=1${sim && `&sim=${sim}`}&paused=1`);
  await openPanel(page);
}

async function openPanel(page: Page) {
  if (!(await page.getByTestId("live-capacity").isVisible())) await page.getByTestId("live-more").click();
  await page.getByTestId("live-capacity").click();
  await page.getByTestId("cost-section-toggle").click();
  await expect(page.getByTestId("cost")).toBeVisible();
}

test("the design with a tenth of the requests costs more, and the panel says why", async ({ page, consoleErrors }) => {
  await openMonthlyUse(page, EXAMPLE, "long-polling");
  await expect(page.getByTestId("cost-total-amount")).toHaveText("About $5,570 a month");
  await expect(page.getByTestId("cost-note")).toContainText("Example prices");
  await expect(page.getByTestId("cost-dated")).toHaveText("Prices typed Dec 24, 2026");

  await page.getByTestId("cost-compare").selectOption("short-polling");
  await expect(page.getByTestId("cost-total-change")).toHaveText("$2,130 more (62%)");
  const status = page.getByTestId("cost-line-status-gbSeconds");
  await expect(status.getByTestId("cost-quantity")).toHaveText("526 million");
  await expect(status.getByTestId("cost-change")).toHaveText("+497 million");

  // The biggest cost is first, and says how it was worked out.
  await expect(page.locator("[data-testid^='cost-row-']").first()).toHaveAttribute("data-testid", "cost-row-status");
  await page.getByTestId("cost-how-status").click();
  await expect(page.getByTestId("cost-steps-gbSeconds")).toHaveText("40/s × 2.628 million seconds × 10 sec × 0.5 GB");

  await page.getByTestId("cost-select-orders").click();
  await expect
    .poll(() =>
      page
        .getByTestId("node-orders")
        .evaluate((el) => !!el.closest(".react-flow__node")?.classList.contains("selected")),
    )
    .toBe(true);
  expectNoErrors(consoleErrors);
});

test("typing a price is one step to undo, and Escape only leaves the field", async ({ page, consoleErrors }) => {
  await openMonthlyUse(page, UNPRICED);
  await expect(page.getByTestId("cost-no-prices")).toBeVisible();
  await expect(page.getByTestId("cost-total")).toHaveCount(0);
  const row = page.locator("[data-testid^='cost-line-'][data-testid$='-requests']").first();
  await row.getByTestId("cost-price-requests").click();
  const field = page.getByTestId("cost-price-input");
  await expect(field).toBeFocused();
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(page.getByTestId("cost")).toBeVisible();
  await expect(row.getByTestId("cost-price-requests")).toBeFocused();

  await page.keyboard.press("Enter");
  await page.getByTestId("cost-price-currency").fill("eur");
  await field.fill("two");
  await field.press("Enter");
  await expect(page.getByTestId("cost-price-input-error")).toBeVisible();
  await field.fill("2,000.5");
  await field.press("Enter");
  await expect(page.getByTestId("cost-total-amount")).toContainText("€");
  await expect(page.getByTestId("cost-missing")).toBeVisible();
  // The row moved into the priced list, and the keyboard went with it.
  await expect(row.getByTestId("cost-price-requests")).toBeFocused();
  await expect.poll(async () => (await savedDiagram(page)).prices?.currency).toBe("EUR");
  const typed = Object.values((await savedDiagram(page)).prices?.stencils ?? {});
  expect(typed).toEqual([{ requests: { price: 2000.5, per: 1_000_000 } }]);

  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("cost-no-prices")).toBeVisible();
  await expect.poll(async () => "prices" in (await savedDiagram(page))).toBe(false);
  expectNoErrors(consoleErrors);
});

test("the panel follows a what-if and says how much it changed", async ({ page }) => {
  await openMonthlyUse(page, EXAMPLE, "short-polling");
  await expect(page.getByTestId("cost-total-change")).toHaveCount(0);
  await page.getByTestId("capacity-traffic-mult").press("ArrowRight");
  await expect(page.getByTestId("cost-total-change")).toContainText("more (25%)");
});

test("a compared simulation that changes while Live is paused changes the comparison", async ({ page }) => {
  await gotoLive(page, `./?view=canvas&example=${EXAMPLE}&live=1&sim=long-polling&paused=1`);
  if (!(await page.getByTestId("live-edit-sims").isVisible())) await page.getByTestId("live-more").click();
  await page.getByTestId("live-edit-sims").click();
  await page.getByTestId("sim-panel-back").click();
  await page.getByTestId("sim-panel-edit-short-polling").click();
  const rate = page.getByTestId("sim-panel-traffic-0-rate");
  await rate.fill("4000");
  await rate.press("Tab");
  await page.getByTestId("sim-panel-save").click();
  await expect.poll(async () => JSON.stringify((await savedDiagram(page)).simulations?.[0].traffic)).toContain("4000");
  // Saving runs it: run the other one, and compare.
  await page.getByTestId("live-sim-picker").selectOption("long-polling");
  await openPanel(page);
  await page.getByTestId("cost-compare").selectOption("short-polling");
  await expect(page.getByTestId("cost-total-change")).toContainText("less");
  // Another one than the simulation that runs, and nothing runs: only the document says it changed.
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("cost-total-change")).toHaveText("$2,130 more (62%)");
});

test("one component's month is under its capacity in the inspector", async ({ page }) => {
  await gotoCanvas(page, EXAMPLE);
  await goToNode(page, "status");
  await page.getByTestId("inspector-cost-toggle").click();
  const cost = page.getByTestId("inspector-cost");
  await expect(cost.getByTestId("cost-of-status")).toContainText("$");
  await cost.getByTestId("cost-setting-memoryMB").click();
  await cost.getByTestId("cost-set-memoryMB").fill("1024");
  await cost.getByTestId("cost-set-memoryMB").press("Enter");
  await expect(cost.getByTestId("cost-steps-gbSeconds")).toContainText("1 GB");
  await expect
    .poll(async () => (await savedDiagram(page)).nodes.find((n) => n.id === "status")?.props?.costInputs)
    .toEqual({ memoryMB: 1024 });
  // Its controls are here, so it isn't a custom property as well.
  await page.getByTestId("inspector-section-node-properties").click();
  await expect(page.getByTestId("inspector-props")).toBeVisible();
  await expect(page.getByTestId("inspector-prop-costInputs")).toHaveCount(0);
});

for (const locale of ["en", "ar"])
  test(`fits a phone in ${locale}`, async ({ page }) => {
    await page.addInitScript((locale) => localStorage.setItem("diagrams.locale", locale), locale);
    await page.setViewportSize({ width: 375, height: 667 });
    await openMonthlyUse(page, EXAMPLE, "short-polling");
    await page.getByTestId("cost-how-status").click();
    await page.getByTestId("cost-price-gbSeconds").click();
    const wide = await page.getByTestId("cost").evaluate((el) =>
      [el, ...el.querySelectorAll("*")]
        .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible")
        .filter((e) => e.clientWidth > 0)
        .map((e) => e.className),
    );
    expect(wide).toEqual([]);
  });

test("a missing value is typed in its closed row, and the keyboard stays there", async ({ page }) => {
  await openMonthlyUse(page, UNPRICED);
  const need = page.getByTestId("cost-need-memoryMB").first();
  const row = page.locator("[data-testid^='cost-row-']").filter({ has: need }).first();
  const id = ((await row.getAttribute("data-testid")) ?? "").replace("cost-row-", "");
  await need.click();
  await page.getByTestId("cost-set-memoryMB").fill("٢٥٦");
  await page.getByTestId("cost-set-memoryMB").press("Enter");
  await expect(page.getByTestId(`cost-line-${id}-gbSeconds`).getByTestId("cost-quantity")).toBeVisible();
  await expect(page.getByTestId(`cost-how-${id}`)).toBeFocused();
  await expect(page.getByTestId(`cost-how-${id}`)).toHaveAttribute("aria-expanded", "false");
});

/** Monthly use in the example's downloaded file. */
async function exported(page: Page, context: BrowserContext, info: TestInfo, slug: string) {
  await gotoCanvas(page, slug);
  await openHtmlExport(page);
  await waitForHtmlTemplate(page);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("html-export-download").click()]);
  const path = info.outputPath(file.suggestedFilename());
  await file.saveAs(path);

  const viewer = await watchedPage(context);
  await viewer.page.goto(pathToFileURL(path).href);
  await expect(viewer.page.getByTestId("html-viewer")).toBeVisible();
  if (!(await viewer.page.getByTestId("live-capacity").isVisible())) await viewer.page.getByTestId("live-more").click();
  await viewer.page.getByTestId("live-capacity").click();
  await viewer.page.getByTestId("cost-section-toggle").click();
  return viewer;
}

test("an exported file shows the month and its prices, with nothing to type", async ({ page, context }, info) => {
  const viewer = await exported(page, context, info, EXAMPLE);
  await expect(viewer.page.getByTestId("cost-total-amount")).toContainText("$");
  await viewer.page.getByTestId("cost-how-status").click();
  await expect(viewer.page.getByTestId("cost-steps-gbSeconds")).toBeVisible();
  for (const id of ["cost-prices-toggle", "cost-own", "cost-setting-memoryMB", "cost-select-status"])
    await expect(viewer.page.getByTestId(id)).toHaveCount(0);
  expect(viewer.errors).toEqual([]);
  await viewer.page.close();
});

test("an exported file without prices doesn't ask for them", async ({ page, context }, info) => {
  const viewer = await exported(page, context, info, UNPRICED);
  await expect(viewer.page.getByTestId("cost-no-prices")).toHaveText("No prices are saved with this diagram.");
  await expect(viewer.page.getByTestId("cost-unknown").first()).toHaveText(/ not set$/);
  await expect(viewer.page.locator("[data-testid^='cost-need-']")).toHaveCount(0);
  expect(viewer.errors).toEqual([]);
  await viewer.page.close();
});
