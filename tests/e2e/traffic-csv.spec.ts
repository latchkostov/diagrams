import type { Page } from "@playwright/test";
import { samples } from "../../src/traffic/samples";
import { test, expect, expectNoErrors, gotoCanvas, pageLoadTimeout, waitForLiveSession } from "./fixtures";

// A CSV of traffic becomes a simulation (docs/research/traffic-csv.md): dropped on a source, read, played in Live and
// undone in one step; and from the simulation editor. data-testid only.

const SLUG = "outbox-saga-checkout";

/** Drops a file with the pointer over `target`, as a file manager does. */
async function dropFile(page: Page, target: string, name: string, content: string) {
  const box = await page.getByTestId(target).boundingBox();
  if (!box) throw new Error(`${target} isn't on screen`);
  await page.evaluate(
    ({ x, y, name, content }) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([content], name, { type: "text/csv" }));
      const at = document.elementFromPoint(x, y) ?? document.body;
      for (const type of ["dragenter", "dragover", "drop"])
        at.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer }),
        );
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2, name, content },
  );
}
const processed = async (page: Page, node: string) =>
  Number(await page.getByTestId(`node-badge-${node}`).getAttribute("data-processed"));
/** A small shop of one's own, with a note beside it. */
const SHOP = {
  format: "diagrams/v1",
  title: "A small shop",
  nodes: [
    { id: "web", stencil: "client.browser", label: "Web shop", x: 0, y: 0 },
    { id: "api", stencil: "service.node", label: "Shop API", x: 320, y: 0, props: { concurrency: 100, latencyMs: 1 } },
  ],
  edges: [{ id: "e", from: "web", to: "api", kind: "sync" }],
  annotations: [{ id: "hint", kind: "note", text: "The shop's front", x: 0, y: 220, width: 200, height: 120 }],
};
async function openShop(page: Page, more: object = {}) {
  await gotoCanvas(page, SLUG);
  await page.getByTestId("import-input").setInputFiles({
    name: "shop.diagram.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...SHOP, ...more })),
  });
  await expect(page.getByTestId("diagram-title")).toHaveText(SHOP.title);
  await expect(page.getByTestId("annotation-hint")).toBeVisible();
}
/** A minute of a steady 20/s, written as counts of five seconds. */
const steady = [
  "time,count",
  ...Array.from({ length: 12 }, (_, i) => `2026-01-12 10:00:${String(i * 5).padStart(2, "0")},100`),
].join("\n");
const dialog = (page: Page) => page.getByTestId("traffic-dialog");

test("a day dropped on a source plays in Live, and one undo takes it out", async ({ page, consoleErrors }) => {
  await gotoCanvas(page, SLUG);
  await dropFile(page, "node-client", "shop.csv", samples.cloudwatch());
  await expect(page.getByTestId("traffic-chart")).toBeVisible({ timeout: pageLoadTimeout() });
  await expect(page.getByTestId("traffic-node")).toHaveValue("client");
  await expect(page.getByTestId("traffic-reading-count")).toBeChecked();
  await expect(page.getByTestId("traffic-readings")).toContainText("312/s");
  await page.getByTestId("traffic-apply").click();

  await expect(dialog(page)).toHaveCount(0);
  await waitForLiveSession(page);
  await expect(page.getByTestId("live-sim-picker")).toHaveValue(/^traffic-/);
  // It plays: the clock moves, over the two minutes the day was given and the ten seconds queues get to empty.
  await expect(page.getByTestId("live-clock")).toHaveAttribute("data-ms", /^[1-9]\d{3}/);
  await expect(page.getByTestId("live-clock-total")).toContainText("130 s");
  // And its messages arrive.
  await expect.poll(async () => processed(page, "client")).toBeGreaterThan(0);
  await page.getByTestId("live-toggle").click();
  await expect(page.getByTestId("live-controls")).toHaveCount(0);
  await expect(page.getByTestId("undo-button")).toBeEnabled();
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  expectNoErrors(consoleErrors);
});

test("numbers without a unit are asked about, and another file can be dropped on the dialog", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  await dropFile(page, "canvas-wrap", "notes.csv", "just some text");
  await expect(page.getByTestId("traffic-problem")).toBeVisible({ timeout: pageLoadTimeout() });
  await dropFile(page, "traffic-dialog", "shop.csv", "time,shop\n10:00,600\n10:01,1200\n10:02,600\n");
  await expect(page.getByTestId("traffic-readings")).toBeVisible();
  await expect(page.getByTestId("drop-overlay")).toHaveCount(0);
  await expect(page.getByTestId("traffic-apply")).toBeDisabled();
  await page.getByTestId("traffic-reading-rate-60").check();
  await expect(page.getByTestId("traffic-apply")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("undo-button")).toBeDisabled();
});

test("the simulation editor takes a file's stages for one traffic entry", async ({ page }) => {
  await gotoCanvas(page, SLUG);
  await page.getByTestId("live-toggle").click();
  await waitForLiveSession(page);
  await page.getByTestId("live-more").click();
  await page.getByTestId("live-edit-sims").click();
  await page.getByTestId("sim-panel-new").click();
  await page.getByTestId("sim-panel-add-traffic").click();
  await page.getByTestId("sim-panel-traffic-0-label").fill("A real day");
  await page.getByTestId("sim-panel-traffic-0-advanced-toggle").click();
  await page.getByTestId("sim-panel-traffic-0-csv").click();
  await expect(page.getByTestId("traffic-choose")).toBeFocused({ timeout: pageLoadTimeout() });
  await page
    .getByTestId("traffic-file")
    .setInputFiles({ name: "shop.csv", mimeType: "text/csv", buffer: Buffer.from(samples.grafana()) });
  await expect(page.getByTestId("traffic-chart")).toBeVisible();
  // The editor knows where this traffic starts.
  await expect(page.getByTestId("traffic-node")).toHaveCount(0);
  await page.getByTestId("traffic-apply").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("sim-panel-traffic-0-kind-ramp")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("sim-panel-traffic-0-stage-0-rate")).toBeVisible();
  await expect(page.getByTestId("sim-panel-traffic-0-label")).toHaveValue("A real day");
});

test("dropped on a note in Live, a file starts at the source and its real rate arrives, saved", async ({ page }) => {
  await openShop(page);
  await page.getByTestId("live-toggle").click();
  await waitForLiveSession(page);
  await dropFile(page, "annotation-hint", "steady.csv", steady);
  await expect(page.getByTestId("traffic-node")).toHaveValue("web", { timeout: pageLoadTimeout() });
  await expect(page.getByTestId("traffic-readings")).toContainText("20/s");
  await page.getByTestId("traffic-apply").click();
  const picker = page.getByTestId("live-sim-picker");
  await expect(picker).toHaveValue("traffic-web-shop");
  await expect(picker.locator("option:checked")).toHaveText("Traffic at Web shop");
  // Twenty a second by the run's own clock: both read in one moment, a tenth apart at most after five seconds.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const read = (id: string, name: string) =>
          Number(document.querySelector(`[data-testid="${id}"]`)?.getAttribute(name));
        const ms = read("live-clock", "data-ms");
        return ms > 5000 ? Math.round((read("node-badge-api", "data-processed") / ms) * 1000) : 0;
      }),
    )
    .toBeGreaterThanOrEqual(18);
  const rate =
    (await processed(page, "api")) / (Number(await page.getByTestId("live-clock").getAttribute("data-ms")) / 1000);
  expect(rate).toBeLessThan(22);
});

test("dropped on a collapsed boundary's card, a file starts at the source and plays", async ({
  page,
  consoleErrors,
}) => {
  await openShop(page, {
    nodes: SHOP.nodes.map((n) => (n.id === "api" ? { ...n, group: "back" } : n)),
    groups: [{ id: "back", label: "Back office", x: 290, y: -50, width: 290, height: 180, collapsed: true }],
  });
  await dropFile(page, "summary-card-back", "steady.csv", steady);
  await expect(page.getByTestId("traffic-node")).toHaveValue("web", { timeout: pageLoadTimeout() });
  await page.getByTestId("traffic-apply").click();
  await waitForLiveSession(page);
  // Live keeps the summary, and the traffic runs through what's inside the card too.
  await expect.poll(async () => processed(page, "web")).toBeGreaterThan(0);
  await expect(page.getByTestId("summary-card-back")).toBeVisible();
  await page.getByTestId("summary-expand-back").click();
  await expect.poll(async () => processed(page, "api")).toBeGreaterThan(0);
  expectNoErrors(consoleErrors);
});

test("nothing can be dropped on a presentation", async ({ page }) => {
  await openShop(page);
  await page.goto(`${page.url()}&present=1`);
  await expect(page.getByTestId("app")).toHaveClass(/is-presenting/);
  await expect(page.getByTestId("node-web")).toBeVisible({ timeout: pageLoadTimeout() });
  for (const [name, content] of [
    ["steady.csv", steady],
    ["other.diagram.json", JSON.stringify({ ...SHOP, title: "Another" })],
    ["flow.mmd", "graph LR; a-->b"],
  ]) {
    await dropFile(page, "node-web", name, content);
    await expect(page.getByTestId("drop-overlay")).toHaveCount(0);
  }
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId("node-web")).toBeVisible();
  // The same drop opens a file again afterwards.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("app")).not.toHaveClass(/is-presenting/);
  await expect(page.getByTestId("diagram-title")).toHaveText(SHOP.title);
  await dropFile(page, "node-web", "steady.csv", steady);
  await expect(dialog(page)).toBeVisible({ timeout: pageLoadTimeout() });
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test("every control is large enough for a finger", async ({ page }) => {
    await openShop(page);
    await dropFile(page, "node-web", "log.csv", 't,shop\n0,"1,234"\n5,"2,345"\n10,"1,234"');
    await page.getByTestId("traffic-unit-minutes").check({ timeout: pageLoadTimeout() });
    await page.getByTestId("traffic-decimal-dot").check();
    await page.getByTestId("traffic-reading-rate-1").check();
    await expect(page.getByTestId("traffic-chart")).toBeVisible();
    const small = await dialog(page).evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>("button, select, label:has(input[type=radio]), input[type=number]")]
        .map((el) => ({ id: el.dataset.testid ?? el.textContent, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 44 || box.width < 44)
        .map(({ id, box }) => `${id} ${box.width}×${box.height}`),
    );
    expect(small).toEqual([]);
  });
});
