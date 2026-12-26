import type { Locator, Page } from "@playwright/test";
import { chunk, holdChunk } from "./chunk";
import { waitForBackgroundChecks } from "./checks-readiness";
import { animationFrames, expect, openMissingDlq, test, waitForStableBox } from "./fixtures";

// Findings come above the fields once the checks finish. What someone presses, types in or reads must not move then.

const FINDINGS = chunk("ChecksCard", "src/checks/ui/ChecksCard.tsx");
const top = (field: Locator) => field.evaluate((el) => el.getBoundingClientRect().top);

/** Selects a component with a finding whose list is still on its way; the returned function lets it arrive. */
async function selected(page: Page) {
  const held = await holdChunk(page, FINDINGS);
  await openMissingDlq(page);
  await waitForBackgroundChecks(page);
  await page.getByTestId("node-posting-sub").click();
  await expect.poll(held.requested).toBe(true);
  // The panel's own parts load one after another; only the findings are held.
  await expect(page.getByTestId("inspector-cost")).toBeVisible();
  await waitForStableBox(page.getByTestId("inspector-section-node-about"));
  return async () => {
    held.release();
    await expect(page.getByTestId("inspector-findings")).toBeAttached();
    await animationFrames(page);
  };
}

test("findings that arrive during a click don't take the control from under the pointer", async ({ page }) => {
  const arrive = await selected(page);
  const about = page.getByTestId("inspector-section-node-about");
  const open = await about.getAttribute("aria-expanded");
  await about.hover();
  await page.mouse.down();
  const before = await top(about);
  await arrive();
  expect(Math.abs((await top(about)) - before)).toBeLessThan(1);
  await page.mouse.up();
  await expect(about).toHaveAttribute("aria-expanded", open === "true" ? "false" : "true");
});

test("findings that arrive while someone types leave the field where it is", async ({ page }) => {
  const arrive = await selected(page);
  const label = page.getByTestId("inspector-field-label");
  await label.fill("Ledger");
  const before = await top(label);
  await arrive();
  expect(Math.abs((await top(label)) - before)).toBeLessThan(1);
  await expect(label).toBeFocused();
  // They are right above, not lost, and the room that kept the field in place goes with the way back up.
  await page.getByTestId("inspector-findings").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("inspector-findings")).toBeInViewport();
  const body = page.getByTestId("inspector-body");
  await expect.poll(() => body.evaluate((el) => el.style.getPropertyValue("--keep-room"))).toBe("0px");
});

test("with nothing in use, findings show at the top", async ({ page }) => {
  const arrive = await selected(page);
  await arrive();
  await expect(page.getByTestId("inspector-findings")).toBeInViewport({ ratio: 0.9 });
});

test("a name typed while the settings are still loading stays where it is", async ({ page }) => {
  const settings = await holdChunk(page, chunk("NodeSettings", "src/canvas/inspector/NodeSettings.tsx"));
  const findings = await holdChunk(page, FINDINGS);
  await openMissingDlq(page);
  await waitForBackgroundChecks(page);
  await page.getByTestId("node-posting-sub").click();
  await expect.poll(findings.requested).toBe(true);
  await expect.poll(settings.requested).toBe(true);
  const label = page.getByTestId("inspector-field-label");
  await label.fill("Ledger");
  await waitForStableBox(label);
  const before = await top(label);
  findings.release();
  await expect(page.getByTestId("inspector-findings")).toBeAttached();
  await animationFrames(page);
  expect(Math.abs((await top(label)) - before)).toBeLessThan(1);
  settings.release();
  await expect(page.getByTestId("inspector-cost")).toBeAttached();
  await animationFrames(page);
  expect(Math.abs((await top(label)) - before)).toBeLessThan(1);
  await expect(label).toBeFocused();
});
