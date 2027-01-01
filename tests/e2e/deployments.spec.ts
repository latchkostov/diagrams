import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { DiagramFile } from "../../src/model/types";
import { expect, expectNoErrors, gotoLive, savedDiagram, STORAGE_KEYS, test, waitForCameraIdle } from "./fixtures";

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
  // It fades in, and half-way its words have half their contrast.
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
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
  // The button is gone: the keyboard is at the table, and it was said.
  await expect(page.getByTestId("live-deploy-report-0-table")).toBeFocused();
  await expect(page.getByTestId("live-deploy-report-0-status")).not.toBeEmpty();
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

test("the report at the end of a saved simulation has what was broken by hand too", async ({ page, consoleErrors }) => {
  await gotoLive(page, `${URL}&paused=1&sim=canary`);
  await waitForCameraIdle(page);
  await page.getByTestId("node-stock").click({ button: "right" });
  await item(page, "sim.fault").click();
  await item(page, "sim.kill").click();
  const input = page.getByTestId("live-timeline-input");
  await expect(input).toBeEnabled();
  await input.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, el.getAttribute("max"));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await input.dispatchEvent("pointerup");
  // The outage by hand came first, so it is told first, and the timeline's deployment after it.
  await expect(page.getByTestId("live-drill-window-0-title")).toContainText("never restored", { timeout: 30_000 });
  await expect(page.getByTestId("live-drill-window-0-callers")).toContainText("Checkout");
  await expect(page.getByTestId("live-deploy-report-1-story")).toContainText("met the new version");
  expect(
    (await new AxeBuilder({ page }).withTags(WCAG).include('[data-testid="live-drill-report"]').analyze()).violations,
  ).toEqual([]);
  expectNoErrors(consoleErrors);
});

test("a report without what was done by hand says so under the result, and on a phone once it is opened", async ({
  page,
}) => {
  // As when the run is too big to play again.
  await page.route(/\/(?:assets\/handDrills-[\w-]+\.js|src\/live\/deploy\/handDrills\.ts)(?:\?.*)?$/, (route) =>
    route.abort(),
  );
  await gotoLive(page, `${URL}&paused=1&sim=canary`);
  await waitForCameraIdle(page);
  await page.getByTestId("node-stock").click({ button: "right" });
  await item(page, "sim.fault").click();
  await item(page, "sim.kill").click();
  const input = page.getByTestId("live-timeline-input");
  await expect(input).toBeEnabled();
  await input.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, el.getAttribute("max"));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await input.dispatchEvent("pointerup");
  const missing = page.getByTestId("live-drill-without-hand");
  await expect(missing).toBeVisible({ timeout: 30_000 });
  const [line, result, report] = await Promise.all(
    [missing, page.getByTestId("live-run-result"), page.getByTestId("live-drill-report")].map(async (part) => {
      const box = await part.boundingBox();
      if (!box) throw new Error("not drawn");
      return box;
    }),
  );
  expect(line.y).toBeGreaterThanOrEqual(result.y + result.height);
  expect(line.y).toBeGreaterThanOrEqual(report.y + report.height);
  expect(Math.abs(line.x - report.x)).toBeLessThan(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("live-note-expand")).toBeVisible();
  await expect(missing).toBeHidden();
  // By key: the inspector of what was taken down lies over the bar.
  await page.getByTestId("live-note-expand").press("Enter");
  await expect(missing).toBeVisible();
});

test.describe("in a low window", () => {
  test.use({ viewport: { width: 1280, height: 720 } });
  test("the comparison of a canary in steps is read, scrolled and left with the keyboard", async ({ page }) => {
    await gotoLive(page, `${URL}&paused=1`);
    await faultMenu(page);
    await item(page, "sim.deploy").click();
    await page.getByTestId("live-deploy-strategy").selectOption("canary");
    await page.getByTestId("live-deploy-factor").selectOption("5");
    await page.getByTestId("live-deploy-rate").selectOption("0");
    await page.getByTestId("live-deploy-more-toggle").click();
    await page.getByTestId("live-deploy-steps").selectOption("growing");
    await page.getByTestId("live-deploy-startMs").fill("0.5");
    await page.getByTestId("live-deploy-watchMs").fill("2");
    await page.getByTestId("live-deploy-submit").click();
    const report = page.getByTestId("live-drill-report");
    await expect(report).toBeVisible({ timeout: 25_000 });
    // Short enough to be seen whole, it is no stop on the way through the page.
    await expect(report).not.toHaveAttribute("tabindex");
    await page.getByTestId("live-deploy-report-0-compare").click();
    await expect(page.getByTestId("live-deploy-report-0-table")).toBeVisible({ timeout: 30_000 });
    await expect(report).toHaveAttribute("tabindex", "0");
    expect(
      (await new AxeBuilder({ page }).withTags(WCAG).include('[data-testid="live-note"]').analyze()).violations,
    ).toEqual([]);
    await page.getByTestId("live-note-close").focus();
    await page.keyboard.press("Tab");
    await expect(report).toBeFocused();
    await expect(report).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("End");
    await expect(page.getByTestId("live-deploy-report-0-row-all-at-once")).toBeInViewport({ ratio: 0.95 });
    // In a window where all of it fits, the focus stays where it was.
    await page.setViewportSize({ width: 1280, height: 1300 });
    await expect.poll(() => report.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await expect(report).toBeFocused();
  });
});

test("a slow canary that grows in steps is rolled back for being slow, and Free play tells it like a drill", async ({
  page,
  consoleErrors,
}) => {
  await gotoLive(page, `${URL}&paused=1`);
  await faultMenu(page);
  await item(page, "sim.deploy").click();
  await expect(page.getByTestId("live-deploy-rollback-slower")).toHaveCount(0);
  await page.getByTestId("live-deploy-strategy").selectOption("canary");
  await page.getByTestId("live-deploy-factor").selectOption("5");
  await expect(page.getByTestId("live-deploy-rollback-slower")).toHaveValue("1.5");
  await page.getByTestId("live-deploy-rate").selectOption("0");
  await page.getByTestId("live-deploy-more-toggle").click();
  await page.getByTestId("live-deploy-steps").selectOption("own");
  const shares = page.getByTestId("live-deploy-shares");
  await shares.fill("50, 20");
  await expect(shares).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("live-deploy-shares-problem")).toBeVisible();
  // It can't go out with a list that isn't one, and doesn't quietly take the last good one.
  await shares.press("Enter");
  await page.getByTestId("live-deploy-submit").click();
  await expect(page.getByTestId("live-inject-dialog")).toBeVisible();
  await expect(shares).toHaveValue("50, 20");
  // Put away, the field is brought back for whoever deploys: never a button that does nothing.
  await page.getByTestId("live-deploy-more-toggle").click();
  await expect(shares).toBeHidden();
  await page.getByTestId("live-deploy-submit").click();
  await expect(shares).toBeFocused();
  await expect(page.getByTestId("live-deploy-shares-problem")).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(WCAG).include('[data-testid="live-inject-dialog"]').analyze()).violations,
  ).toEqual([]);
  await shares.fill("20, 50");
  await expect(shares).toHaveAttribute("aria-invalid", "false");
  await page.getByTestId("live-deploy-startMs").fill("1");
  await page.getByTestId("live-deploy-watchMs").fill("2");
  await page.getByTestId("live-deploy-submit").click();
  const chip = page.getByTestId("node-rollout-checkout");
  await expect(chip).toHaveAttribute("title", /Step 1 of 2/);
  await expect(chip).toContainText("too slow", { timeout: 20_000 });
  // The run goes on, and the report comes where a saved simulation has it.
  await expect(page.getByTestId("live-run-result")).toContainText("because it was slow", { timeout: 20_000 });
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "playing");
  await expect(page.getByTestId("live-deploy-report-0-story")).toContainText("the old version's up to");
  await page.getByTestId("live-deploy-report-0-compare").click();
  await expect(page.getByTestId("live-deploy-report-0-row-canary")).toHaveAttribute("aria-current", "true", {
    timeout: 30_000,
  });
  await expect(page.getByTestId("live-deploy-report-0-row-canary-one")).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(WCAG).include('[data-testid="live-note"]').analyze()).violations,
  ).toEqual([]);
  // Closed, it stays closed while the same run goes on, and the keyboard is back at the canvas.
  await page.getByTestId("live-note-close").press("Enter");
  await expect(page.getByTestId("live-note")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(false);
  const processed = async () =>
    Number((await page.getByTestId("node-processed-checkout").innerText()).replace(/\D/g, ""));
  const before = await processed();
  await expect.poll(processed).not.toBe(before);
  await expect(page.getByTestId("live-note")).toHaveCount(0);
  expectNoErrors(consoleErrors);
});

test("a version that never gets ready is given up, and a restart takes its report away", async ({ page }) => {
  await gotoLive(page, `${URL}&paused=1`);
  await faultMenu(page);
  await item(page, "sim.deploy").click();
  await page.getByTestId("live-deploy-strategy").selectOption("blue-green");
  await page.getByTestId("live-deploy-factor").selectOption("Infinity");
  await expect(page.getByTestId("live-deploy-deadline")).toHaveValue("10000");
  await expect(page.getByTestId("live-deploy-rate")).toHaveCount(0);
  await page.getByTestId("live-deploy-submit").click();
  await expect(page.getByTestId("node-rollout-checkout")).toContainText("never ready", { timeout: 30_000 });
  await expect(page.getByTestId("live-run-result")).toContainText("never got ready", { timeout: 20_000 });
  await page.getByTestId("live-restart").click();
  await expect(page.getByTestId("live-note")).toHaveCount(0);
});

test("while an all-at-once version starts, Roll back is the one way out", async ({ page }) => {
  await gotoLive(page, `${URL}&paused=1`);
  await faultMenu(page);
  await expect(item(page, "sim.kill")).toBeVisible();
  await item(page, "sim.deploy").click();
  await page.getByTestId("live-deploy-strategy").selectOption("all-at-once");
  await page.getByTestId("live-deploy-more-toggle").click();
  await page.getByTestId("live-deploy-startMs").fill("60");
  await page.getByTestId("live-deploy-submit").click();
  // Deploying starts the run.
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "playing");
  await expect(page.getByTestId("node-badge-checkout")).toHaveAttribute("data-status", "down");
  await page.getByTestId("live-play").click();
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "paused");
  await faultMenu(page);
  await expect(item(page, "sim.deploy-undo")).toBeVisible();
  await expect(item(page, "sim.kill")).toHaveCount(0);
});

test("one new instance among twenty has its own mark on the card", async ({ page }) => {
  const d = JSON.parse(readFileSync("src/examples/bad-release.json", "utf8")) as DiagramFile;
  Object.assign(d.nodes.find((n) => n.id === "checkout")?.props ?? {}, { replicas: 20 });
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    `${STORAGE_KEYS.autosavePrefix}bad-release`,
    JSON.stringify(d),
  ] as const);
  await gotoLive(page, `${URL}&paused=1`);
  await faultMenu(page);
  await item(page, "sim.deploy").click();
  await page.getByTestId("live-deploy-strategy").selectOption("canary");
  await page.getByTestId("live-deploy-more-toggle").click();
  await page.getByTestId("live-deploy-share").fill("5");
  await page.getByTestId("live-deploy-rollback").selectOption("Infinity");
  await page.getByTestId("live-deploy-submit").click();
  const chip = page.getByTestId("node-rollout-checkout");
  await expect(chip).toContainText("New 1 of 21");
  await expect(chip.getByTestId("rollout-pip-is-new")).toHaveCount(1);
  expect(await chip.getByTestId("rollout-pip-is-old").count()).toBeGreaterThan(4);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("the dialog's controls are as large as a finger", async ({ page }) => {
    // The Fault menu comes with the Live session, which can load after the canvas is ready.
    await gotoLive(page, `${URL}&paused=1`);
    await waitForCameraIdle(page);
    await page.getByTestId("node-checkout").dispatchEvent("contextmenu", { button: 2 });
    await item(page, "sim.fault").click();
    await item(page, "sim.deploy").click();
    for (const id of ["live-deploy-more-toggle", "live-deploy-submit", "live-inject-cancel"]) {
      // Measured once the dialog has opened: it grows into place.
      await expect.poll(async () => (await page.getByTestId(id).boundingBox())?.height, id).toBeGreaterThanOrEqual(44);
    }
  });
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
      // A slow version comes with a limit for being slow.
      fault: {
        kind: "deploy",
        node: "checkout",
        strategy: "blue-green",
        factor: 2,
        rate: 0.5,
        rollbackAt: 5,
        rollbackSlower: 1.5,
      },
    });
});

test("a saved simulation can't be saved or run with steps that can't be used", async ({ page, consoleErrors }) => {
  await gotoLive(page, `${URL}&paused=1`);
  await waitForCameraIdle(page);
  await page.getByTestId("node-shoppers").click({ button: "right" });
  await item(page, "sim.storm").click();
  await page.getByTestId("sim-panel-section-timeline-toggle").click();
  await page.getByTestId("sim-panel-add-step").selectOption("deployment");
  const step = "sim-panel-step-1-deploy";
  await page.getByTestId(`${step}-strategy`).selectOption("canary");
  await page.getByTestId(`${step}-more-toggle`).click();
  await page.getByTestId(`${step}-steps`).selectOption("own");
  const shares = page.getByTestId(`${step}-shares`);
  const buttons = [page.getByTestId("sim-panel-save"), page.getByTestId("sim-panel-run")];
  for (const button of buttons) await expect(button).toBeEnabled();
  for (const typed of ["50, 20", "-5, 25, 50", "1.2.3, 50"]) {
    await shares.fill(typed);
    await expect(shares).toHaveValue(typed);
    for (const button of buttons) await expect(button).toBeDisabled();
    await expect(page.getByTestId("sim-panel-invalid")).toContainText("rising numbers");
  }
  await shares.fill("20, 50");
  await buttons[0].click();
  await expect
    .poll(async () => (await savedDiagram(page)).simulations?.at(-1)?.timeline?.at(-1)?.action)
    .toMatchObject({ fault: { kind: "deploy", strategy: "canary", steps: [20, 50] } });
  expectNoErrors(consoleErrors);
});
