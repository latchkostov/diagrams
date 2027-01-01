import type { Page } from "@playwright/test";
import { expectNoViolations } from "./a11y-helpers";
import {
  test,
  expect,
  fitDiagram,
  gotoCanvas,
  gotoLive,
  openInspectorLiveDetails,
  pageLoadTimeout,
  savedCurrentDiagram,
  waitForCameraIdle,
} from "./fixtures";

const SLUG = "optional-reviews";
const item = (page: Page, id: string) => page.getByTestId(`context-menu-item-${id}`);
const budgets = async (page: Page, sim: string) =>
  (await savedCurrentDiagram(page)).simulations?.find((s) => s.id === sim)?.expectations;

async function fromMenu(page: Page, target: string, ...path: string[]) {
  await waitForCameraIdle(page);
  await page.getByTestId(target).click({ button: "right" });
  for (const id of path) await item(page, id).click();
  await expect(page.getByTestId("latency-budget-value")).toBeFocused();
}

/** Moves the timeline to the end of the run. */
async function toEnd(page: Page) {
  const input = page.getByTestId("live-timeline-input");
  await expect(input).toBeEnabled();
  await input.focus();
  await page.keyboard.press("End");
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

for (const width of [1280, 390])
  test(`at ${width}px, a finished run says where the time of its slow requests went`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 720 });
    await gotoLive(page, `./?view=canvas&example=${SLUG}&live=1&paused=1&sim=no-protection`);
    await toEnd(page);
    await expect(page.getByTestId("live-run-result")).toBeVisible();
    // A phone keeps the result to one line until it's opened.
    if (width < 600) await page.getByTestId("live-note-expand").click();
    const calls = page.getByTestId("live-latency-budget-0-calls");
    await expect(calls).toContainText("Waiting for a turn at");
    await expect(calls).toContainText("near p95");
    await page.getByTestId("live-latency-budget-0-where-toggle").click();
    const ms = async (id: string) =>
      Number((await page.getByTestId(id).getByRole("cell").innerText()).replace(/[^0-9]/g, ""));
    let sum = 0;
    const parts = page.getByTestId(/^live-latency-budget-0-part-/);
    for (let i = 0; i < (await parts.count()); i++) sum += await ms(`live-latency-budget-0-part-${i}`);
    expect(sum).toBe(await ms("live-latency-budget-0-total"));
    await page.getByTestId("live-latency-budget-0-total").scrollIntoViewIfNeeded();
    const box = await page.getByTestId("live-latency-budget-0-total").boundingBox();
    if (!box) throw new Error("The total has no box");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await expectNoViolations(page, "live-latency-budget");
  });

// The run is played again in a worker, which needs what plays caches there too. Only a production build can miss it.
test("a run with caches says where the time went as well", async ({ page }) => {
  await gotoLive(page, "./?view=canvas&example=cache-stampede&live=1&paused=1&sim=ttl-only");
  await toEnd(page);
  await expect(page.getByTestId("live-latency-budget-0-calls")).toContainText("Waiting for a turn at");
  await expect(page.getByTestId("live-latency-budget-0-not-followed")).toHaveCount(0);
});

test("after a deployment, its report and the budget's stand side by side", async ({ page }) => {
  await gotoLive(page, "./?view=canvas&example=bad-release&live=1&paused=1&sim=canary");
  await toEnd(page);
  await expect(page.getByTestId("live-run-result")).toBeVisible();
  await fitDiagram(page);
  await fromMenu(page, "node-shoppers", "node.latency-budget");
  await expect(page.getByTestId("latency-budget-simulation")).toHaveValue("canary");
  await page.getByTestId("latency-budget-value").fill("50");
  await page.getByTestId("latency-budget-save").click();
  await expect(page.getByTestId("latency-budget")).toHaveCount(0);
  await toEnd(page);
  // Vite serves the replay worker's module graph after End. Its own watchdog is 20 s.
  await expect(page.getByTestId("live-latency-budget-0-calls")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("live-latency-budget-0-calls")).toContainText(/Checkout\W* handling it/);
  await expect(page.getByTestId("live-drill-report")).toBeVisible();
  await page.getByTestId("live-latency-budget-0-where-toggle").click();
  await page.getByTestId("live-latency-budget-0-total").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("live-latency-budget-0-total")).toBeInViewport();
});
