import { test, expect, expectNoErrors } from "./fixtures";
import { openTutorial, strip } from "./pointer-tutorial-driver";

for (const [language, name] of [
  ["de", "Invoice events"],
  ["ar", "Invoice events"],
  ["de", "[__proto__]"],
  ["ar", "[constructor]"],
  ["de", "[Enter]"],
  ["ar", "أحداث الطلبات"],
])
  test(`switching to ${language} during a lesson keeps the created node's literal saved name ${name}`, async ({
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
    await page.getByTestId("inspector-field-label").fill(name);
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill("language");
    await page.getByTestId("command-item-view:language").click();
    await page.getByTestId(`language-option-${language}`).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(language);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("language-dialog")).toHaveCount(0);
    await expect(page.getByTestId("tutorial-goal")).toContainText(name);
    const keys = await page.getByTestId("tutorial-goal").getByTestId("coach-key").allTextContents();
    expect(keys).not.toContain(name.slice(1, -1));
    await expect(page.getByTestId(`node-${id}`)).toContainText(name);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("command-input").fill(name);
    await page.getByTestId(`command-item-node:${id}`).click();
    await expect(strip(page)).toHaveAttribute("data-step", "action");
    expectNoErrors(consoleErrors);
  });
