import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, expectNoErrors, gotoLive, savedDiagram, test, waitForCameraIdle } from "./fixtures";

const URL = "./?view=canvas&example=bad-release&live=1";
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const item = (page: Page, id: string) => page.getByTestId(`context-menu-item-${id}`);
async function faultMenu(page: Page) {
  await waitForCameraIdle(page);
  await page.getByTestId("node-checkout").click({ button: "right" });
  await item(page, "sim.fault").click();
}

test("a new version goes out from the Fault menu, shows on the card and is rolled back by hand", async ({
  page,
  consoleErrors,
}) => {
  await gotoLive(page, `${URL}&paused=1`);
  await faultMenu(page);
  await item(page, "sim.deploy").click();
  const dialog = page.getByTestId("live-inject-dialog");
  await expect(page.getByTestId("live-deploy-strategy")).toBeFocused();
  await expect(page.getByTestId("live-deploy-strategy")).toHaveValue("rolling");
  expect(
    (await new AxeBuilder({ page }).withTags(WCAG).include('[data-testid="live-inject-dialog"]').analyze()).violations,
  ).toEqual([]);
  // All of it stays in the window when More settings opens.
  await page.getByTestId("live-deploy-more-toggle").click();
  await expect(page.getByTestId("live-deploy-surge")).toBeVisible();
  await expect(page.getByTestId("live-deploy-submit")).toBeInViewport({ ratio: 1 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await page.getByTestId("live-deploy-strategy").selectOption("canary");
  await expect(page.getByTestId("live-deploy-share")).toHaveValue("10");
  // Long enough to be undone by hand and not by itself.
  await page.getByTestId("live-deploy-rollback").selectOption("Infinity");
  await page.getByTestId("live-deploy-watchMs").fill("60");
  await page.getByTestId("live-deploy-submit").click();
  await expect(dialog).toHaveCount(0);
  const chip = page.getByTestId("node-rollout-checkout");
  await expect(chip).toHaveAttribute("data-phase", "canary");
  await expect(chip).toContainText("errors", { timeout: 15_000 });
  await expect(page.getByTestId("node-rollout-status-checkout")).not.toBeEmpty();
  await faultMenu(page);
  await expect(item(page, "sim.deploy")).toHaveCount(0);
  await item(page, "sim.deploy-undo").click();
  await expect(chip).toHaveAttribute("data-phase", "undone");
  // Nothing of it is saved into the diagram.
  expect(JSON.stringify((await savedDiagram(page).catch(() => undefined))?.nodes ?? [])).not.toContain("deploy");
  expectNoErrors(consoleErrors);
});

test("the report tells the story and plays the same run with every strategy", async ({ page, consoleErrors }) => {
  await gotoLive(page, `${URL}&paused=1&sim=canary`);
  const input = page.getByTestId("live-timeline-input");
  await expect(input).toBeEnabled();
  await input.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, el.getAttribute("max"));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await input.dispatchEvent("pointerup");
  await expect(page.getByTestId("live-deploy-report-0-story")).toContainText("met the new version");
  await expect(page.getByTestId("live-deploy-report-0-table")).toHaveCount(0);
  await page.getByTestId("live-deploy-report-0-compare").press("Enter");
  await expect(page.getByTestId("live-deploy-report-0-table")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("live-deploy-report-0-row-canary")).toHaveAttribute("aria-current", "true");
  const failed = async (strategy: string) =>
    Number(
      (await page.getByTestId(`live-deploy-report-0-row-${strategy}`).locator("td").nth(1).innerText()).replace(
        /\D/g,
        "",
      ),
    );
  expect(await failed("canary")).toBeLessThan(await failed("rolling"));
  expect(await failed("rolling")).toBeLessThan(await failed("all-at-once"));
  expect(
    (await new AxeBuilder({ page }).withTags(WCAG).include('[data-testid="live-drill-report"]').analyze()).violations,
  ).toEqual([]);
  expectNoErrors(consoleErrors);
});

test("a deployment is a drill preset in the timeline, and is saved with its simulation", async ({ page }) => {
  await gotoLive(page, `${URL}&paused=1`);
  await waitForCameraIdle(page);
  await page.getByTestId("node-shoppers").click({ button: "right" });
  await item(page, "sim.storm").click();
  await page.getByTestId("sim-panel-section-timeline-toggle").click();
  await page.getByTestId("sim-panel-add-step").selectOption("deployment");
  const step = "sim-panel-step-1";
  await expect(page.getByTestId(`${step}-fault-kind`)).toHaveValue("deploy");
  await expect(page.getByTestId(`${step}-fault-target`)).toHaveValue("checkout");
  await page.getByTestId(`${step}-deploy-strategy`).selectOption("blue-green");
  await page.getByTestId(`${step}-deploy-factor`).selectOption("2");
  await page.getByTestId("sim-panel-save").click();
  await expect
    .poll(async () => (await savedDiagram(page)).simulations?.at(-1)?.timeline?.at(-1)?.action)
    .toEqual({
      do: "fault",
      drill: "deployment",
      fault: { kind: "deploy", node: "checkout", strategy: "blue-green", factor: 2, rate: 0.5, rollbackAt: 5 },
    });
});
