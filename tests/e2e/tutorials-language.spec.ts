import { test, expect, expectNoErrors } from "./fixtures";
import { openTutorial, strip } from "./pointer-tutorial-driver";

for (const language of ["de", "ar"])
  test(`switching to ${language} during a lesson keeps the created node's saved name`, async ({
    page,
    consoleErrors,
  }) => {
    await openTutorial(page, "command-palette");
    await page.getByTestId("tutorial-start").click();
    await page.getByTestId("tutorial-skip").click();
    await expect(strip(page)).toHaveAttribute("data-step", "goto");
    const id = await page.evaluate(() => window.__tutorial?.snapshot().subjects.topic);
    if (!id) throw new Error("Missing created tutorial topic");
    await page.getByTestId(`node-${id}`).dblclick();
    await page.getByTestId("inspector-field-label").fill("Invoice events");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill("language");
    await page.getByTestId("command-item-view:language").click();
    await page.getByTestId(`language-option-${language}`).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(language);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("language-dialog")).toHaveCount(0);
    await expect(page.getByTestId("tutorial-goal")).toContainText("Invoice events");
    await expect(page.getByTestId(`node-${id}`)).toContainText("Invoice events");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill("Invoice events");
    await page.getByTestId(`command-item-node:${id}`).click();
    await expect(strip(page)).toHaveAttribute("data-step", "action");
    expectNoErrors(consoleErrors);
  });
