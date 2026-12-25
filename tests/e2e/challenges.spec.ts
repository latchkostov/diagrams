import type { Page } from "@playwright/test";
import { expect, goToNode, pageLoadTimeout, publicExamples, savedDiagram, test, waitForCameraIdle } from "./fixtures";
import { expectNoViolations } from "./a11y-helpers";

// Challenges (docs/research/challenges.md): what a person does and sees. Which answers pass is src/challenges'
// challenges.heavy.test.ts.

const open = async (page: Page, id: string) => {
  await page.goto(`./?tutorial=challenge-${id}`);
  await expect(page.getByTestId("challenge-test")).toBeEnabled({ timeout: pageLoadTimeout() });
  await waitForCameraIdle(page);
};
/** Selects a part and opens its Simulation settings: hints send people there. */
const settings = async (page: Page, node: string) => {
  await goToNode(page, node);
  const section = page.getByTestId("inspector-section-node-simulation");
  if ((await section.getAttribute("aria-expanded")) === "false") await section.click();
};
const setReplicas = async (page: Page, node: string, count: number) => {
  await settings(page, node);
  const field = page.getByTestId("inspector-field-replicas");
  await field.fill(String(count));
  await field.press("Enter");
};
const runTest = async (page: Page) => {
  await page.getByTestId("challenge-test").click();
  await expect(page.getByTestId("challenge-test")).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
};
async function tabTo(page: Page, id: string) {
  const target = page.getByTestId(id);
  const limit = await page.getByTestId(/./).count();
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate((el) => document.activeElement === el)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

test("play a challenge from the list to the solution, and find it solved", async ({ page }) => {
  await page.goto("./?view=tutorials");
  await page.getByTestId("tutorials-challenges").click();
  await expect(page.getByTestId("challenges-toggle")).toBeFocused();
  await page.getByTestId("challenge-open-after-the-sale").click();
  await expect(page.getByTestId("challenge-problem")).toBeVisible({ timeout: pageLoadTimeout() });

  // See it fail, with the panel beside it.
  await page.getByTestId("challenge-watch").click();
  await expect(page.getByTestId("live-toggle")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("mode-edit").click();

  // One more packer isn't enough, and the goal says how far off it is.
  await setReplicas(page, "packers", 3);
  await runTest(page);
  await expect(page.getByTestId("challenge-goal-packed")).toHaveAttribute("data-held", "false");
  await expect(page.getByTestId("challenge-why-packed")).toContainText("orders were packed");
  await expect(page.getByTestId("challenge-goal-replicas")).toHaveAttribute("data-held", "true");
  await expect(page.getByTestId("challenge-held")).toHaveText("1/2");

  await setReplicas(page, "packers", 6);
  await expect(page.getByTestId("challenge-stale")).toBeVisible();
  await runTest(page);
  await expect(page.getByTestId("challenge-solved")).toBeInViewport();
  await expect(page.getByTestId("challenge-cost")).toContainText("7 replicas");
  await expect(page.getByTestId("challenge-share")).toBeVisible();

  // On to the next one, and back to the list this began at.
  await page.getByTestId("challenge-next").click();
  // The page changed under the button: the keyboard starts at the new challenge's title.
  await expect(page.getByTestId("challenge-title")).toBeFocused();
  await expect(page.getByTestId("tutorial-app")).toHaveAttribute("data-challenge", "mail-is-down");
  await expect(page.getByTestId("node-inbox")).toBeVisible();
  await expect(page.getByTestId("challenge-locked")).toHaveCount(0);
  await page.getByTestId("tutorial-exit").click();
  await expect(page.getByTestId("challenge-card-after-the-sale")).toContainText("Solved");
  await expect(page.getByTestId("challenge-card-mail-is-down")).toContainText("Easy");
});

test("play it by keyboard alone", async ({ page }) => {
  await open(page, "after-the-sale");
  await tabTo(page, "challenge-hint");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("challenge-hint-1")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("packers");
  await expect(page.getByTestId("command-item-node:packers")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("inspector-section-node-simulation")).toBeVisible();
  await page.keyboard.press("F2");
  await tabTo(page, "inspector-section-node-simulation");
  await page.keyboard.press("Enter");
  await tabTo(page, "inspector-field-replicas");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await tabTo(page, "challenge-test");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("challenge-lesson")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("challenge-test")).toBeFocused();
  await expect(page.getByTestId("challenge-result")).toContainText("Solved!");
  await tabTo(page, "tutorial-exit");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tutorial-app")).toHaveCount(0);
});

test("leaving brings back the person's own diagram, and coming back the attempt", async ({ page }) => {
  const [example] = publicExamples;
  await page.goto(`./?view=canvas&example=${example.slug}`);
  await waitForCameraIdle(page);
  const id = example.nodeIds[0];
  await goToNode(page, id);
  await page.getByTestId("inspector-field-label").fill("Mine");
  await page.getByTestId("inspector-field-label").press("Enter");
  const mine = await savedDiagram(page);
  const address = page.url();

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("after the sale");
  await page.getByTestId("command-item-tutorial:challenge-after-the-sale").click();
  await expect(page.getByTestId("node-packers")).toBeVisible({ timeout: pageLoadTimeout() });
  await setReplicas(page, "packers", 4);
  await expect(page.getByTestId("challenge-goal-replicas")).toContainText("You have 5");
  await page.getByTestId("tutorial-exit").click();

  await expect(page.getByTestId(`node-${id}`)).toContainText("Mine");
  expect(page.url()).toBe(address);
  expect(await savedDiagram(page)).toEqual(mine);

  await open(page, "after-the-sale");
  await expect(page.getByTestId("challenge-goal-replicas")).toContainText("You have 5");
  await page.getByTestId("challenge-start-over").click();
  await expect(page.getByTestId("challenge-goal-replicas")).toContainText("You have 3");
  await page.reload();
  await expect(page.getByTestId("challenge-goal-replicas")).toContainText("You have 3");
});

test("a fact that's changed says so, and the test puts it back where Undo can reach it", async ({ page }) => {
  await open(page, "after-the-sale");
  await settings(page, "packers");
  const field = page.getByTestId("inspector-field-latencyMs");
  await field.fill("1");
  await field.press("Enter");
  await expect(page.getByTestId("challenge-locked")).toContainText("Packers");
  await runTest(page);
  await expect(page.getByTestId("challenge-put-back-done")).toContainText("Packers");
  await expect(page.getByTestId("challenge-goal-packed")).toHaveAttribute("data-held", "false");
  await expect(field).toHaveValue("400");
  await page.getByTestId("undo-button").click();
  await expect(field).toHaveValue("1");
  await page.getByTestId("challenge-put-back").click();
  await expect(field).toHaveValue("400");
});

test("a link opens a challenge; one that doesn't exist says so", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "outage-that-stays");
  await page.getByTestId("challenge-copy-link").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/\?tutorial=challenge-outage-that-stays$/);
  await page.goto("./?tutorial=challenge-nonsense");
  await expect(page.getByTestId("challenge-unknown")).toContainText("nonsense", { timeout: pageLoadTimeout() });
  await page.getByTestId("tutorial-exit").click();
  await expect(page.getByTestId("canvas-wrap")).toBeVisible();
});

test("on a phone the run has the screen, and the goals are a tap away", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "after-the-sale");
  await page.getByTestId("challenge-watch").click();
  await expect(page.getByTestId("challenge-panel")).toBeHidden();
  await page.getByTestId("challenge-toggle").click();
  await runTest(page);
  await expect(page.getByTestId("challenge-why-packed")).toBeVisible();
  for (const id of ["challenge-watch", "challenge-test", "challenge-toggle", "challenge-hint", "challenge-copy-link"])
    expect((await page.getByTestId(id).boundingBox())?.height, id).toBeGreaterThanOrEqual(44);
});

for (const colorScheme of ["light", "dark"] as const)
  test(`the panel and the list have no accessibility violations in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, "after-the-sale");
    await setReplicas(page, "packers", 5);
    await runTest(page);
    await expect(page.getByTestId("challenge-solved")).toBeVisible();
    await expectNoViolations(page, "challenge-panel");
    await page.getByTestId("tutorial-exit").click();
    await page.goto("./?view=tutorials");
    await page.getByTestId("tutorials-challenges").click();
    await expectNoViolations(page, "challenges");
  });
