import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  test,
  expect,
  expectNoErrors,
  goToNode,
  gotoCanvas,
  pageLoadTimeout,
  savedCurrentDiagram,
  setTheme,
} from "./fixtures";

// What would help?, under an outage in What breaks first? (docs/research/what-would-help.md): the same outage again with
// one change at a time, and Try it as one undo step. data-testid only.

const MOD = "ControlOrMeta";
const breaks = (page: Page, id: string) => page.getByTestId(`checks-breaks-${id}`);
const help = (page: Page, id: string) => page.getByTestId(`checks-help-${id}`);

async function command(page: Page, text: string, id: string) {
  await page.keyboard.press(`${MOD}+k`);
  await page.getByTestId("command-input").fill(text);
  await page.getByTestId(`command-item-action:${id}`).click();
}
async function rank(page: Page) {
  await command(page, "what breaks", "canvas.what-breaks");
  await expect(page.getByTestId("checks-breaks")).toHaveAttribute("data-status", "done", {
    timeout: pageLoadTimeout(),
  });
}
async function openRow(page: Page, id: string) {
  const head = breaks(page, `head-${id}`);
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
}
const tried = (page: Page) =>
  expect(page.getByTestId("checks-help")).toHaveAttribute("data-status", "done", { timeout: pageLoadTimeout() });
/** What the call to the catalog is set to, in the file. */
const caller = async (page: Page) => {
  const d = await savedCurrentDiagram(page);
  return d.edges.find((e) => e.to === "catalog")?.props?.caller as Record<string, unknown>;
};

test("says what each change does to the same outage; Try it is one undo step", async ({ page, consoleErrors }) => {
  await gotoCanvas(page, "optional-reviews");
  await rank(page);
  await openRow(page, "catalog");
  await expect(breaks(page, "help-catalog")).toHaveAttribute("aria-expanded", "false");
  await breaks(page, "help-catalog").click();
  await tried(page);
  await expect(breaks(page, "help-catalog")).toHaveAttribute("aria-expanded", "true");

  // Every change has its line, whatever it did, in an order that isn't a ranking.
  const rows = help(page, "rows").getByTestId(/^checks-help-row-/);
  await expect(rows).toHaveCount(3);
  await expect(help(page, "result-retry")).toHaveText("no clear difference");
  await expect(help(page, "result-fallback")).toContainText("0%");
  await expect(help(page, "stand-ins-fallback")).toContainText("stand-ins");
  await expect(help(page, "stand-ins-retry")).toHaveCount(0);
  await expect(help(page, "untried")).toContainText("Timeout");

  await help(page, "try-fallback").click();
  await expect.poll(async () => (await caller(page)).fallback).toEqual({});
  const before = await caller(page);
  delete before.fallback;
  // The results are of the diagram before: still there to read, nothing more to try from them.
  await expect(help(page, "status")).toContainText("From before your last edit.");
  await expect(help(page, "try-retry")).toHaveAttribute("aria-disabled", "true");
  await expect(help(page, "try-fallback")).toBeFocused();
  await page.getByTestId("check-help-undo").click();
  await expect.poll(() => caller(page)).toEqual(before);
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  await expect(help(page, "try-retry")).not.toHaveAttribute("aria-disabled", "true");
  await expect(help(page, "result-fallback")).toContainText("0%");
  expectNoErrors(consoleErrors);
});

test("by keyboard alone: Esc stops it and leaves the card open, and it can go on", async ({ page }) => {
  test.slow();
  // The largest public example, and only one of its outages: long enough to stop on the way.
  await gotoCanvas(page, "black-friday-commerce");
  await goToNode(page, "checkout-api");
  await page.getByTestId("node-checkout-api").click({ button: "right" });
  await page.getByTestId("context-menu-item-node.simulation").click();
  await page.getByTestId("context-menu-item-item.what-breaks").click();
  await expect(page.getByTestId("checks-breaks")).toHaveAttribute("data-status", "done", {
    timeout: pageLoadTimeout(),
  });
  await breaks(page, "help-checkout-api").focus();
  await page.keyboard.press("Enter");
  await expect(help(page, "stop")).toBeVisible();
  await expect(breaks(page, "help-checkout-api")).toBeFocused();
  // The choice of trouble is one stop, before the button that ends it.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(help(page, "stop")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(help(page, "status")).toHaveText(/^Stopped /);
  await expect(page.getByTestId("checks-card")).toBeVisible();
  // The one button, by another name: focus stayed on it.
  await expect(help(page, "rest")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(help(page, "stop")).toBeFocused();
  // Closing the list stops it too, and opening it again goes on.
  await breaks(page, "help-checkout-api").click();
  await expect(page.getByTestId("checks-help")).toHaveCount(0);
  await breaks(page, "help-checkout-api").click();
  await expect(page.getByTestId("checks-help")).toHaveAttribute("data-status", "running");
});

test("is there for a component in a collapsed boundary, and not for a whole boundary", async ({ page }) => {
  await gotoCanvas(page, "outbox-saga-checkout");
  await command(page, "Collapse all", "view.collapse-all");
  await rank(page);
  await openRow(page, "outbox-relay");
  await breaks(page, "help-outbox-relay").click();
  await tried(page);
  // This diagram is on an older model: what it can't play is named, and not offered.
  await expect(help(page, "untried")).toContainText("older simulation model");

  await breaks(page, "kinds-boundary").click();
  await openRow(page, "kafka");
  await expect(breaks(page, "play-kafka")).toBeVisible();
  await expect(breaks(page, "help-kafka")).toHaveCount(0);
});

test("plays the component slow, or the connection cut, instead of down", async ({ page, consoleErrors }) => {
  await gotoCanvas(page, "optional-reviews");
  await rank(page);
  await openRow(page, "catalog");
  await breaks(page, "help-catalog").click();
  await tried(page);
  await expect(help(page, "did")).toHaveCount(0);
  await help(page, "trouble-slow").click();
  await tried(page);
  await expect(help(page, "did")).toContainText("5× slower for 10 s");
  await expect(help(page, "rows").getByTestId(/^checks-help-row-/)).toHaveCount(3);
  await expect(help(page, "stand-ins-fallback")).toHaveCount(0);
  // The outage's own results are still there.
  await help(page, "trouble-down").click();
  await expect(help(page, "result-fallback")).toContainText("0%");

  await page.keyboard.press("Escape");
  await page.getByTestId("checks-card").waitFor({ state: "hidden" });
  await command(page, "what breaks", "canvas.what-breaks");
  await breaks(page, "kinds-connection").click();
  await openRow(page, "views");
  await breaks(page, "help-views").click();
  await tried(page);
  await expect(help(page, "trouble-slow")).toHaveCount(0);
  // Nobody is told that nothing comes, so visitors who wait for ever are still waiting at the end. A timeout ends that.
  await expect(help(page, "back-timeout")).toContainText("not within");
  await help(page, "try-timeout").click();
  await expect
    .poll(async () => (await savedCurrentDiagram(page)).edges.find((e) => e.id === "views")?.props?.caller)
    .toHaveProperty("deadlineMs");
  expectNoErrors(consoleErrors);
});

for (const theme of ["light", "dark"])
  test(`fits a phone and passes axe (${theme})`, async ({ page }) => {
    await gotoCanvas(page, "optional-reviews");
    await setTheme(page, theme);
    await page.setViewportSize({ width: 390, height: 800 });
    await rank(page);
    await openRow(page, "catalog");
    await breaks(page, "help-catalog").click();
    await tried(page);
    await help(page, "trouble-slow").click();
    await tried(page);
    const list = page.getByTestId("checks-help");
    await help(page, "try-fallback").scrollIntoViewIfNeeded();
    await expect(help(page, "try-fallback")).toBeInViewport();
    expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const { left, right } = await list.evaluate((el) => el.getBoundingClientRect());
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(390);
    const axe = await new AxeBuilder({ page }).include('[data-testid="checks-breaks"]').analyze();
    expect(axe.violations).toEqual([]);
  });
