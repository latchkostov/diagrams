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
  await expect(page.getByTestId("live-controls")).toBeVisible();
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
