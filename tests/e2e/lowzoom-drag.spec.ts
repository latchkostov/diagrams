import type { Page } from "@playwright/test";
import { textFieldsFixture } from "../../src/lab/textFieldsFixture";
import {
  test,
  expect,
  gotoCanvas,
  animationFrames,
  cameraJournal,
  cameraJournalMark,
  waitForCameraIdle,
  fitDiagram,
  waitForSelectionSettled,
  STORAGE_KEYS,
} from "./fixtures";
import { zoomIdentity } from "./node-identity";

async function openDiagram(page: Page) {
  await page.addInitScript(({ fixture, key }) => localStorage.setItem(key, JSON.stringify(fixture)), {
    fixture: textFieldsFixture,
    key: STORAGE_KEYS.autosavePrefix + "kafka-order-pipeline",
  });
  await gotoCanvas(page, "kafka-order-pipeline");
}

test("dragging an unselected compact card defers automatic Focus until release", async ({ page }) => {
  await openDiagram(page);
  await zoomIdentity(page, 0.35);
  const card = page.getByTestId("rf__node-a");
  await expect(card).not.toHaveClass(/\bselected\b/);
  const box = await card.boundingBox();
  if (!box) throw new Error("Missing chip");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const mark = await cameraJournalMark(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + 80, y + 60, { steps: 5 });
    await expect(card).toHaveClass(/\bselected\b/);
    await animationFrames(page, 4);
    expect((await cameraJournal(page, mark)).map((e) => e.command)).not.toContain("focusSelection");
    await expect(page.getByTestId("zoom-100")).toHaveText("35%");
  } finally {
    await page.mouse.up();
  }
  await waitForCameraIdle(page);
  expect((await cameraJournal(page, mark)).map((e) => e.command)).toContain("focusSelection");
  expect(parseFloat(await page.getByTestId("zoom-100").innerText())).toBeGreaterThan(35);
  await expect(card).toBeInViewport();
  await expect(card).toHaveClass(/\bselected\b/);
  await expect(page.getByTestId("canvas-wrap")).toHaveAttribute("data-detail-view", "focus");
});

test("chip connections follow a held node without refitting names", async ({ page }) => {
  await openDiagram(page);
  const node = page.getByTestId("node-a");
  await node.click();
  await waitForSelectionSettled(page);
  await fitDiagram(page);
  await zoomIdentity(page, 0.4);
  const root = page.getByTestId("canvas-wrap");
  await expect(root).toHaveAttribute("data-low-zoom", "mid");
  const edge = page.getByTestId("connection-stroke-ab");
  const before = await edge.getAttribute("d");
  const fits = await root.getAttribute("data-chip-fits");
  const box = await node.boundingBox();
  if (!box) throw new Error("Missing chip");
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + 80, y + 60, { steps: 3 });
    await expect.poll(() => edge.getAttribute("d")).not.toBe(before);
    expect(await root.getAttribute("data-chip-fits")).toBe(fits);
  } finally {
    await page.mouse.up();
  }
  await expect.poll(async () => Number(await root.getAttribute("data-chip-fits"))).toBeGreaterThan(Number(fits));
});
