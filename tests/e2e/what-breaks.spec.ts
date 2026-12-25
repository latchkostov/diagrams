import type { Page } from "@playwright/test";
import { autoscalingFixture } from "../../src/lab/autoscalingFixture";
import { holdChunk } from "./chunk";
import {
  test,
  expect,
  expectNoErrors,
  gotoCanvas,
  pageLoadTimeout,
  STORAGE_KEYS,
  waitForLiveSession,
} from "./fixtures";
import { surfaceChunk } from "./lazy-surface-helpers";

// What breaks first, in the Checks card (docs/design-review/2026-12-24-what-breaks-first.md): each component is down in
// turn, in workers; the outages are listed worst first, a row selects its component and Play shows the same outage in
// Live without changing the diagram. data-testid only.

const SLUG = "outbox-saga-checkout";
const MOD = "ControlOrMeta";
const part = (page: Page, id: string) => page.getByTestId(`checks-breaks-${id}`);
const heads = (page: Page) => part(page, "rows").getByTestId(/^checks-breaks-head-/);
/** A sweep is a lot of simulation: on a loaded machine it needs a page load's patience. */
const swept = (page: Page) =>
  expect(page.getByTestId("checks-breaks")).toHaveAttribute("data-status", "done", { timeout: pageLoadTimeout() });

async function openChecks(page: Page) {
  await page.keyboard.press(`${MOD}+k`);
  await expect(page.getByTestId("command-input")).toBeFocused({ timeout: pageLoadTimeout() });
  await page.keyboard.type("Check diagram");
  await expect(page.getByTestId("command-item-action:canvas.check-diagram")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(part(page, "run")).toBeVisible({ timeout: pageLoadTimeout() });
}

const outageLabel = "Outbox relay";

test("ranks every outage, selects the component, plays it in Live and leaves the diagram alone", async ({
  page,
  consoleErrors,
}) => {
  await gotoCanvas(page, SLUG);
  await openChecks(page);
  await expect(part(page, "run")).toHaveText("What breaks first?");
  await part(page, "run").click();
  await swept(page);

  // A small service nobody would put first takes most of it with it; the saga itself only makes people wait.
  await expect(part(page, "status")).toHaveText(/^Took down \d+ components, one at a time\.$/);
  await expect(part(page, "assumption")).toContainText("Each one down for 10 s, at the traffic on the diagram.");
  await expect(part(page, "rows")).toContainText(outageLabel);
  await expect(part(page, "safe")).toContainText("Checkout saga");
  await expect(part(page, "untried")).toHaveCount(0);

  const relay = heads(page).filter({ hasText: outageLabel });
  await relay.click();
  await expect(relay).toHaveAttribute("aria-expanded", "true");
  const id = String(await relay.getAttribute("data-testid")).replace("checks-breaks-head-", "");
  await expect(part(page, `share-${id}`)).toContainText("93%");
  await expect(part(page, `detail-${id}`)).toContainText("messages lost");
  await expect(page.getByTestId(`node-${id}`)).toBeInViewport();
  await page.getByTestId("dock-tab-properties").click();
  await expect(page.getByTestId("inspector-field-label")).toHaveValue(outageLabel);
  // Another tab and back: the result stays.
  await page.getByTestId("dock-tab-checks").click();
  await relay.click();

  // Play opens Live on that outage: an unsaved simulation, with nothing added to the file and nothing to undo.
  await part(page, `play-${id}`).click();
  await waitForLiveSession(page);
  await expect(page.getByTestId("live-sim-picker")).toContainText(`${outageLabel}`);
  await expect(page.getByTestId("live-sim-picker")).toHaveValue(`outage-${id}`);
  await page.getByTestId("live-toggle").click();
  await expect(page.getByTestId("live-controls")).toHaveCount(0);
  await expect(page.getByTestId("undo-button")).toBeDisabled();

  // The result is still there, and still current.
  await openChecks(page);
  await expect(page.getByTestId("checks-breaks")).toHaveAttribute("data-stale", "false");
  await expect(part(page, "rows")).toContainText(outageLabel);
  expectNoErrors(consoleErrors);
});

test("on a diagram that scales, Play waits for the scaling policies, then plays the outage as an unsaved simulation", async ({
  page,
}) => {
  const policies = surfaceChunk("live.scaling");
  await page.addInitScript(({ key, d }) => localStorage.setItem(key, JSON.stringify(d)), {
    key: STORAGE_KEYS.autosavePrefix + "blocking-call",
    d: autoscalingFixture(),
  });
  const held = await holdChunk(page, policies);
  // Only the page's own download is held: on the dev server the sweep's worker loads the same module, for its engine.
  await page.route(policies, (route) =>
    /cacheRuntime/.test(route.request().headers().referer ?? "") ? route.continue() : route.fallback(),
  );
  try {
    await gotoCanvas(page, "blocking-call");
    await openChecks(page);
    await part(page, "run").click();
    await swept(page);
    await heads(page).filter({ hasText: "Orders" }).click();
    await part(page, "play-worker").click();
    await expect.poll(held.requested).toBe(true);
    await expect(page.getByTestId("live.scaling-loading")).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("live-controls")).toHaveCount(0);
    held.release();
    await waitForLiveSession(page);
    const picker = page.getByTestId("live-sim-picker");
    await expect(picker).toHaveValue("outage-worker");
    await expect(picker).toContainText("(unsaved)");
    await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "playing");
    await page.getByTestId("live-toggle").click();
    await expect(page.getByTestId("live-controls")).toHaveCount(0);
    await expect(page.getByTestId("undo-button")).toBeDisabled();
  } finally {
    held.release();
  }
});

test("says that the percentages are rough only for traffic that piles up with nothing down", async ({ page }) => {
  // At its own rates more comes in than the buffer's worker handles; its simulation of twenty jobs at once is worked off.
  await gotoCanvas(page, "serverless-burst-buffer");
  await openChecks(page);
  await part(page, "run").click();
  await swept(page);
  await expect(part(page, "piles-up")).toHaveText(
    "With nothing down, messages already come in faster than they're handled, so these percentages are rough.",
  );
  await part(page, "traffic").selectOption("sim:burst");
  await part(page, "run").click();
  await swept(page);
  await expect(part(page, "assumption")).toContainText("Twenty jobs at once");
  await expect(part(page, "rows")).toBeVisible();
  await expect(part(page, "piles-up")).toHaveCount(0);
});

test("an edit marks the result out of date until Undo, and Run again renews it", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  await openChecks(page);
  await part(page, "run").click();
  await swept(page);
  const relay = heads(page).filter({ hasText: outageLabel });
  await relay.click();
  const play = part(page, "rows").getByTestId(/^checks-breaks-play-/);
  await expect(play).toBeEnabled();
  await page.getByTestId("dock-tab-properties").click();
  const rename = async (label: string) => {
    await page.getByTestId("inspector-field-label").fill(label);
    await page.getByTestId("inspector-field-label").press("Tab");
  };
  await rename("Relay");
  await page.getByTestId("dock-tab-checks").click();
  await expect(part(page, "status")).toHaveText("This result is from before your last edit.");
  await expect(play).toBeDisabled();
  await page.getByTestId("undo-button").click();
  await expect(part(page, "status")).toHaveText(/^Took down/);
  await expect(play).toBeEnabled();
  await page.getByTestId("redo-button").click();
  await page.getByTestId("dock-tab-properties").click();
  await rename("Order relay");
  await page.getByTestId("dock-tab-checks").click();
  // Straight after two edits: the sweep is about the last one, and isn't stopped as if it were another.
  await part(page, "run").click();
  await expect(part(page, "status")).toHaveText(/^Took down/, { timeout: pageLoadTimeout() });
  await expect(part(page, "rows")).not.toContainText(outageLabel);
});

test("by keyboard alone: run, stop with Esc, run again, move through the rows and play", async ({ page }) => {
  // The largest public example: long enough to stop on the way.
  await gotoCanvas(page, "black-friday-commerce");
  await openChecks(page);
  await part(page, "run").focus();
  await page.keyboard.press("Enter");
  await expect(part(page, "status")).toHaveText(/^Taking components down: [1-9]\d* of \d+ tried…$/, {
    timeout: pageLoadTimeout(),
  });
  // Focus stays on the one button; Esc stops the sweep before it would close the card.
  await expect(part(page, "stop")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(part(page, "status")).toHaveText(/^Stopped after \d+ of \d+ components: this ranking isn't complete\.$/);
  await expect(part(page, "untried")).toBeVisible();
  await expect(part(page, "run")).toBeFocused();
  await expect(part(page, "run")).toHaveText("Run again");

  await gotoCanvas(page, SLUG);
  await openChecks(page);
  await part(page, "run").focus();
  await page.keyboard.press("Enter");
  await swept(page);
  // Past the traffic picker, into the rows.
  await page.keyboard.press("Tab");
  await expect(part(page, "traffic")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(heads(page).first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(heads(page).nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(heads(page).nth(1)).toHaveAttribute("aria-expanded", "true");
  await expect(heads(page).nth(1)).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await waitForLiveSession(page);
  await expect(page.getByTestId("live-sim-picker")).toHaveValue(/^outage-/);
});

test("closing the card stops the sweep and keeps what it found", async ({ page }) => {
  await gotoCanvas(page, "black-friday-commerce");
  await openChecks(page);
  await part(page, "run").click();
  await expect(part(page, "status")).toHaveText(/^Taking components down: [1-9]/, { timeout: pageLoadTimeout() });
  // Closed while it runs, with nothing asked to stop first.
  await page.getByTestId("dock-tab-properties").click();
  await expect(page.getByTestId("checks-breaks")).toHaveCount(0);
  await page.getByTestId("dock-tab-checks").click();
  await expect(part(page, "status")).toHaveText(/^Stopped after/);
});

test("Esc on the canvas stops the sweep first, then closes the card", async ({ page }) => {
  await gotoCanvas(page, "black-friday-commerce");
  await openChecks(page);
  await part(page, "run").click();
  await expect(part(page, "status")).toHaveText(/^Taking components down: [1-9]/, { timeout: pageLoadTimeout() });
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("Escape");
  await expect(part(page, "status")).toHaveText(/^Stopped after/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("checks-card")).toHaveCount(0);
});
