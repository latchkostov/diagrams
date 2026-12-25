import type { Page } from "@playwright/test";
import { expectNoViolations } from "./a11y-helpers";
import {
  test,
  expect,
  gotoCanvas,
  gotoLive,
  openInspectorLiveDetails,
  savedCurrentDiagram,
  waitForCameraIdle,
} from "./fixtures";

const SLUG = "optional-reviews";
const item = (page: Page, id: string) => page.getByTestId(`context-menu-item-${id}`);
const budgets = async (page: Page, sim: string) =>
  (await savedCurrentDiagram(page)).simulations?.find((s) => s.id === sim)?.expectations;

async function fromMenu(page: Page, target: string, submenu: string, action: string) {
  await waitForCameraIdle(page);
  await page.getByTestId(target).click({ button: "right" });
  await item(page, submenu).click();
  await item(page, action).click();
  await expect(page.getByTestId("latency-budget-value")).toBeFocused();
}

test("a component's menu sets a latency budget, opens it again, and one Undo takes it back", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  await fromMenu(page, "node-page", "node.simulation", "node.latency-budget");
  await expect(page.getByTestId("latency-budget-simulation")).toHaveValue("no-protection");
  // Nothing has run, so there is nothing to suggest, and it says so.
  await expect(page.getByTestId("latency-budget-value")).toHaveValue("");
  await expect(page.getByTestId("latency-budget-hint")).toHaveText(/Live/);
  await expect(page.getByTestId("latency-budget-save")).toBeDisabled();
  await expectNoViolations(page, "latency-budget");
  await page.getByTestId("latency-budget-value").fill("250");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("latency-budget")).toHaveCount(0);
  await expect
    .poll(async () => (await budgets(page, "no-protection"))?.at(-1))
    .toMatchObject({ metric: { node: "page", field: "p95" }, op: "<", value: 250, when: "end" });

  await fromMenu(page, "node-page", "node.simulation", "node.latency-budget");
  await expect(page.getByTestId("latency-budget-value")).toHaveValue("250");
  await page.getByTestId("latency-budget-value").fill("300");
  await page.getByTestId("latency-budget-save").click();
  await expect.poll(async () => (await budgets(page, "no-protection"))?.map((e) => e.value)).toEqual([0, 1000, 300]);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await budgets(page, "no-protection"))?.map((e) => e.value)).toEqual([0, 1000, 250]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await budgets(page, "no-protection"))?.map((e) => e.value)).toEqual([0, 1000]);
});

test("Ctrl+K and a connection's menu open the budget of the component it leads to", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  await page.getByTestId("node-visitors").click();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("latency budgets");
  await page.keyboard.press("Enter");
  // The visitors have one in this simulation already.
  await expect(page.getByTestId("latency-budget-value")).toHaveValue("1000");
  await expect(page.getByTestId("latency-budget-hint")).toContainText("95% of pages arrive within a second");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("latency-budget")).toHaveCount(0);

  await fromMenu(page, "edge-label-views", "edge.simulation", "edge.latency-budget");
  await expect(page.getByTestId("latency-budget")).toContainText("Product page");
});

test("in free play the measured p95 is where a budget starts, and it makes a simulation", async ({ page }) => {
  await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1`);
  await waitForCameraIdle(page);
  await expect
    .poll(async () => Number(await page.getByTestId("node-badge-page").getAttribute("data-processed")))
    .toBeGreaterThan(20);
  await page.getByTestId("live-play").click();
  await expect(page.getByTestId("live-play")).toHaveAttribute("data-state", "paused");
  await page.getByTestId("node-page").click();
  await openInspectorLiveDetails(page, "latency");
  await page.getByTestId("node-latency-budget-page").click();
  await expect(page.getByTestId("latency-budget-value")).toBeFocused();
  await expect(page.getByTestId("latency-budget-hint")).toHaveText(/p95/);
  const suggested = Number(await page.getByTestId("latency-budget-value").inputValue());
  expect(suggested).toBeGreaterThan(0);
  await expect(page.getByTestId("latency-budget-new")).toBeVisible();
  await page.getByTestId("latency-budget-save").click();
  await expect(page.getByTestId("latency-budget")).toHaveCount(0);
  await expect
    .poll(async () => (await budgets(page, "latency-budget"))?.map((e) => [e.metric, e.value]))
    .toEqual([[{ node: "page", field: "p95" }, suggested]]);
});
