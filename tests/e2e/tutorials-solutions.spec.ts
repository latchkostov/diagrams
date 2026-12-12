import { test, expect } from "./fixtures";
import { runPointerSolution, runPointerSkipAll, quarantineReason, openTutorial, play } from "./pointer-tutorial-driver";
import { pointerTutorialGroups } from "./pointer-tutorial-groups";

const entries = pointerTutorialGroups[0];
for (const { id, quarantined } of entries)
  test(`${id}: its solution plays through the real UI`, async ({ page, consoleErrors }) => {
    test.fixme(!!quarantined, quarantineReason);
    await runPointerSolution(page, consoleErrors, id);
  });
for (const { id, quarantined } of entries)
  test(`${id}: Skip-all finishes without saving a diagram`, async ({ page, consoleErrors }) => {
    test.fixme(!!quarantined, quarantineReason);
    await runPointerSkipAll(page, consoleErrors, id);
  });

test("circuit-breaker: the enable recipe keeps an already open Simulation section open", async ({ page }) => {
  await openTutorial(page, "circuit-breaker");
  await page.getByTestId("tutorial-start").click();
  await expect(page.getByTestId("tutorial-step")).toHaveAttribute("data-phase", "step");
  const steps = await page.evaluate(() => {
    const tutorial = window.__tutorial;
    if (!tutorial) throw new Error("The tutorial runner is missing");
    return tutorial.solution();
  });
  for (const step of steps.slice(0, 2)) await play(page, step);
  await play(page, { open: "inspector-section-edge-simulation" });
  await expect(page.getByTestId("inspector-field-breaker-on")).toBeVisible();
  await play(page, steps[2]);
  await expect(page.getByTestId("inspector-section-edge-simulation")).toHaveAttribute("aria-expanded", "true");
  await page.getByTestId("inspector-field-breaker-on").click();
  await expect(page.getByTestId("tutorial-step")).not.toHaveAttribute("data-step", "enable");
});
